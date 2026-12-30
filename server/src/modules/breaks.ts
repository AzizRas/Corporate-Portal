// Перерывы: кнопки сотрудника, доска контролёра с местами в залах, настройки администратора.
import { aiMark } from '../ai-via.js';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { audit, requireAuth, requireRole, teamIds, isLead } from '../auth.js';
import { q, tx } from '../db.js';
import { setSetting, tzDate } from '../settings.js';
import { dayTable } from '../attendance-days.js';
import { breakStats, isDate, rangeOf, secOf, statRows, statsXlsx, type Period } from '../break-stats.js';
import { inOfficeNet, officeIps, presenceOf } from '../presence.js';
import { settingsFor } from './attendance.js';
import { breakAlert } from '../break-alerts.js';
import { noteIsLunch } from '../break-words.js';
import { COUNTED, DEFAULTS, PICK_KINDS, exitsUsed, limitsOf, longToLunch, lunchDone, lunchSpent, breakSettings, isPhone, changed, changedAll, mine, nextV, offKind, dayBreaks, dayClears, isControl, isMember, logBreak, tidy, lockRoom, roomsNow, NO_CHECK, NO_LIMIT, usedSec, type BreakSettings, type Kind } from '../breaks.js';

class Bad extends Error { constructor(public status: number, public code: string, public extra: object = {}) { super(code); } }
const int = (x: unknown): number => { const n = Number(x); if (!Number.isInteger(n) || n < 1 || n > 2147483647) throw new Bad(400, 'bad_id'); return n; };
const idOrNull = (x: unknown): number | null => (x == null ? null : int(x));
/** was — прежняя причина исправляемой записи: у старых она могла быть из тех, что больше не выбирают. */
const kindOf = (x: unknown, was?: Kind): Kind => { if (x !== was && !(PICK_KINDS as readonly unknown[]).includes(x)) throw new Bad(400, 'bad_kind'); return x as Kind; };
/** Пояснение обязательно у «Другое», у остальных причин его нет. */
const noteOf = (kind: Kind, x: unknown): string => {
  if (kind !== 'other') return '';
  const s = typeof x === 'string' ? x.trim().replace(/\s+/g, ' ') : '';
  if (s.length < 3 || s.length > 200) throw new Bad(400, 'no_note');
  return s;
};
/** «Вышел N минут назад»: от 0 до 4 часов. */
const ago = (x: unknown): Date => { const n = Number(x ?? 0); if (!Number.isInteger(n) || n < 0 || n > 240) throw new Bad(400, 'bad_time'); return new Date(Date.now() - n * 60_000); };
/** Часы и минуты «ЧЧ:ММ» указанного дня по Ташкенту. */
const clockOf = (day: string, x: unknown): Date => { if (typeof x !== 'string' || !/^([01]\d|2[0-3]):[0-5]\d$/.test(x)) throw new Bad(400, 'bad_time'); return new Date(`${day}T${x}:00+05:00`); };
/** Когда вышел или вернулся: точное время сегодня (at, без предела в 4 часа) или «N минут назад». */
const when = (b: { at?: unknown; minutes_ago?: unknown }): Date => {
  if (b.at == null) return ago(b.minutes_ago);
  const t = clockOf(tzDate(), b.at);
  if (t.getTime() > Date.now()) throw new Bad(400, 'bad_time');
  return t;
};

