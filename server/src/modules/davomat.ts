// «Посещаемость»: контролёр и администратор каждый день вносят, кто во сколько пришёл, у кого выходной, больничный, отпуск, кто не пришёл. Руководитель видит свою ветку, но не правит.
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { audit, isLead, requireRole, teamIds, type AuthUser } from '../auth.js';
import { davomatSettings, dayTable, monthClosed, type Day } from '../attendance-days.js';
import { changed, changedAll, isControl } from '../breaks.js';
import { PEOPLE, closeMonth, monthPending, openMonth } from '../davomat.js';
import { q, tx } from '../db.js';
import { setSetting, tzDate, tzMinutes } from '../settings.js';

const STATUS = ['in', 'off', 'sick', 'vacation', 'absent'];
/** Сколько прошлых дней правит контролёр; администратор — любой день. */
export const EDIT_DAYS = 7;
const isDay = (x: unknown): x is string => typeof x === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(x) && !Number.isNaN(Date.parse(x)) && new Date(x).toISOString().slice(0, 10) === x;
const back = (day: string, n: number) => new Date(Date.parse(`${day}T00:00:00Z`) - n * 864e5).toISOString().slice(0, 10);
const toMin = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));
class Bad extends Error { constructor(public status: number, public code: string) { super(code); } }

