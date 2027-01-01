// «Качество звонков»: контролёр слушает звонок и отмечает ошибки по критериям, оператор видит свои оценки и может возразить, отчёт выгружается в Excel.
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { audit, hasRole, requireAuth, requireRole, type AuthUser } from '../auth.js';
import { pbxClients } from '../arizalar/pbx-job.js';
import { RecordingMissing } from '../arizalar/pbx.js';
import { DEFAULT_CRITERIA } from '../call-criteria.js';
import { faultsOf, parseReview, reweigh, scoreOf, type Criteria, type Review } from '../call-score.js';
import { reportXlsx, type ReportRow } from '../call-quality-xlsx.js';
import { wantText } from '../call-texts.js';
import { q } from '../db.js';
import { liveBus } from '../live.js';
import { notify } from '../notify.js';

const TZ = 'Asia/Tashkent', PAGE = 50, MAX_DAYS = 93;
/** Короче — сброшенные и ошибочные звонки: в «следующий» не предлагаются, из списка открыть можно. */
const NEXT_MIN_TALK = 20;
const isQuality = (u: AuthUser | undefined) => hasRole(u, 'call_quality');

/** Кто говорил: внутренний номер → оператор на день звонка. Имя — из карточки сотрудника; подпись номера («Музаффар») только пока номер не привязан к сотруднику. */
const OPERATOR = `LEFT JOIN LATERAL (SELECT coalesce(u.name, o.name) AS name, o.user_id, coalesce('u' || o.user_id, 'n' || o.name) AS who FROM arizalar.operators o LEFT JOIN users u ON u.id=o.user_id
  WHERE o.brand=c.brand AND o.ext=c.ext AND (c.started AT TIME ZONE '${TZ}')::date BETWEEN o.since AND coalesce(o.till,'infinity') ORDER BY o.id LIMIT 1) o ON true`;
const IN_RANGE = `c.talk > 0 AND c.started >= ($1::date::timestamp AT TIME ZONE '${TZ}') AND c.started < (($2::date + 1)::timestamp AT TIME ZONE '${TZ}')`;

async function criteria(id?: number): Promise<{ id: number; data: Criteria }> {
  if (id) return (await q('SELECT id,data FROM call_criteria WHERE id=$1', [id])).rows[0];
  const last = async () => (await q('SELECT id,data FROM call_criteria ORDER BY id DESC LIMIT 1')).rows[0];
  const row = await last();
  if (row) return row;
  await q('INSERT INTO call_criteria(data) SELECT $1 WHERE NOT EXISTS (SELECT 1 FROM call_criteria)', [JSON.stringify(DEFAULT_CRITERIA)]);
  return last();
}

const DAY = /^\d{4}-\d{2}-\d{2}$/;
function range(query: any): { from: string; to: string } | null {
  const { from, to } = query ?? {};
  if (!DAY.test(from) || !DAY.test(to)) return null;
  const a = Date.parse(from), b = Date.parse(to);
  return a <= b && b - a <= MAX_DAYS * 86_400_000 ? { from, to } : null;
}
const bad = (reply: FastifyReply, error = 'invalid', code = 400) => reply.code(code).send({ error });
const asReview = (r: any): Review => ({ type: r.type, marks: r.marks, zero: r.zero, cut: r.cut });
const REVIEW = 'status,criteria_id,type,marks,zero,cut,note,skip_reason,score::float8 AS score,op_name,user_id,rev,done_at';

