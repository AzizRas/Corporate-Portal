import { deleteFile, getFile, putFile } from '../storage.js';
import type { FastifyInstance } from 'fastify';
import crypto from 'node:crypto';
import ExcelJS from 'exceljs';
import { q, tx } from '../db.js';
import { changed, changedAll } from '../breaks.js';
import { monthClosed } from '../attendance-days.js';
import { inOfficeNet, officeIps, officeReady, presenceOf } from '../presence.js';
import { config } from '../config.js';
import { audit, hasRole, requireAuth, requireRole, teamIds, requireLead } from '../auth.js';
import { tzDate, tzMinutes } from '../settings.js';
import { earlyOf, leaveEarly, shiftToday, tellLeader } from '../early-leave.js';
import { dayTable, summarize } from '../attendance-days.js';

const QR_PERIOD_S = 60;
const qrToken = (secret: string, t = Date.now()) =>
  crypto.createHmac('sha256', secret).update(String(Math.floor(t / 1000 / QR_PERIOD_S))).digest('hex').slice(0, 12);
const qrValid = (secret: string, tok: string) =>
  [0, -1].some((d) => qrToken(secret, Date.now() + d * QR_PERIOD_S * 1000) === tok);

function distanceM(a: number, b: number, c: number, d: number) {
  const R = 6371000, rad = (x: number) => (x * Math.PI) / 180;
  const h = Math.sin(rad(c - a) / 2) ** 2 + Math.cos(rad(a)) * Math.cos(rad(c)) * Math.sin(rad(d - b) / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}
const toMin = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));

/** Настройки отдела, а если их нет — общие по порталу. */
export async function settingsFor(deptId: number | null) {
  const r = await q(
    `SELECT * FROM attendance_settings WHERE dept_id=$1 OR dept_id IS NULL ORDER BY dept_id NULLS LAST LIMIT 1`, [deptId],
  );
  return r.rows[0] ?? { geo: true, selfie: false, qr: false, wifi: false, grace_min: 10, photo_days: 30 };
}

export async function cleanupPhotos() {
  const r = await q(
    `SELECT m.id, m.photo_path FROM attendance_marks m
       JOIN users u ON u.id=m.user_id
       LEFT JOIN attendance_settings s ON s.dept_id=u.dept_id
       LEFT JOIN attendance_settings g ON g.dept_id IS NULL
      WHERE m.photo_path IS NOT NULL AND m.photo_deleted_at IS NULL
        AND (m.at < now() - make_interval(days => COALESCE(s.photo_days, g.photo_days, 30)) OR NOT u.active)`,
  );
  for (const m of r.rows) {
    await deleteFile(m.photo_path);
    await q('UPDATE attendance_marks SET photo_deleted_at=now() WHERE id=$1', [m.id]);
  }
  if (r.rows.length) await q(`INSERT INTO audit_log(action,target,meta) VALUES('photos_deleted',NULL,$1)`, [JSON.stringify({ count: r.rows.length })]);
  return r.rows.length;
}