export async function davomatRoutes(app: FastifyInstance) {
  const see = { preHandler: async (req: FastifyRequest, reply: FastifyReply) => {
    if (!req.user) return reply.code(401).send({ error: 'auth' });
    if (req.user.external || !(isControl(req.user) || isLead(req.user))) { await audit(req, 'access_denied', req.url); return reply.code(403).send({ error: 'forbidden' }); }
  } };
  const edit = { preHandler: async (req: FastifyRequest, reply: FastifyReply) => {
    if (!req.user) return reply.code(401).send({ error: 'auth' });
    if (!isControl(req.user)) { await audit(req, 'access_denied', req.url); return reply.code(403).send({ error: 'forbidden' }); }
  } };
  const run = async <T>(reply: FastifyReply, fn: () => Promise<T>) => { try { return await fn(); } catch (e) { if (e instanceof Bad) return reply.code(e.status).send({ error: e.code }); throw e; } };
  const isAdmin = (u: AuthUser) => u.roles.includes('admin');
  const oldest = (u: AuthUser) => (isAdmin(u) ? '2000-01-01' : back(tzDate(), EDIT_DAYS));
  const editable = async (u: AuthUser, day: unknown): Promise<string> => {
    if (!isDay(day)) throw new Bad(400, 'bad_date');
    if (day > tzDate()) throw new Bad(400, 'future');
    if (day < oldest(u)) throw new Bad(403, 'too_old');
    if (await monthClosed(day)) throw new Bad(409, 'month_closed');   // и администратору: сначала открыть месяц
    return day;
  };

  async function load(u: AuthUser, qs: any) {
    const to = isDay(qs?.to) ? qs.to : tzDate(), from = isDay(qs?.from) ? qs.from : to;
    if (from > to || Date.parse(to) - Date.parse(from) > 31 * 864e5) throw new Bad(400, 'bad_range');
    const ids = isControl(u) ? null : await teamIds(u);
    const people = (await q(
      `SELECT u.id, u.name, u.position, u.avatar_v, s.room FROM users u LEFT JOIN break_seats s ON s.user_id=u.id
        WHERE ${PEOPLE} AND ($1::int[] IS NULL OR u.id=ANY($1)) ORDER BY u.name`, [ids])).rows;
    const t = await dayTable(people.map((p) => p.id), from, to);
    return { from, to, people: people.map((p) => ({ ...p, days: t.get(p.id) ?? [] })) as { id: number; name: string; position: string | null; avatar_v: number; room: number | null; days: Day[] }[] };
  }
  app.get('/api/davomat', see, async (req, reply) => run(reply, async () => {
    const u = req.user!, d = await load(u, req.query), month = d.to.slice(0, 7);
    const closed = (await q(`SELECT to_char(m.month,'YYYY-MM') AS month, m.closed_at AS at, a.name AS by FROM attendance_months m LEFT JOIN users a ON a.id=m.closed_by WHERE m.month BETWEEN date_trunc('month',$1::date) AND $2::date`, [d.from, d.to])).rows;
    return { today: tzDate(), can_edit: isControl(u), edit_from: oldest(u), admin: isAdmin(u), closed, settings: await davomatSettings(), ...(isAdmin(u) && month < tzDate().slice(0, 7) ? { pending: await monthPending(month) } : {}), ...d };
  }));

  app.put('/api/davomat/:user/:day', edit, async (req, reply) => run(reply, async () => {
    const u = req.user!, p = req.params as any, b = (req.body ?? {}) as any, id = Number(p.user), day = await editable(u, p.day);
    if (!Number.isInteger(id) || !STATUS.includes(b.status)) throw new Bad(400, 'invalid');
    if (id === u.id && !isAdmin(u)) throw new Bad(403, 'own_day');
    if (b.status === 'in' && !/^([01]\d|2[0-3]):[0-5]\d$/.test(String(b.time ?? ''))) throw new Bad(400, 'bad_time');
    const at = b.status === 'in' ? new Date(`${day}T${b.time}:00+05:00`) : null, note = String(b.note ?? '').trim().slice(0, 200);
    if (at && at.getTime() > Date.now()) throw new Bad(400, 'future');
    const was = await tx(async (c) => {
      if (!(await c.query(`SELECT 1 FROM users u WHERE u.id=$1 AND ${PEOPLE} FOR UPDATE`, [id])).rows.length) throw new Bad(404, 'not_found');
      if (!at && (await c.query('SELECT 1 FROM breaks WHERE user_id=$1 AND work_date=$2::date AND ended_at IS NULL', [id, day])).rows.length) throw new Bad(409, 'on_break');
      const old = (await c.query('SELECT status, at, note, entered_by FROM attendance_days WHERE user_id=$1 AND day=$2', [id, day])).rows[0] ?? null;
      await c.query(`INSERT INTO attendance_days(user_id,day,status,at,note,entered_by) VALUES($1,$2,$3,$4,$5,$6)
        ON CONFLICT (user_id,day) DO UPDATE SET status=$3, at=$4, note=$5, entered_by=$6, entered_at=now(), bulk=false`, [id, day, b.status, at, note, u.id]);
      return old;
    });
    await audit(req, 'davomat_set', String(id), { day, was, now: { status: b.status, at, note } });
    await changed(id);
    return { ok: true, day: (await dayTable([id], day, day)).get(id)![0] };
  }));
  /** Убрать запись: день снова считается по отметкам сотрудника и графику. */
  app.delete('/api/davomat/:user/:day', edit, async (req, reply) => run(reply, async () => {
    const u = req.user!, p = req.params as any, id = Number(p.user), day = await editable(u, p.day);
    if (!Number.isInteger(id)) throw new Bad(400, 'invalid');
    if (id === u.id && !isAdmin(u)) throw new Bad(403, 'own_day');
    const was = (await q('DELETE FROM attendance_days WHERE user_id=$1 AND day=$2 RETURNING status, at, note, entered_by', [id, day])).rows[0];
    if (!was) throw new Bad(404, 'not_found');
    await audit(req, 'davomat_clear', String(id), { day, was });
    await changed(id);
    return { ok: true, day: (await dayTable([id], day, day)).get(id)![0] };
  }));

  /* ---------- администратор: правила и закрытие месяца ---------- */
  const adm = { preHandler: requireRole('admin') };
  app.put('/api/davomat/settings', adm, async (req, reply) => run(reply, async () => {
    const b = (req.body ?? {}) as any, num = (x: unknown, max: number) => { const n = typeof x === 'number' ? x : NaN; if (!Number.isInteger(n) || n < 0 || n > max) throw new Bad(400, 'bad_number'); return n; };
    const s = { grace: num(b.grace, 60), remind: num(b.remind, 240) };
    await setSetting('davomat', s); await audit(req, 'davomat_settings', undefined, s); changedAll();
    return { ok: true, settings: s };
  }));
  const pastMonth = (req: FastifyRequest): string => {
    const ym = String((req.params as any).month);
    if (!isDay(`${ym}-01`)) throw new Bad(400, 'bad_date');
    if (ym >= tzDate().slice(0, 7)) throw new Bad(400, 'month_not_over');
    return ym;
  };
  app.post('/api/davomat/months/:month/close', adm, async (req, reply) => run(reply, async () => {
    const ym = pastMonth(req);
    if (!(await closeMonth(ym, req.user!.id))) throw new Bad(409, 'month_closed');
    await audit(req, 'davomat_month_close', ym); changedAll();
    return { ok: true };
  }));
  app.post('/api/davomat/months/:month/open', adm, async (req, reply) => run(reply, async () => {
    const ym = pastMonth(req);
    if (!(await openMonth(ym))) throw new Bad(404, 'not_found');
    await audit(req, 'davomat_month_open', ym); changedAll();
    return { ok: true };
  }));

  const idList = (x: unknown): number[] => { if (!Array.isArray(x) || !x.length || x.length > 1000 || !x.every((n) => Number.isInteger(n))) throw new Bad(400, 'invalid'); return x; };
  /** «Остальные пришли вовремя»: только у кого рабочий день, ничего не внесено, сам не отмечался и смена уже началась. */
  app.post('/api/davomat/bulk', edit, async (req, reply) => run(reply, async () => {
    const u = req.user!, b = (req.body ?? {}) as any, day = await editable(u, b.day), ask = idList(b.ids).filter((id) => id !== u.id || isAdmin(u));
    const ids = (await q(`SELECT u.id FROM users u WHERE ${PEOPLE} AND u.id=ANY($1::int[])`, [ask])).rows.map((r) => r.id as number);
    const t = await dayTable(ids, day, day), nowMin = day === tzDate() ? tzMinutes() : 1440;
    const fit = ids.filter((id) => { const d = t.get(id)?.[0]; return d && !d.entry && (d.kind === 'absent' || d.kind === 'not_yet') && toMin(d.start) <= nowMin; });
    const done = fit.length ? (await q(
      `INSERT INTO attendance_days(user_id,day,status,at,bulk,entered_by) SELECT x.id, $2::date, 'in', x.at, true, $4 FROM unnest($1::int[], $3::timestamptz[]) AS x(id, at)
       ON CONFLICT DO NOTHING RETURNING user_id`, [fit, day, fit.map((id) => `${day}T${t.get(id)![0].start}:00+05:00`), u.id])).rows.map((r) => r.user_id as number) : [];
    if (done.length) { await audit(req, 'davomat_bulk', day, { ids: done }); await changed(...done); }
    return { ids: done, skipped: ask.length - done.length };
  }));
  app.post('/api/davomat/bulk/undo', edit, async (req, reply) => run(reply, async () => {
    const u = req.user!, b = (req.body ?? {}) as any, day = await editable(u, b.day);
    const ids = (await q('DELETE FROM attendance_days WHERE day=$1 AND bulk AND entered_by=$2 AND user_id=ANY($3::int[]) RETURNING user_id', [day, u.id, idList(b.ids)])).rows.map((r) => r.user_id as number);
    if (ids.length) { await audit(req, 'davomat_bulk_undo', day, { ids }); await changed(...ids); }
    return { ids };
  }));

  /* ---------- Excel ---------- */
  const RU = { sum: 'Итоги', log: 'По дням', name: 'ФИО', pos: 'Должность', came: 'Пришёл, дней', late: 'Опозданий', lateMin: 'Опоздание, мин', early: 'Ушёл раньше, мин', off: 'Выходных', sick: 'Больничный, дней', vac: 'Отпуск, дней', abs: 'Не пришёл, дней', no: 'Не внесено, дней', date: 'Дата', shift: 'Смена', st: 'Состояние', in: 'Пришёл', out: 'Ушёл', note: 'Примечание', by: 'Кто внёс', self: 'Сам сотрудник', plan: 'График',
    k: { in: 'Пришёл', off: 'Выходной', sick: 'Больничный', vacation: 'Отпуск', absent: 'Не пришёл', no: 'Не внесено' } as Record<string, string> };
  const UZ: typeof RU = { sum: 'Yakun', log: 'Kunlar bo‘yicha', name: 'F.I.Sh.', pos: 'Lavozimi', came: 'Kelgan kunlar', late: 'Kechikishlar', lateMin: 'Kechikish, daqiqa', early: 'Erta ketish, daqiqa', off: 'Dam olish kunlari', sick: 'Bolnichniy, kun', vac: 'Ta’til, kun', abs: 'Kelmagan kunlar', no: 'Kiritilmagan kunlar', date: 'Sana', shift: 'Smena', st: 'Holati', in: 'Keldi', out: 'Ketdi', note: 'Izoh', by: 'Kim kiritdi', self: 'Xodimning o‘zi', plan: 'Grafik',
    k: { in: 'Keldi', off: 'Dam', sick: 'Bolnichniy', vacation: 'Ta’til', absent: 'Kelmadi', no: 'Kiritilmagan' } };
  const stateOf = (d: Day) => (d.entry ? d.entry.status : d.first ? 'in' : ['off', 'vacation', 'sick'].includes(d.kind) ? d.kind : d.kind === 'none' ? '' : 'no');
  app.get('/api/davomat.xlsx', see, async (req, reply) => run(reply, async () => {
    const u = req.user!, d = await load(u, req.query), w = u.lang === 'uz' ? UZ : RU, today = tzDate();
    const { default: ExcelJS } = await import('exceljs'), wb = new ExcelJS.Workbook();
    const sheet = (title: string, cols: [string, number][]) => { const ws = wb.addWorksheet(title, { views: [{ state: 'frozen', ySplit: 1 }] }); ws.columns = cols.map(([header, width]) => ({ header, width })); ws.getRow(1).font = { bold: true }; ws.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: cols.length } }; return ws; };
    const hm = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Tashkent', hour: '2-digit', minute: '2-digit' }), t = (x: string | null) => (x ? hm.format(new Date(x)) : '');
    const a = sheet(w.sum, [[w.name, 36], [w.pos, 26], [w.came, 15], [w.late, 13], [w.lateMin, 17], [w.early, 19], [w.off, 18], [w.sick, 18], [w.vac, 14], [w.abs, 18], [w.no, 20]]);
    const b = sheet(w.log, [[w.date, 12], [w.name, 36], [w.shift, 14], [w.st, 14], [w.in, 10], [w.out, 10], [w.lateMin, 17], [w.early, 19], [w.note, 32], [w.by, 32]]);
    for (const p of d.people) {
      const days = p.days.filter((x) => x.day <= today), n = (k: string) => days.filter((x) => stateOf(x) === k).length;
      a.addRow([p.name, p.position ?? '', n('in'), days.filter((x) => x.late).length, days.reduce((s, x) => s + x.late, 0), days.reduce((s, x) => s + (x.early_ok === 'approved' ? 0 : x.early ?? 0), 0), n('off'), n('sick'), n('vacation'), n('absent'), n('no')]);
      for (const x of days) { const k = stateOf(x); if (k) b.addRow([x.day.split('-').reverse().join('.'), p.name, `${x.start}–${x.end}`, w.k[k], t(x.first), t(x.last), x.late || '', x.early || '', x.entry?.note ?? '', x.entry ? x.entry.by ?? '' : x.self ? w.self : k === 'no' ? '' : w.plan]); }
    }
    await audit(req, 'davomat_export', `${d.from}..${d.to}`);
    return reply.header('content-type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet').header('content-disposition', `attachment; filename="${u.lang === 'uz' ? 'davomat' : 'poseshchaemost'}-${d.from}${d.to === d.from ? '' : `_${d.to}`}.xlsx"`).send(Buffer.from(await wb.xlsx.writeBuffer()));
  }));
}