/** Завершённые оценки за период вместе со снятыми баллами — для отчёта, Excel и страницы оператора. */
async function reviewed(from: string, to: string, userId: number | null = null): Promise<ReportRow[]> {
  const { rows } = await q(
    `SELECT c.brand,c.uuid,c.started,c.talk,c.type,c.marks,c.zero,c.cut,c.note,c.score::float8 AS score,c.op_name,c.user_id,c.criteria_id,r.name AS reviewer
     FROM call_reviews c LEFT JOIN users r ON r.id=c.reviewer_id WHERE c.status='done' AND ${IN_RANGE} AND ($3::int IS NULL OR c.user_id=$3) ORDER BY c.started`, [from, to, userId]);
  const versions = new Map<number, Criteria>();
  for (const id of new Set(rows.map((r) => r.criteria_id))) versions.set(id, (await criteria(id)).data);
  return rows.map((r) => {
    const cr = versions.get(r.criteria_id)!, rev = asReview(r);
    return { brand: r.brand, uuid: r.uuid, started: r.started, talk: r.talk, op: r.op_name, user_id: r.user_id, reviewer: r.reviewer, note: r.note, score: r.score, type: r.type, typeName: cr.types[r.type].name, cut: r.cut, parts: scoreOf(cr, rev), faults: faultsOf(cr, rev) };
  });
}