export async function attendanceRoutes(app: FastifyInstance) {
  const mgr = { preHandler: requireLead('admin') };
  const adm = { preHandler: requireRole('admin') };

  // что нужно показать на кнопке «Пришёл»
  app.get('/api/attendance/state', { preHandler: requireAuth }, async (req) => {
    const u = req.user!;
    const s = await settingsFor(u.dept_id);
    const today = (await q(
      `SELECT id,kind,at,late_min,status,methods FROM attendance_marks WHERE user_id=$1 AND work_date=$2 AND status<>'rejected' ORDER BY at, id`,
      [u.id, tzDate()])).rows;
    const points = (await q(`SELECT id,name,lat,lng,radius_m FROM attendance_points WHERE active AND (dept_id IS NULL OR dept_id=$1)`, [u.dept_id])).rows;
    const consents = (await q('SELECT kind FROM consents WHERE user_id=$1', [u.id])).rows.map((x) => x.kind);
    // приход мог внести контролёр: показываем и его
    const e = (await q(`SELECT at FROM attendance_days WHERE user_id=$1 AND day=$2 AND status='in'`, [u.id, tzDate()])).rows[0];
    if (e) today.unshift({ kind: 'in', at: e.at, status: 'ok', methods: [], by_control: true });
    const [pr, shift, early] = await Promise.all([presenceOf([u.id]), shiftToday(u.id), earlyOf(u.id)]), here = pr.get(u.id);
    return {
      presence: here ?? null, shift, early,
      methods: { geo: s.geo, selfie: s.selfie, qr: s.qr, wifi: (await officeIps()).length > 0 },
      ready: await officeReady(), in_net: await inOfficeNet(req.ip),   // в сети офиса место и QR не спрашиваем
      photo_days: s.photo_days, points, consents, today,
      next: here?.state === 'in' ? 'out' : 'in',
      server_time: new Date().toISOString(),
    };
  });

  app.post('/api/attendance/mark', { preHandler: requireAuth }, async (req, reply) => {
    const u = req.user!;
    const b = (req.body ?? {}) as any;
    const s = await settingsFor(u.dept_id);
    const now = new Date();
    const today = tzDate(now);
    if (!(await officeReady())) return reply.code(409).send({ error: 'office_not_set' });

    const methods: string[] = [];
    let pointId: number | null = null;
    const problems: string[] = [];

    // офис подтверждает любая из проверок: сеть, место, QR. Вне офиса отметки нет — и причина не помогает
    const inNet = await inOfficeNet(req.ip);
    if (inNet) methods.push('wifi');
    if (s.geo && !inNet) {
      const pts = (await q(`SELECT * FROM attendance_points WHERE active AND lat IS NOT NULL AND (dept_id IS NULL OR dept_id=$1)`, [u.dept_id])).rows;
      if (typeof b.lat === 'number' && typeof b.lng === 'number') {
        const hit = pts.find((p) => distanceM(p.lat, p.lng, b.lat, b.lng) <= p.radius_m);
        if (hit) { methods.push('geo'); pointId = hit.id; } else problems.push('geo_out_of_range');
      } else problems.push('geo_missing');
    }
    if (s.qr && !inNet) {
      const pts = (await q(`SELECT * FROM attendance_points WHERE active AND (dept_id IS NULL OR dept_id=$1)`, [u.dept_id])).rows;
      const hit = b.qr ? pts.find((p) => qrValid(p.qr_secret, String(b.qr))) : null;
      if (hit) { methods.push('qr'); pointId ??= hit.id; } else problems.push('qr_invalid');
    }
    if (!methods.length) return reply.code(403).send({ error: 'not_office', problems });

    let photoPath: string | null = null;
    if (s.selfie) {
      const m = /^data:image\/jpeg;base64,(.+)$/.exec(String(b.photo ?? ''));
      if (m && m[1].length < 1_500_000) {
        const rel = `selfie/${today}/${u.id}-${now.getTime()}.jpg`;
        await putFile(rel, Buffer.from(m[1], 'base64'), 'image/jpeg');
        photoPath = rel; methods.push('selfie');
      } else problems.push('selfie_missing');
    }

    // в офисе, но камера не сработала: отметку подтвердит руководитель
    const needManual = s.selfie && !photoPath;

    if (needManual && !String(b.reason ?? '').trim()) {
      return reply.code(422).send({ error: 'verification_failed', problems, need_reason: true });
    }

    const late = 0;   // опоздание не фиксируется: отметка — просто факт прихода
    const shift = await shiftToday(u.id);
    let replaced: unknown, early = 'fine';
    const r = await tx(async (c) => {
      await c.query('SELECT 1 FROM users WHERE id=$1 FOR UPDATE', [u.id]);   // двойное нажатие не превращает «Пришёл» в «Ушёл»
      const kind: 'in' | 'out' = (await presenceOf([u.id], c)).get(u.id)?.state === 'in' ? 'out' : 'in';
      if (b.kind && b.kind !== kind) return 'changed';
      if (kind === 'out' && (await c.query('SELECT 1 FROM breaks WHERE user_id=$1 AND ended_at IS NULL AND work_date=$2::date', [u.id, today])).rows.length) return 'on_break';
      if (kind === 'out' && shift && (early = await leaveEarly(c, u.id, shift.end, now, b.early)) === 'need') return 'early_reason';
      // контролёр внёс «не пришёл» или «выходной», а человек отметился в офисе: верим отметке
      if (kind === 'in') replaced = (await c.query(`DELETE FROM attendance_days WHERE user_id=$1 AND day=$2 AND status<>'in' RETURNING status, note, entered_by`, [u.id, today])).rows[0];
      return c.query(
      `INSERT INTO attendance_marks(user_id,kind,at,work_date,methods,lat,lng,point_id,late_min,photo_path,reason,status)
       VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) RETURNING id,kind,at,late_min,status`,
      [u.id, kind, now, today, methods, b.lat ?? null, b.lng ?? null, pointId, late, photoPath,
       needManual ? String(b.reason).slice(0, 500) : null, needManual ? 'pending' : 'ok'],
      );
    });
    if (typeof r === 'string') { if (photoPath) await deleteFile(photoPath); return reply.code(r === 'early_reason' ? 422 : 409).send({ error: r, ...(r === 'early_reason' ? { end: shift!.end } : {}) }); }
    if (replaced) await audit(req, 'davomat_replaced', String(u.id), { day: today, was: replaced });
    if (early === 'ask') await tellLeader(u, 'Ушёл до конца смены', `в ${String(Math.floor(tzMinutes(now) / 60)).padStart(2, '0')}:${String(tzMinutes(now) % 60).padStart(2, '0')}`, (await earlyOf(u.id))!);
    await changed(u.id);   // доска перерывов сразу видит, кто пришёл и ушёл
    return { mark: r.rows[0], problems };
  });

  // Табель по дням. Руководитель видит свою ветку (админ — всех), сотрудник — только себя.
  const range = (qs: any) => {
    const ok = (x: any) => typeof x === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(x);
    const to = ok(qs.to) ? qs.to : tzDate(), from = ok(qs.from) ? qs.from : tzDate(new Date(Date.parse(`${to}T00:00:00Z`) - 6 * 864e5));
    return { from, to };
  };
  app.get('/api/attendance/board', mgr, async (req, reply) => {
    const { from, to } = range(req.query);
    if (from > to || Date.parse(to) - Date.parse(from) > 61 * 864e5) return reply.code(400).send({ error: 'bad_range' });
    const ids = await teamIds(req.user!);
    const t = await dayTable(ids, from, to);
    const people = (await q(`SELECT id,name,position FROM users WHERE id = ANY($1::int[]) AND NOT is_system ORDER BY name`, [ids])).rows
      .map((p) => ({ ...p, days: t.get(p.id) ?? [] }));
    const today = tzDate(), counts: Record<string, number> = {};
    for (const p of people) { const d = p.days.find((x: { day: string }) => x.day === today); if (d) counts[d.kind] = (counts[d.kind] ?? 0) + 1; }
    return { from, to, today, total: people.length, counts, people };
  });
  app.get('/api/attendance/month', { preHandler: requireAuth }, async (req, reply) => {
    const b = req.query as any;
    const id = b.user ? Number(b.user) : req.user!.id;
    if (id !== req.user!.id && !hasRole(req.user, 'admin') && !(await teamIds(req.user!)).includes(id)) return reply.code(403).send({ error: 'forbidden' });
    const month = /^\d{4}-\d{2}$/.test(String(b.month ?? '')) ? String(b.month) : tzDate().slice(0, 7);
    const last = new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0)).getUTCDate();
    const days = (await dayTable([id], `${month}-01`, `${month}-${String(last).padStart(2, '0')}`)).get(id) ?? [];
    return { month, days, totals: summarize(days) };
  });

  // QR для экрана на входе (руководитель/админ открывает на планшете)
  app.get('/api/attendance/qr/:pointId', mgr, async (req, reply) => {
    const p = (await q('SELECT * FROM attendance_points WHERE id=$1', [Number((req.params as any).pointId)])).rows[0];
    if (!p) return reply.code(404).send({ error: 'not_found' });
    return { token: qrToken(p.qr_secret), ttl: QR_PERIOD_S - (Math.floor(Date.now() / 1000) % QR_PERIOD_S) };
  });

  // табель команды + подтверждение ручных отметок
  app.get('/api/attendance/team', mgr, async (req) => {
    const { from = tzDate(), to = tzDate() } = req.query as any;
    const ids = hasRole(req.user, 'admin') ? null : await teamIds(req.user!);
    const r = await q(
      `SELECT m.id,m.work_date,m.kind,m.at,m.late_min,m.status,m.reason,m.methods,
              (m.photo_path IS NOT NULL AND m.photo_deleted_at IS NULL) AS has_photo, u.name, u.id AS user_id
         FROM attendance_marks m JOIN users u ON u.id=m.user_id
        WHERE m.work_date BETWEEN $1 AND $2 AND ($3::int[] IS NULL OR m.user_id = ANY($3))
        ORDER BY m.at DESC LIMIT 1000`, [from, to, ids]);
    return { items: r.rows };
  });
  app.post('/api/attendance/:id/decide', mgr, async (req, reply) => {
    const { approve } = (req.body ?? {}) as { approve?: boolean };
    const id = Number((req.params as any).id);
    const m = (await q(`SELECT user_id, to_char(work_date,'YYYY-MM-DD') AS day FROM attendance_marks WHERE id=$1`, [id])).rows[0];
    if (!m) return reply.code(404).send({ error: 'not_found' });
    if (!hasRole(req.user, 'admin') && !(await teamIds(req.user!)).includes(m.user_id)) return reply.code(403).send({ error: 'forbidden' });
    if (await monthClosed(m.day)) return reply.code(409).send({ error: 'month_closed' });
    await q(`UPDATE attendance_marks SET status=$2, decided_by=$3 WHERE id=$1`, [id, approve ? 'approved' : 'rejected', req.user!.id]);
    await changed(m.user_id);
    await audit(req, 'attendance_decide', String(id), { approve });
    return { ok: true };
  });
  // фото видно только руководителю отдела и HR
  app.get('/api/attendance/:id/photo', mgr, async (req, reply) => {
    const m = (await q('SELECT user_id,photo_path FROM attendance_marks WHERE id=$1 AND photo_deleted_at IS NULL', [Number((req.params as any).id)])).rows[0];
    if (!m?.photo_path) return reply.code(404).send({ error: 'not_found' });
    if (!hasRole(req.user, 'admin') && !(await teamIds(req.user!)).includes(m.user_id)) return reply.code(403).send({ error: 'forbidden' });
    await audit(req, 'photo_view', String(m.user_id));
    reply.header('content-type', 'image/jpeg').header('cache-control', 'private, no-store');
    const photo = await getFile(m.photo_path).catch(() => null);
    if (!photo) return reply.code(404).send({ error: 'not_found' });
    return reply.send(photo);
  });

  app.get('/api/attendance/export', { preHandler: requireRole('accountant') }, async (req, reply) => {
    const { from = tzDate(), to = tzDate() } = req.query as any;
    const r = await q(
      `SELECT u.tab_number,u.name,m.work_date,
              m.at AS t_in, (SELECT max(o.at) FROM attendance_marks o WHERE o.user_id=m.user_id AND o.work_date=m.work_date AND o.kind='out' AND o.status<>'rejected' AND o.at>m.at) AS t_out
         FROM attendance_came m JOIN users u ON u.id=m.user_id
        WHERE m.work_date BETWEEN $1 AND $2 ORDER BY m.work_date,u.name`, [from, to]);
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet('Табель');
    ws.addRow(['Табельный', 'ФИО', 'Дата', 'Пришёл', 'Ушёл']);
    const hm = (d: Date | null) => (d ? new Intl.DateTimeFormat('ru', { timeZone: config.tz, hour: '2-digit', minute: '2-digit' }).format(d) : '');
    for (const x of r.rows) ws.addRow([x.tab_number, x.name, x.work_date, hm(x.t_in), hm(x.t_out)]);
    await audit(req, 'attendance_export', `${from}..${to}`);
    reply.header('content-type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    reply.header('content-disposition', 'attachment; filename="attendance.xlsx"');
    return reply.send(Buffer.from(await wb.xlsx.writeBuffer()));
  });

  // ---- настройки (админ)
  app.get('/api/admin/attendance', adm, async (req) => ({
    settings: (await q('SELECT * FROM attendance_settings ORDER BY dept_id NULLS FIRST')).rows,
    points: (await q('SELECT id,name,dept_id,lat,lng,radius_m,active FROM attendance_points ORDER BY id')).rows,
    wifi_ips: await officeIps(), my_ip: req.ip,
  }));
  app.put('/api/admin/attendance/settings', adm, async (req) => {
    const b = (req.body ?? {}) as any;
    const deptId = b.dept_id || null;
    const vals = [deptId, !!b.geo, !!b.selfie, !!b.qr, !!b.wifi, Number(b.grace_min ?? 10), Number(b.photo_days ?? 30)];
    const ex = (await q('SELECT id FROM attendance_settings WHERE dept_id IS NOT DISTINCT FROM $1', [deptId])).rows[0];
    if (ex) await q('UPDATE attendance_settings SET geo=$2,selfie=$3,qr=$4,wifi=$5,grace_min=$6,photo_days=$7 WHERE id=$1', [ex.id, ...vals.slice(1)]);
    else await q('INSERT INTO attendance_settings(dept_id,geo,selfie,qr,wifi,grace_min,photo_days) VALUES($1,$2,$3,$4,$5,$6,$7)', vals);
    changedAll();
    await audit(req, 'attendance_settings', String(deptId ?? 'all'), b);
    return { ok: true };
  });
  app.delete('/api/admin/attendance/settings/:dept', adm, async (req) => {
    await q('DELETE FROM attendance_settings WHERE dept_id=$1', [Number((req.params as any).dept)]);
    return { ok: true };
  });
  app.post('/api/admin/attendance/points', adm, async (req) => {
    const b = (req.body ?? {}) as any;
    const r = await q(`INSERT INTO attendance_points(name,dept_id,lat,lng,radius_m,qr_secret) VALUES($1,$2,$3,$4,$5,$6) RETURNING id`,
      [b.name, b.dept_id || null, b.lat ?? null, b.lng ?? null, b.radius_m ?? 150, crypto.randomBytes(16).toString('hex')]);
    changedAll();
    return { id: r.rows[0].id };
  });
  app.patch('/api/admin/attendance/points/:id', adm, async (req) => {
    const b = (req.body ?? {}) as any;
    await q(`UPDATE attendance_points SET name=COALESCE($2,name),lat=COALESCE($3,lat),lng=COALESCE($4,lng),
             radius_m=COALESCE($5,radius_m),active=COALESCE($6,active) WHERE id=$1`,
      [Number((req.params as any).id), b.name ?? null, b.lat ?? null, b.lng ?? null, b.radius_m ?? null, b.active ?? null]);
    changedAll();
    return { ok: true };
  });
  app.put('/api/admin/attendance/wifi', adm, async (req) => {
    const ips = ((req.body as any)?.ips ?? []) as string[];
    await q(`INSERT INTO settings(key,value) VALUES('attendance_wifi_ips',$1) ON CONFLICT (key) DO UPDATE SET value=$1`, [JSON.stringify(ips)]);
    changedAll();
    return { ok: true };
  });
}