export async function breakRoutes(app: FastifyInstance) {
  const control = async (req: FastifyRequest, reply: FastifyReply) => {
    if (!req.user) return reply.code(401).send({ error: 'auth' });
    if (!isControl(req.user)) { await audit(req, 'access_denied', req.url); return reply.code(403).send({ error: 'forbidden' }); }
  };
  const ctl = { preHandler: control }, adm = { preHandler: requireRole('admin') }, me = { preHandler: requireAuth };
  /** Ошибки проверки → ответ с кодом; два одновременных нажатия ловит уникальный индекс. */
  const run = async <T>(reply: FastifyReply, fn: () => Promise<T>) => {
    try { return await fn(); } catch (e: any) {
      if (e instanceof Bad) return reply.code(e.status).send({ error: e.code, ...e.extra });
      if (e?.code === '23505') return reply.code(409).send({ error: 'changed' });
      throw e;
    }
  };

  async function start(userId: number, kind: Kind, note: string, at: Date, by: number | null) {
    if (kind === 'other' && noteIsLunch(note)) kind = 'lunch';   // обед под видом «Другого» идёт в лимит обеда; пояснение остаётся
    if (by != null && !(await q(`SELECT 1 FROM users WHERE id=$1 AND active AND employment<>'dismissed'`, [userId])).rows.length) throw new Bad(404, 'not_found');
    // перерыв бывает только у того, кто на работе: отметил приход и ещё не отметил уход
    const here = (await presenceOf([userId])).get(userId);
    if (here && here.state !== 'in') throw new Bad(409, 'not_in');
    if (here?.at && at < here.at) throw new Bad(409, 'before_in');
    const day = tzDate(at), { each, max_exits } = await breakSettings();
    const last = (await q('SELECT ended_at FROM breaks WHERE user_id=$1 ORDER BY started_at DESC LIMIT 1', [userId])).rows[0];
    if (last && !last.ended_at) throw new Bad(409, 'already_out');
    if (last && last.ended_at > at) throw new Bad(409, 'overlap');
    if (kind === 'lunch' && by == null) {
      const rows = (await dayBreaks([userId], day)).get(userId) ?? [];
      const s = await breakSettings();
      if (lunchSpent(usedSec(rows, (await dayClears([userId], day)).get(userId)), lunchDone(rows, s), s)) throw new Bad(409, 'lunch_used');
    }
    // число выходов: сверх него контролёр может отметить другого, но не себя
    if (max_exits && COUNTED.includes(kind) && (by == null || by === userId) && exitsUsed((await dayBreaks([userId], day)).get(userId) ?? []) >= max_exits) throw new Bad(409, 'exits_used');
    // предел зала — для сотрудника, который выходит сам; контролёр отмечает уже вышедшего, поэтому его отметку предел не держит
    const r = await tx(async (c) => {
      const room = by == null ? await lockRoom(c, userId) : null;
      if (room && room.out >= room.max) throw new Bad(409, 'room_full', { room: room.no, max: room.max });
      return c.query('INSERT INTO breaks(user_id,kind,work_date,started_at,started_by,note,one_max) VALUES($1,$2,$3,$4,$5,$6,$7) RETURNING id::int AS id', [userId, kind, day, at, by, note, each || null]);
    });
    if (by != null) await logBreak(by, userId, 'out', { id: r.rows[0].id, kind, at, ...(note ? { note } : {}) });
    const ev = await changed(userId);
    return { ok: true, id: r.rows[0].id, live: by == null ? mine(ev) : ev };
  }
  async function stop(userId: number, at: Date, by: number | null) {
    const b = (await q('SELECT id::int AS id, started_at, auto_from FROM breaks WHERE user_id=$1 AND ended_at IS NULL', [userId])).rows[0];
    if (!b) throw new Bad(409, 'not_out');
    if (at < b.started_at) throw new Bad(409, 'before_start');
    // контролёр указал, что человек вернулся раньше: перерыв оказался коротким — возвращаем выбранную причину
    if (b.auto_from && at.getTime() - b.started_at.getTime() <= (await breakSettings()).max_one * 60_000) await q('UPDATE breaks SET kind=auto_from, auto_from=NULL WHERE id=$1', [b.id]);
    else await longToLunch(userId, at);
    await q('UPDATE breaks SET ended_at=$2, ended_by=$3 WHERE id=$1 AND ended_at IS NULL', [b.id, at, by]);
    if (by != null) await logBreak(by, userId, 'back', { id: b.id, at });
    const ev = await changed(userId);
    return { ok: true, live: by == null ? mine(ev) : ev };
  }

  /* ---------- сотрудник ---------- */
  app.get('/api/breaks/me', me, async (req) => {
    const u = req.user!;
    await tidy(); const v = nextV();
    if (!isMember(u)) return { v, user_id: u.id, member: false };
    const s = await breakSettings();
    const seat = (await q(`SELECT s.room, s.no, s.is_head, ${NO_LIMIT} AS no_limit FROM break_seats s WHERE s.user_id=$1`, [u.id])).rows[0] ?? null;
    const rows = (await dayBreaks([u.id])).get(u.id) ?? [], clears = (await dayClears([u.id])).get(u.id) ?? [];
    return { v, user_id: u.id, member: true, seat, room: seat && !seat.no_limit ? (await roomsNow())[seat.room] ?? null : null, presence: (await presenceOf([u.id])).get(u.id) ?? null, one_tap: !(await settingsFor(u.dept_id)).selfie && (await inOfficeNet(req.ip)), limits: limitsOf(s), used: usedSec(rows, clears), items: rows, ...(clearsSelf(u) ? { clears, can_clear: true, clear_max: clearMax(u, s) } : {}), phone: isPhone(req.headers['user-agent']), control: isControl(u), server_time: new Date().toISOString() };
  });
  app.post('/api/breaks/start', me, async (req, reply) => run(reply, async () => {
    if (!isMember(req.user!)) throw new Bad(403, 'forbidden');
    const b = (req.body ?? {}) as any, kind = kindOf(b.kind);
    const r = await start(req.user!.id, kind, noteOf(kind, b.note), new Date(), null);
    await aiMark(req, 'break', b, { kind });
    void breakAlert(r.id, 'out');
    return r;
  }));
  /** Возвращение отмечают и с компьютера, и с телефона: рабочий компьютер есть не у всех. Если включено «только из сети офиса», правило действует на любом устройстве. */
  async function fromOffice(req: FastifyRequest) {
    if ((await breakSettings()).office_only) {
      const ips = await officeIps();
      if (ips.length && !ips.includes(req.ip)) throw new Bad(403, 'not_office');
    }
  }
  app.post('/api/breaks/stop', me, async (req, reply) => run(reply, async () => {
    const u = req.user!;
    await fromOffice(req);
    await longToLunch(u.id);
    const r = (await q(`UPDATE breaks b SET ended_at=GREATEST(now(), b.started_at), ended_by=NULL, check_state=CASE WHEN ${NO_CHECK} THEN NULL ELSE 'pending' END WHERE b.user_id=$1 AND b.ended_at IS NULL RETURNING b.id::int AS id, b.check_state`, [u.id])).rows[0];
    if (!r) throw new Bad(409, 'not_out');
    await logBreak(u.id, u.id, 'return', { id: r.id });
    const live = mine(await changed(u.id));
    if (r.check_state) void breakAlert(r.id, 'back');   // руководителя и контролёра не проверяют — и не сообщаем
    return { ok: true, live };
  }));
  app.post('/api/breaks/object', me, async (req, reply) => run(reply, async () => {
    const r = await q('UPDATE breaks SET objected_at=now() WHERE user_id=$1 AND ended_at IS NULL AND started_by IS NOT NULL AND objected_at IS NULL RETURNING id::int AS id', [req.user!.id]);
    if (r.rows[0]) { await logBreak(req.user!.id, req.user!.id, 'object', r.rows[0]); await changed(req.user!.id); }
    return { ok: true };
  }));

  /* ---------- контролёр ---------- */
  /** Руководителю (место is_head) контролёр время не ставит и не правит: только администратор или он сам. */
  const mayMark = (u: NonNullable<FastifyRequest['user']>, x: { user_id: number; is_head?: boolean }) => !x.is_head || x.user_id === u.id || u.roles.includes('admin');
  const markable = async (req: FastifyRequest, userId: number, start = false) => {
    // на перерыв себя отметить можно, а вернуться, отменить или исправить — нет: контролёр и администратор возвращаются кнопкой «Я на месте», как все
    if (!start && userId === req.user!.id) throw new Bad(403, 'own_break');
    const is_head = (await q('SELECT 1 FROM break_seats WHERE user_id=$1 AND is_head', [userId])).rows.length > 0;
    if (!mayMark(req.user!, { user_id: userId, is_head })) { await audit(req, 'access_denied', req.url); throw new Bad(403, 'head_only'); }
    return userId;
  };
  /** То же для уже записанного перерыва: чей он. */
  const markableRow = async (req: FastifyRequest) => {
    const id = int((req.params as any).id), r = (await q('SELECT user_id FROM breaks WHERE id=$1', [id])).rows[0];
    if (r) await markable(req, r.user_id);
    return id;
  };
  app.get('/api/breaks/board', ctl, async (req) => {
    await tidy();
    const v = nextV(), s = await breakSettings(), day = tzDate();
    const seats = (await q(
      `SELECT s.id, s.room, s.no, s.is_head, s.closed, ${NO_LIMIT} AS no_limit, u.id AS user_id, u.name, u.position, u.avatar_v
         FROM break_seats s LEFT JOIN users u ON u.id=s.user_id ORDER BY s.room, s.no`)).rows;
    const pool = (await q(
      `SELECT u.id AS user_id, u.name, u.position, u.avatar_v FROM users u
        WHERE u.active AND NOT u.is_system AND u.employment<>'dismissed' AND NOT EXISTS (SELECT 1 FROM break_seats s WHERE s.user_id=u.id)
        ORDER BY u.name`)).rows;
    const ids = [...seats, ...pool].map((x) => x.user_id).filter(Boolean) as number[];
    const [br, cl, days, may, pr] = await Promise.all([dayBreaks(ids, day), dayClears(ids, day), dayTable(ids, day, day), mayClear(req.user!), presenceOf(ids)]);
    const fill = (x: any) => {
      if (!x.user_id) return x;
      const rows = br.get(x.user_id) ?? [];
      return { ...x, presence: pr.get(x.user_id) ?? null, items: rows, clears: cl.get(x.user_id) ?? [], used: usedSec(rows, cl.get(x.user_id)), off: offKind(days.get(x.user_id)?.[0]), can_clear: may(x.user_id), can_mark: mayMark(req.user!, x) };
    };
    return { v, linked: pr.size > 0, seats: seats.map(fill), pool: pool.map(fill), limits: limitsOf(s), max_out: s.max_out, clear_max: clearMax(req.user!, s), admin: req.user!.roles.includes('admin'), server_time: new Date().toISOString() };
  });
  app.post('/api/breaks/control/start', ctl, async (req, reply) => run(reply, async () => {
    const b = (req.body ?? {}) as any, user = await markable(req, int(b.user_id), true), kind = kindOf(b.kind);
    return start(user, kind, noteOf(kind, b.note), when(b), req.user!.id);
  }));
  app.post('/api/breaks/control/stop', ctl, async (req, reply) => run(reply, async () => {
    const b = (req.body ?? {}) as any; return stop(await markable(req, int(b.user_id)), when(b), req.user!.id);
  }));
  /** «Действительно на месте?»: да — подтверждён; нет — перерыв продолжается с прежнего начала, будто его не завершали. */
  app.post('/api/breaks/:id/check', ctl, async (req, reply) => run(reply, async () => {
    const id = await markableRow(req), ok = (req.body as any)?.ok === true;
    if (!ok) {   // уже ушёл домой — продолжать перерыв незачем
      const who = (await q('SELECT user_id FROM breaks WHERE id=$1', [id])).rows[0]?.user_id;
      if (who && (await presenceOf([who])).get(who)?.state === 'out') throw new Bad(409, 'not_in');
    }
    const r = (await q(ok
      ? `UPDATE breaks SET check_state='ok' WHERE id=$1 AND check_state='pending' RETURNING user_id, ended_at`
      : `UPDATE breaks b SET check_state=NULL, ended_at=NULL FROM breaks o WHERE b.id=$1 AND o.id=b.id AND b.check_state='pending' AND b.work_date=$2::date
           AND NOT EXISTS (SELECT 1 FROM breaks n WHERE n.user_id=b.user_id AND n.started_at > b.started_at) RETURNING b.user_id, o.ended_at`, ok ? [id] : [id, tzDate()])).rows[0];
    if (!r) throw new Bad(409, 'changed');
    await logBreak(req.user!.id, r.user_id, ok ? 'confirm' : 'reject', { id, at: r.ended_at });
    return { ok: true, live: await changed(r.user_id) };
  }));
  /** Отметили по ошибке: идущий перерыв удаляется, время не вычитается; что было — в журнале. */
  app.delete('/api/breaks/:id', ctl, async (req, reply) => run(reply, async () => {
    const r = (await q('DELETE FROM breaks WHERE id=$1 AND ended_at IS NULL RETURNING user_id, kind, note, started_at', [await markableRow(req)])).rows[0];
    if (!r) throw new Bad(409, 'changed');
    await logBreak(req.user!.id, r.user_id, 'cancel', { kind: r.kind, at: r.started_at, ...(r.note ? { note: r.note } : {}) });
    return { ok: true, live: await changed(r.user_id) };
  }));
  /** Обнулить может администратор и руководитель сотрудника (по ветке структуры); оба — и себе. Контролёр и сотрудник без этих прав — нет, даже себе. */
  const clearsSelf = (u: NonNullable<FastifyRequest['user']>) => !u.external && (u.roles.includes('admin') || isLead(u));
  const mayClear = async (u: NonNullable<FastifyRequest['user']>): Promise<(id: number) => boolean> => {
    if (u.external) return () => false;
    if (u.roles.includes('admin')) return () => true;
    const team = new Set(u.branch_nodes.length ? await teamIds(u) : []);
    if (clearsSelf(u)) team.add(u.id);
    return (id) => team.has(id);
  };
  const clearMax = (u: { roles: string[] }, s: BreakSettings) => (u.roles.includes('admin') || !s.clear_max ? null : s.clear_max);
  const guard = async (req: FastifyRequest): Promise<number> => {
    const id = int((req.params as any).id);
    if (!(await mayClear(req.user!))(id)) { await audit(req, 'access_denied', req.url); throw new Bad(403, 'forbidden'); }
    return id;
  };
  /** Перерывы сотрудника за сегодня — для карточки в «Моей команде»: руководителю доска не открыта. */
  app.get('/api/breaks/person/:id', me, async (req, reply) => run(reply, async () => {
    const id = await guard(req); await tidy(); const v = nextV();
    const p = (await q('SELECT id, is_system, employment FROM users WHERE id=$1', [id])).rows[0];
    if (!p) throw new Bad(404, 'not_found');
    const s = await breakSettings(), rows = (await dayBreaks([id])).get(id) ?? [], clears = (await dayClears([id])).get(id) ?? [];
    return { v, user_id: id, clears, clear_max: clearMax(req.user!, s), member: isMember({ ...p, external: null }), limits: limitsOf(s), used: usedSec(rows, clears), items: rows, server_time: new Date().toISOString() };
  }));
  /** Обнулить часть времени за сегодня: из какого лимита (pot), сколько минут, почему. Перерывы остаются как были, списание можно отменить. */
  app.post('/api/breaks/person/:id/clear', me, async (req, reply) => run(reply, async () => {
    const id = await guard(req), b = (req.body ?? {}) as any, day = tzDate(), minutes = Number(b.minutes), reason = typeof b.reason === 'string' ? b.reason.trim().replace(/\s+/g, ' ') : '';
    if (!['lunch', 'rest'].includes(b.pot) || !Number.isInteger(minutes) || minutes < 1 || minutes > 1440) throw new Bad(400, 'bad_number');
    if (reason.length < 3 || reason.length > 200) throw new Bad(400, 'no_reason');
    const pot = b.pot as 'lunch' | 'rest', max = clearMax(req.user!, await breakSettings());
    await tx(async (c) => {
      await c.query('SELECT 1 FROM users WHERE id=$1 FOR UPDATE', [id]);   // два руководителя сразу: второй считает уже с учётом первого
      const clears = (await dayClears([id], day, c as any)).get(id) ?? [], used = usedSec((await dayBreaks([id], day)).get(id) ?? [], clears)[pot];
      if (!used) throw new Bad(409, 'nothing');
      if (minutes > Math.ceil(used / 60)) throw new Bad(409, 'too_much');
      if (max !== null && minutes * 60 + clears.reduce((n, x) => n + x.sec, 0) > max * 60) throw new Bad(409, 'clear_cap');
      const sec = Math.min(minutes * 60, used);
      await c.query('INSERT INTO break_clears(user_id,work_date,pot,sec,reason,actor_id) VALUES($1,$2,$3,$4,$5,$6)', [id, day, pot, sec, reason, req.user!.id]);
      await logBreak(req.user!.id, id, 'clear', { pot, sec, reason }, c as any);
    });
    return { ok: true, live: await changed(id) };
  }));
  app.delete('/api/breaks/clears/:id', me, async (req, reply) => run(reply, async () => {
    const cid = int((req.params as any).id), r = (await q('SELECT user_id FROM break_clears WHERE id=$1', [cid])).rows[0];
    if (!r) throw new Bad(409, 'changed');
    if (!(await mayClear(req.user!))(r.user_id)) { await audit(req, 'access_denied', req.url); throw new Bad(403, 'forbidden'); }
    const x = (await q('DELETE FROM break_clears WHERE id=$1 AND work_date=$2::date RETURNING pot, sec, reason', [cid, tzDate()])).rows[0];   // прошлые дни уже в отчётах
    if (!x) throw new Bad(409, 'changed');
    await logBreak(req.user!.id, r.user_id, 'unclear', x);
    return { ok: true, live: await changed(r.user_id) };
  }));
  /** Исправить завершённый перерыв: время «ЧЧ:ММ» того же дня и причина. Прежние значения остаются в журнале. */
  app.patch('/api/breaks/:id', ctl, async (req, reply) => run(reply, async () => {
    const id = await markableRow(req), b = (req.body ?? {}) as any;
    const old = (await q(`SELECT user_id, kind, note, to_char(work_date,'YYYY-MM-DD') AS day, started_at, ended_at FROM breaks WHERE id=$1`, [id])).rows[0];
    if (!old) throw new Bad(404, 'not_found');
    if (!old.ended_at) throw new Bad(409, 'still_out');
    const kind = kindOf(b.kind, old.kind), note = noteOf(kind, b.note);
    const from = clockOf(old.day, b.from), to = clockOf(old.day, b.to);
    if (to < from || to.getTime() > Date.now()) throw new Bad(400, 'bad_time');
    if ((await q('SELECT 1 FROM breaks WHERE user_id=$1 AND id<>$2 AND started_at < $4 AND COALESCE(ended_at,now()) > $3', [old.user_id, id, from, to])).rows.length) throw new Bad(409, 'overlap');
    await q('UPDATE breaks SET kind=$2, started_at=$3, ended_at=$4, ended_by=$5, note=$6, auto_from=NULL, auto_closed=false, check_state=NULL WHERE id=$1', [id, kind, from, to, req.user!.id, note]);
    await logBreak(req.user!.id, old.user_id, 'edit', { id, was: { kind: old.kind, note: old.note, from: old.started_at, to: old.ended_at }, now: { kind, note, from, to } });
    return { ok: true, live: await changed(old.user_id) };
  }));

  /* ---------- места ---------- */
  const lock = async (c: { query: (t: string, p?: any[]) => Promise<any> }, ids: number[]) => {
    const r = (await c.query('SELECT id, room, no, closed, is_head, user_id FROM break_seats WHERE id=ANY($1::int[]) ORDER BY id FOR UPDATE', [ids])).rows;
    return (id: number) => { const s = r.find((x: any) => x.id === id); if (!s) throw new Bad(404, 'not_found'); return s; };
  };
  /** Посадить человека (user_id) на место to: с другого места или из списка «без места». На занятом месте сосед меняется с ним местами, а если тот был без места — сосед остаётся без места.
   *  other_id — кого страница видела на месте to: если доску уже поменял другой контролёр, отвечаем 409, а не двигаем не того. to = null — освободить место. */
  app.post('/api/breaks/seats/move', ctl, async (req, reply) => run(reply, async () => {
    const b = (req.body ?? {}) as any, user = int(b.user_id), to = idOrNull(b.to), from = idOrNull(b.from), other = idOrNull(b.other_id);
    if (to === null && from === null) throw new Bad(400, 'bad_id');
    if (from === to) return { ok: true };
    await tx(async (c) => {
      const at = await lock(c, [from, to].filter((x): x is number => x !== null));
      const a = from === null ? null : at(from), z = to === null ? null : at(to);
      if (a ? a.user_id !== user : (await c.query('SELECT 1 FROM break_seats WHERE user_id=$1', [user])).rows.length) throw new Bad(409, 'changed');
      if (z && z.user_id !== other) throw new Bad(409, 'changed');
      // иначе запрет обходится: пересадил руководителя — и отмечай
      if ([a, z].some((x) => x?.user_id && !mayMark(req.user!, x))) throw new Bad(403, 'head_only');
      if (z?.closed) throw new Bad(409, 'seat_closed');
      if (!a && !(await c.query(`SELECT 1 FROM users WHERE id=$1 AND active AND NOT is_system AND employment<>'dismissed'`, [user])).rows.length) throw new Bad(404, 'not_found');
      await c.query('UPDATE break_seats SET user_id=NULL WHERE id=ANY($1::int[])', [[from, to].filter((x) => x !== null)]);
      if (z) await c.query('UPDATE break_seats SET user_id=$2 WHERE id=$1', [z.id, user]);
      if (a && z?.user_id) await c.query('UPDATE break_seats SET user_id=$2 WHERE id=$1', [a.id, z.user_id]);
      const place = (s: any) => (s ? { room: s.room, no: s.no } : null);
      await logBreak(req.user!.id, user, z ? 'seat' : 'unseat', { from: place(a), to: place(z) }, c as any);
      if (z?.user_id) await logBreak(req.user!.id, z.user_id, a ? 'seat' : 'unseat', { from: place(z), to: place(a) }, c as any);
    });
    changedAll(user, other);
    return { ok: true };
  }));
  app.post('/api/breaks/seats/:id/closed', adm, async (req, reply) => run(reply, async () => {
    const id = int((req.params as any).id), closed = !!(req.body as any)?.closed;
    const r = (await q('UPDATE break_seats SET closed=$2 WHERE id=$1 AND (NOT $2 OR user_id IS NULL) RETURNING room, no', [id, closed])).rows[0];
    if (!r) throw new Bad(409, 'seat_busy');
    await logBreak(req.user!.id, null, closed ? 'close' : 'open', r);
    changedAll();
    return { ok: true };
  }));
  app.get('/api/breaks/log', ctl, async () => ({
    items: (await q(
      `SELECT l.id::int AS id, l.at, l.action, l.meta, a.name AS actor, u.name AS person
         FROM break_log l LEFT JOIN users a ON a.id=l.actor_id LEFT JOIN users u ON u.id=l.user_id ORDER BY l.id DESC LIMIT 100`)).rows,
  }));

  /* ---------- отчёт ---------- */
  const span = (query: unknown): [Period, string] => {
    const { period = 'day', date = tzDate() } = query as any;
    if (!['day', 'week', 'month'].includes(period) || !isDate(date)) throw new Bad(400, 'bad_period');
    return [period, date > tzDate() ? tzDate() : date];
  };
  app.get('/api/breaks/stats', ctl, async (req, reply) => run(reply, async () => {
    const at = span(req.query); await tidy();
    const { rows: _, ...d } = await breakStats(...at, await breakSettings());
    return d;
  }));
  app.get('/api/breaks/stats.xlsx', ctl, async (req, reply) => run(reply, async () => {
    const at = span(req.query); await tidy();
    const d = await breakStats(...at, await breakSettings()), file = await statsXlsx(d, req.user!.lang);
    await audit(req, 'breaks_export', `${d.from}..${d.to}`);
    return reply.header('content-type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet').header('content-disposition', `attachment; filename="breaks-${d.from}${d.to === d.from ? '' : `_${d.to}`}.xlsx"`).send(file);
  }));
  /** Перерывы одного человека за тот же период. */
  app.get('/api/breaks/stats/:id', ctl, async (req, reply) => run(reply, async () => {
    const rows = await statRows(rangeOf(...span(req.query)), int((req.params as any).id)), now = Date.now();
    return { items: rows.map((b) => ({ id: b.id, day: b.day, kind: b.kind, note: b.note, started_at: b.started_at, ended_at: b.ended_at, auto_closed: b.auto_closed, by_control: b.by_control, sec: secOf(b, now) })) };
  }));

  /* ---------- настройки ---------- */
  app.get('/api/breaks/settings', adm, async (req) => ({
    office_ips: await officeIps(), my_ip: req.ip,
    settings: await breakSettings(),
    controllers: (await q(`SELECT u.id, u.name, u.position, u.avatar_v FROM users u JOIN user_roles r ON r.user_id=u.id AND r.role='break_control' WHERE u.active ORDER BY u.name`)).rows,
  }));
  /** Сеть офиса — общая с «Учётом прихода»: добавить адрес, с которого сейчас открыт портал. */
  app.post('/api/breaks/settings/office', adm, async (req) => {
    const ips = [...new Set([...(await officeIps()), req.ip])];
    await setSetting('attendance_wifi_ips', ips);
    changedAll();
    await audit(req, 'office_ip_added', req.ip);
    return { ips };
  });
  app.put('/api/breaks/settings', adm, async (req, reply) => run(reply, async () => {
    const b = (req.body ?? {}) as any;
    const num = (x: unknown, min: number, max: number) => { const n = Number(x); if (!Number.isInteger(n) || n < min || n > max) throw new Bad(400, 'bad_number'); return n; };
    const s = { lunch: num(b.lunch, 5, 240), rest: num(b.rest, 5, 240), max_out: { 1: num(b.max_out?.[1], 1, 50), 2: num(b.max_out?.[2], 1, 50) }, office_only: !!b.office_only, clear_max: num(b.clear_max ?? 0, 0, 240), max_one: num(b.max_one ?? DEFAULTS.max_one, 0, 240), min_lunch: num(b.min_lunch ?? Math.min(DEFAULTS.min_lunch, Number(b.lunch)), 0, Number(b.lunch)), each: num(b.each ?? DEFAULTS.each, 0, 240), max_exits: num(b.max_exits ?? DEFAULTS.max_exits, 0, 50), bonus_max: num(b.bonus_max ?? DEFAULTS.bonus_max, 0, 240), min_bonus: num(b.min_bonus ?? DEFAULTS.min_bonus, 0, 240) };
    if (s.office_only && !(await officeIps()).length) throw new Bad(400, 'no_office');
    await setSetting('breaks', s);
    await audit(req, 'breaks_settings', undefined, s);
    changedAll();
    return { ok: true, settings: s };
  }));
}