export async function callQualityRoutes(app: FastifyInstance) {
  const ctl = { preHandler: requireRole('call_quality') }, auth = { preHandler: requireAuth };
  const keyOf = (req: FastifyRequest) => { const p = req.params as any; return [String(p.brand).slice(0, 40), String(p.uuid).slice(0, 100)] as const; };
  const callOf = async (brand: string, uuid: string) => (await q(
    `SELECT c.brand,c.uuid,c.ext,c.started,c.talk,c.outbound,o.name AS op,o.user_id FROM arizalar.calls c ${OPERATOR} WHERE c.brand=$1 AND c.uuid=$2 AND c.talk > 0`, [brand, uuid])).rows[0];
  const reviewOf = async (brand: string, uuid: string) => (await q(`SELECT ${REVIEW} FROM call_reviews WHERE brand=$1 AND uuid=$2`, [brand, uuid])).rows[0];
  /** Контролёру открыт любой звонок, оператору — только свой и уже оценённый. */
  const allowed = (u: AuthUser, review: any) => isQuality(u) || (review?.status === 'done' && review.user_id === u.id);

  app.get('/api/quality/calls', ctl, async (req, reply) => {
    const f = req.query as any, r = range(f);
    if (!r) return bad(reply);
    const page = Math.max(1, Math.min(10_000, Math.floor(Number(f.page)) || 1)), who = typeof f.who === 'string' && f.who ? f.who : null;
    const base = `FROM arizalar.calls c ${OPERATOR} LEFT JOIN call_reviews r ON r.brand=c.brand AND r.uuid=c.uuid
      LEFT JOIN LATERAL (SELECT true AS open FROM call_disputes d WHERE d.brand=c.brand AND d.uuid=c.uuid AND d.status='open' LIMIT 1) d ON true WHERE ${IN_RANGE}`;
    const status = ['new', 'draft', 'done', 'skip', 'dispute'].includes(f.status) ? f.status : null;
    const [list, counts, ops] = await Promise.all([
      q(`SELECT c.brand,c.uuid,c.ext,c.started,c.talk,c.outbound,o.name AS op,coalesce(r.status,'new') AS status,r.type,r.score::float8 AS score,r.skip_reason,coalesce(d.open,false) AS dispute,
           EXISTS (SELECT 1 FROM call_texts t WHERE t.brand=c.brand AND t.uuid=c.uuid AND t.status='done') AS has_text
         ${base} AND ($3::text IS NULL OR o.who=$3) AND ($4::text IS NULL OR CASE WHEN $4='dispute' THEN d.open ELSE coalesce(r.status,'new')=$4 END)
         ORDER BY c.started DESC, c.uuid LIMIT ${PAGE} OFFSET $5`, [r.from, r.to, who, status, (page - 1) * PAGE]),
      q(`SELECT count(*)::int AS "all", count(*) FILTER (WHERE r.status IS NULL)::int AS new, count(*) FILTER (WHERE r.status='draft')::int AS draft, count(*) FILTER (WHERE r.status='done')::int AS done,
           count(*) FILTER (WHERE r.status='skip')::int AS skip, count(*) FILTER (WHERE d.open)::int AS dispute ${base} AND ($3::text IS NULL OR o.who=$3)`, [r.from, r.to, who]),
      q(`SELECT o.who, min(o.name) AS name, count(*)::int AS calls, count(*) FILTER (WHERE r.status='done')::int AS done ${base} AND o.who IS NOT NULL GROUP BY o.who ORDER BY 2`, [r.from, r.to]),
    ]);
    return { calls: list.rows, counts: counts.rows[0], operators: ops.rows, page, size: PAGE, types: (await criteria()).data.types.map((t) => t.name) };
  });

  // Все звонки одному человеку не прослушать, поэтому следующий берётся у того, кого за период проверили меньше всего; звонок — случайный.
  app.get('/api/quality/next', ctl, async (req, reply) => {
    const f = req.query as any, r = range(f);
    if (!r) return bad(reply);
    const { rows } = await q(
      `WITH x AS (SELECT c.brand,c.uuid,c.talk,o.who,r.status FROM arizalar.calls c ${OPERATOR} LEFT JOIN call_reviews r ON r.brand=c.brand AND r.uuid=c.uuid WHERE ${IN_RANGE} AND o.who IS NOT NULL AND ($3::text IS NULL OR o.who=$3)),
            n AS (SELECT who, count(*) FILTER (WHERE status IS NOT NULL AND status <> 'skip') AS n FROM x GROUP BY who)
       SELECT x.brand,x.uuid FROM x JOIN n USING (who) LEFT JOIN call_texts t ON t.brand=x.brand AND t.uuid=x.uuid AND t.status='done'
       WHERE x.status IS NULL AND x.talk >= ${NEXT_MIN_TALK} AND NOT (x.brand=$4 AND x.uuid=$5) ORDER BY n.n, (t.uuid IS NULL), random() LIMIT 1`,
      [r.from, r.to, typeof f.who === 'string' && f.who ? f.who : null, String(f.brand ?? ''), String(f.uuid ?? '')]);
    return { call: rows[0] ?? null };
  });

  app.get('/api/quality/calls/:brand/:uuid', auth, async (req, reply) => {
    const k = keyOf(req), [call, review] = await Promise.all([callOf(...k), reviewOf(...k)]);
    if (!allowed(req.user!, review)) { await audit(req, 'access_denied', req.url); return bad(reply, 'forbidden', 403); }
    if (!call) return bad(reply, 'not_found', 404);
    const [cr, text, disputes] = await Promise.all([
      criteria(review?.criteria_id),
      q(`SELECT status,words,lang FROM call_texts WHERE brand=$1 AND uuid=$2`, [...k]),
      q(`SELECT d.id,d.k,d.body,d.status,d.created_at,u.name FROM call_disputes d LEFT JOIN users u ON u.id=d.user_id WHERE d.brand=$1 AND d.uuid=$2 ORDER BY d.id`, [...k]),
    ]);
    return { call: { ...call, op: review?.op_name ?? call.op }, review: review ?? null, criteria: cr.data, text: text.rows[0] ?? null, disputes: disputes.rows, quality: isQuality(req.user) };
  });

  // открытая страница просит текст: звонок идёт без очереди, ответ — готовый текст или его состояние
  app.post('/api/quality/calls/:brand/:uuid/text', ctl, async (req) => ({ text: await wantText(...keyOf(req), [...pbxClients().keys()]) }));

  // запись идёт через портал: ссылку АТС сотрудникам не показываем, а право на звонок проверяется при каждом открытии
  app.get('/api/quality/calls/:brand/:uuid/audio', auth, async (req, reply) => {
    const k = keyOf(req);
    if (!allowed(req.user!, await reviewOf(...k))) { await audit(req, 'access_denied', req.url); return bad(reply, 'forbidden', 403); }
    const ats = pbxClients().get(k[0]);
    if (!ats || !(await callOf(...k))) return bad(reply, 'not_found', 404);
    try {
      const res = await fetch(await ats.recording(k[1]), { signal: AbortSignal.timeout(60_000) });
      if (!res.ok) return bad(reply, res.status === 404 ? 'no_recording' : 'ats', res.status === 404 ? 404 : 502);
      return reply.type('audio/mpeg').send(Buffer.from(await res.arrayBuffer()));
    } catch (e) { return e instanceof RecordingMissing ? bad(reply, 'no_recording', 404) : bad(reply, 'ats', 502); }
  });

  /** Сохранение оценки: черновик, завершение, «не оценивать», возврат в работу. rev защищает от правки одного звонка двумя контролёрами. */
  app.put('/api/quality/calls/:brand/:uuid/review', ctl, async (req, reply) => {
    const k = keyOf(req), b = (req.body ?? {}) as any, call = await callOf(...k);
    if (!call) return bad(reply, 'not_found', 404);
    if (!['draft', 'done', 'skip'].includes(b.status) || !Number.isInteger(b.rev)) return bad(reply);
    const old = await reviewOf(...k), cr = await criteria(old?.criteria_id), typed = b.type !== null && b.type !== undefined;
    const r = typed ? parseReview(cr.data, b) : null;
    if ((typed && !r) || (b.status === 'done' && !r) || (b.status === 'skip' && !['silence', 'wrong', 'internal'].includes(b.skip_reason))) return bad(reply);
    const done = b.status === 'done', score = done ? scoreOf(cr.data, r!).total : null, note = typeof b.note === 'string' ? b.note.replaceAll('\0', '').slice(0, 2000) : '';
    const { rows } = await q(
      `INSERT INTO call_reviews AS r (brand,uuid,started,talk,status,criteria_id,type,marks,zero,cut,note,skip_reason,score,op_name,user_id,reviewer_id,done_at)
       SELECT $1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,CASE WHEN $5='done' THEN now() END WHERE $17 = 0 OR EXISTS (SELECT 1 FROM call_reviews WHERE brand=$1 AND uuid=$2)
       ON CONFLICT (brand,uuid) DO UPDATE SET status=EXCLUDED.status,type=EXCLUDED.type,marks=EXCLUDED.marks,zero=EXCLUDED.zero,cut=EXCLUDED.cut,note=EXCLUDED.note,skip_reason=EXCLUDED.skip_reason,
         score=EXCLUDED.score,op_name=EXCLUDED.op_name,user_id=EXCLUDED.user_id,reviewer_id=EXCLUDED.reviewer_id,done_at=EXCLUDED.done_at,updated_at=now(),rev=r.rev+1
       WHERE r.rev=$17 RETURNING ${REVIEW}`,
      [...k, call.started, call.talk, b.status, cr.id, r?.type ?? null, JSON.stringify(r?.marks ?? {}), r?.zero ? JSON.stringify(r.zero) : null, r?.cut ?? false, note, b.status === 'skip' ? b.skip_reason : null, score, call.op ?? null, call.user_id ?? null, req.user!.id, b.rev]);
    if (!rows.length) return bad(reply, 'conflict', 409);
    if (done || (old && ['done', 'skip'].includes(old.status))) await audit(req, `call_review_${b.status}`, k.join('/'), done ? { score } : undefined);
    if (done && call.user_id && old?.status !== 'done') await tellReviewed(call.user_id);
    return { review: rows[0] };
  });

  const linkOf = (k: readonly [string, string]) => `/#/quality/${encodeURIComponent(k[0])}/${encodeURIComponent(k[1])}`;
  async function tell(ids: number[], kind: string, title: (uz: boolean) => string, k: readonly [string, string], body = '') {
    const { rows } = await q('SELECT id,lang FROM users WHERE id=ANY($1) AND active', [ids]);
    for (const uz of [true, false]) { const to = rows.filter((u) => (u.lang === 'uz') === uz).map((u) => u.id); if (to.length) await notify(to, kind, title(uz), body, linkOf(k)); }
  }
  /** Оценка не отвлекает от работы: ни push, ни Telegram, ни всплывающей карточки (web/src/lib/notify.svelte.ts). В колокольчике одна непрочитанная строка за день, она обновляется. */
  async function tellReviewed(userId: number) {
    const u = (await q('SELECT lang FROM users WHERE id=$1 AND active', [userId])).rows[0];
    if (!u) return;
    const today = `(now() AT TIME ZONE '${TZ}')::date`;
    const { n, avg } = (await q(`SELECT count(*)::int AS n, round(avg(score),1)::float8 AS avg FROM call_reviews WHERE user_id=$1 AND status='done' AND (done_at AT TIME ZONE '${TZ}')::date = ${today}`, [userId])).rows[0];
    const title = u.lang === 'uz' ? `Bugun baholangan qo‘ng‘iroqlaringiz: ${n}, o‘rtacha ball: ${avg}` : `Ваши звонки, оценённые сегодня: ${n}, средний балл: ${avg}`;
    const upd = await q(`UPDATE notifications SET title=$2, created_at=now() WHERE user_id=$1 AND kind='call_review' AND NOT read AND (created_at AT TIME ZONE '${TZ}')::date = ${today}`, [userId, title]);
    if (!upd.rowCount) await q(`INSERT INTO notifications(user_id,kind,title,link) VALUES($1,'call_review',$2,'/#/quality')`, [userId, title]);
    liveBus.emit('notify', [userId]);
  }

  /* ---------- оператор ---------- */
  app.get('/api/quality/mine', auth, async (req, reply) => {
    const r = range(req.query);
    if (!r) return bad(reply);
    const rows = await reviewed(r.from, r.to, req.user!.id);
    const open = await q(`SELECT brand,uuid,k,status FROM call_disputes WHERE user_id=$1`, [req.user!.id]);
    return { calls: rows.reverse().map(({ reviewer: _r, user_id: _u, ...x }) => ({ ...x, disputes: open.rows.filter((d) => d.brand === x.brand && d.uuid === x.uuid).map((d) => ({ k: d.k, status: d.status })) })) };
  });
  app.post('/api/quality/calls/:brand/:uuid/dispute', auth, async (req, reply) => {
    const k = keyOf(req), b = (req.body ?? {}) as any, body = typeof b.body === 'string' ? b.body.replaceAll('\0', '').trim().slice(0, 1000) : '', r = await reviewOf(...k);
    if (r?.status !== 'done' || r.user_id !== req.user!.id) return bad(reply, 'forbidden', 403);
    if (!body || !faultsOf((await criteria(r.criteria_id)).data, asReview(r)).some((x) => x.k === b.k)) return bad(reply);
    const ins = await q('INSERT INTO call_disputes(brand,uuid,k,body,user_id) VALUES($1,$2,$3,$4,$5) ON CONFLICT DO NOTHING RETURNING id', [...k, b.k, body, req.user!.id]);
    if (!ins.rows.length) return bad(reply, 'exists', 409);
    const ctls = await q(`SELECT u.id FROM users u JOIN user_roles r ON r.user_id=u.id AND r.role='call_quality' WHERE u.active`);
    await tell(ctls.rows.map((u) => u.id), 'call_dispute', (uz) => uz ? `${req.user!.name}: bahoga e’tiroz` : `${req.user!.name}: возражение по оценке`, k, body);
    return { ok: true };
  });

  /* ---------- контролёр: возражения, отчёт, критерии ---------- */
  app.post('/api/quality/disputes/:id', ctl, async (req, reply) => {
    const id = Number((req.params as any).id), accept = (req.body as any)?.accept;
    if (!Number.isInteger(id) || id < 1 || id > 2147483647 || typeof accept !== 'boolean') return bad(reply);
    const d = (await q(`UPDATE call_disputes SET status=$2, answered_by=$3, answered_at=now() WHERE id=$1 AND status='open' RETURNING brand,uuid,k,user_id`, [id, accept ? 'accepted' : 'rejected', req.user!.id])).rows[0];
    if (!d) return bad(reply, 'not_found', 404);
    const k = [d.brand, d.uuid] as const, r = await reviewOf(...k);
    if (accept) {
      const v = asReview(r), cr = (await criteria(r.criteria_id)).data;
      if (d.k === 'z') v.zero = null; else delete v.marks[d.k];
      await q(`UPDATE call_reviews SET marks=$3, zero=$4, score=CASE WHEN status='done' THEN $5::numeric END, rev=rev+1, updated_at=now() WHERE brand=$1 AND uuid=$2`, [...k, JSON.stringify(v.marks), v.zero ? JSON.stringify(v.zero) : null, scoreOf(cr, v).total]);
    }
    await audit(req, 'call_dispute', String(id), { accept });
    if (d.user_id) await tell([d.user_id], 'call_dispute', (uz) => accept ? (uz ? 'E’tirozingiz qabul qilindi, ball qaytarildi' : 'Возражение принято, баллы возвращены') : (uz ? 'E’tirozingiz rad etildi' : 'Возражение отклонено'), k);
    return { review: await reviewOf(...k) };
  });

  const report = async (from: string, to: string) => {
    const [rows, all] = await Promise.all([reviewed(from, to), q(`SELECT o.who, min(o.name) AS name, count(*)::int AS calls FROM arizalar.calls c ${OPERATOR} WHERE ${IN_RANGE} AND o.who IS NOT NULL GROUP BY o.who`, [from, to])]);
    const ops = new Map(all.rows.map((o) => [o.who, { name: o.name, calls: o.calls, done: 0, faults: 0, sum: 0 }]));
    for (const r of rows) {
      const who = r.user_id ? `u${r.user_id}` : `n${r.op ?? '—'}`, o = ops.get(who) ?? { name: r.op ?? '—', calls: 0, done: 0, faults: 0, sum: 0 };
      o.done++; o.faults += r.faults.length; o.sum += r.score; ops.set(who, o);
    }
    return { rows, operators: [...ops.values()].map(({ sum, ...o }) => ({ ...o, avg: o.done ? Math.round((sum / o.done) * 100) / 100 : null })).sort((a, b) => (b.avg ?? -1) - (a.avg ?? -1) || a.name.localeCompare(b.name)) };
  };
  app.get('/api/quality/report', ctl, async (req, reply) => {
    const r = range(req.query);
    if (!r) return bad(reply);
    const { rows, operators } = await report(r.from, r.to), top = new Map<string, { name: any; lost: number; n: number }>();
    for (const x of rows) for (const f of x.faults) { const t = top.get(f.name.ru) ?? { name: f.name, lost: 0, n: 0 }; t.lost += f.lost; t.n++; top.set(f.name.ru, t); }
    return { operators, top: [...top.values()].sort((a, b) => b.lost - a.lost).slice(0, 8), done: rows.length };
  });
  app.get('/api/quality/report.xlsx', ctl, async (req, reply) => {
    const r = range(req.query);
    if (!r) return bad(reply);
    const { rows, operators } = await report(r.from, r.to);
    const base = process.env.PUBLIC_URL?.replace(/\/+$/, '') || `${req.protocol}://${req.headers.host}`;
    const file = await reportXlsx({ ...r, rows, operators, uz: (req.query as any).lang === 'uz', link: (x, t) => `${base}${linkOf([x.brand, x.uuid])}?t=${t}` });
    await audit(req, 'call_quality_export', `${r.from}..${r.to}`);
    return reply.type('application/vnd.openxmlformats-officedocument.spreadsheetml.sheet').header('content-disposition', `attachment; filename="call-quality-${r.from}_${r.to}.xlsx"`).send(file);
  });

  app.get('/api/quality/criteria', ctl, async () => (await criteria()).data);
  app.put('/api/quality/criteria', { preHandler: requireRole('admin') }, async (req, reply) => {
    const next = reweigh((await criteria()).data, req.body);
    if (!next) return bad(reply);
    const { rows } = await q('INSERT INTO call_criteria(data,created_by) VALUES($1,$2) RETURNING id', [JSON.stringify(next), req.user!.id]);
    await audit(req, 'call_criteria_update', String(rows[0].id));
    return next;
  });
}
