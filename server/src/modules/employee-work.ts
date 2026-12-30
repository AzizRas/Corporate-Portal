// Рабочие данные сотрудника в карточке: дата выхода, постоянный график «с какой даты» и договор.
// Администратор и руководитель сотрудника меняют всё; HR — дату выхода и договор, график только видит.
import type { FastifyInstance } from 'fastify';
import { q, tx } from '../db.js';
import { audit, hasRole, requireAuth, type AuthUser } from '../auth.js';
import { notify } from '../notify.js';
import { getSetting, setSetting, tzDate, tzMinutes } from '../settings.js';
import { patternsFor, setPattern } from '../work-pattern.js';
import { canEditSchedule, getP } from './schedule.js';
import { PRIVILEGED } from './users.js';

const isDay = (s: unknown): s is string => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(s)) && new Date(s).toISOString().slice(0, 10) === s;
const HM = /^([01]\d|2[0-3]):[0-5]\d$/;
const addDays = (d: string, n: number) => new Date(Date.parse(`${d}T00:00:00Z`) + n * 864e5).toISOString().slice(0, 10);
const REMIND_DAYS = 30;

type Target = NonNullable<Awaited<ReturnType<typeof getP>>>;
function rights(v: AuthUser, t: Target) {
  const admin = hasRole(v, 'admin'), lead = canEditSchedule(v, t);
  // учётные записи администратора и бухгалтерии HR не правит — как и в остальной карточке; свои данные тоже
  const hr = v.roles.includes('hr') && v.id !== t.id && !t.roles.some((r) => PRIVILEGED.includes(r) && r !== 'hr');
  return { schedule: admin || lead, hired: admin || lead || hr, contract: admin || lead || hr };
}

export async function employeeWorkRoutes(app: FastifyInstance) {
  const auth = { preHandler: requireAuth };
  const target = async (req: any, reply: any) => {
    const id = Number(req.params.id);
    const t = Number.isInteger(id) && id > 0 && id <= 2147483647 ? await getP(id) : undefined;
    if (!t || (await q('SELECT is_system FROM users WHERE id=$1', [id])).rows[0].is_system) { reply.code(404).send({ error: 'not_found' }); return null; }
    const can = rights(req.user!, t);
    if (!can.hired) { await audit(req, 'access_denied', `employee_work:${id}`); reply.code(403).send({ error: 'forbidden' }); return null; }
    return { t, can };
  };

  app.get('/api/employees/:id/work', auth, async (req, reply) => {
    const x = await target(req, reply);
    if (!x) return reply;
    const { t, can } = x, today = tzDate();
    const [u, hist, mates, contract] = await Promise.all([
      q(`SELECT to_char(hired_at,'YYYY-MM-DD') AS hired_at FROM users WHERE id=$1`, [t.id]),
      patternsFor([t.id]),
      // коллеги того же узла: сколько из них отдыхает в каждый день недели
      q(`SELECT days_off FROM users WHERE active AND NOT is_system AND id<>$1 AND node_id=$2`, [t.id, t.node_id]),
      can.contract ? q(`SELECT kind,number,to_char(ends_on,'YYYY-MM-DD') AS ends_on FROM employee_contracts WHERE user_id=$1`, [t.id]) : null,
    ]);
    const next = (hist.get(t.id) ?? []).filter((p) => p.from > today).at(-1) ?? null;
    return {
      today, can, hired_at: u.rows[0].hired_at, pattern: { days_off: t.days_off, shift_start: t.shift_start, shift_end: t.shift_end }, next,
      mates: { total: mates.rows.length, off: [1, 2, 3, 4, 5, 6, 7].map((d) => mates.rows.filter((m) => m.days_off.includes(d)).length) },
      ...(contract ? { contract: contract.rows[0] ?? null } : {}),
    };
  });

  // присылают только изменённое; всё проверяется до записи, чтобы карточка не сохранилась наполовину
  app.put('/api/employees/:id/work', auth, async (req, reply) => {
    const x = await target(req, reply);
    if (!x) return reply;
    const { t, can } = x, me = req.user!, today = tzDate();
    const b = (req.body ?? {}) as { hired_at?: unknown; schedule?: any; contract?: any };
    const bad = (error: string) => reply.code(400).send({ error });
    if ((b.schedule !== undefined && !can.schedule) || (b.contract !== undefined && !can.contract)) return reply.code(403).send({ error: 'forbidden' });

    const old = (await q(`SELECT to_char(hired_at,'YYYY-MM-DD') AS hired_at, to_char(birthday,'YYYY-MM-DD') AS birthday FROM users WHERE id=$1`, [t.id])).rows[0];
    const hired = b.hired_at === '' ? null : b.hired_at;
    if (hired !== undefined && hired !== null && (!isDay(hired) || hired < '1970-01-01' || hired > addDays(today, 366) || (old.birthday && hired <= old.birthday))) return bad('invalid_hired');

    const s = b.schedule;
    let pat: { days_off: number[]; shift_start: string; shift_end: string } | null = null;
    if (s !== undefined) {
      if (!s || !Array.isArray(s.days_off) || s.days_off.some((d: unknown) => !Number.isInteger(d) || (d as number) < 1 || (d as number) > 7)) return bad('invalid_days_off');
      const off = [...new Set<number>(s.days_off)].sort();
      if (off.length > 6) return bad('invalid_days_off');
      if (!HM.test(String(s.shift_start)) || !HM.test(String(s.shift_end)) || s.shift_start === s.shift_end) return bad('invalid_shift');
      if (!isDay(s.from) || s.from < addDays(today, -366) || s.from > addDays(today, 366)) return bad('invalid_from');
      pat = { days_off: off, shift_start: s.shift_start, shift_end: s.shift_end };
    }

    const k = b.contract;
    if (k !== undefined && k !== null) {
      if (k.kind !== 'official' && k.kind !== 'gpx') return bad('invalid_contract');
      if (k.ends_on && !isDay(k.ends_on)) return bad('invalid_contract_end');
    }

    await tx(async (c) => {
      if (hired !== undefined) await c.query('UPDATE users SET hired_at=$2 WHERE id=$1', [t.id, hired]);
      if (pat) await setPattern(c, t.id, s.from, pat, me.id);
      if (k === null) await c.query('DELETE FROM employee_contracts WHERE user_id=$1', [t.id]);
      else if (k) await c.query(
        `INSERT INTO employee_contracts(user_id,kind,number,ends_on,updated_by) VALUES($1,$2,$3,$4,$5)
         ON CONFLICT (user_id) DO UPDATE SET kind=EXCLUDED.kind,number=EXCLUDED.number,ends_on=EXCLUDED.ends_on,updated_by=EXCLUDED.updated_by,updated_at=now()`,
        [t.id, k.kind, String(k.number ?? '').trim().slice(0, 60), k.ends_on || null, me.id]);
    });
    if (hired !== undefined && hired !== old.hired_at) await audit(req, 'hired_at_update', String(t.id), { before: old.hired_at, after: hired });
    if (pat) {
      await audit(req, 'schedule_pattern', String(t.id), { from: s.from, before: { days_off: t.days_off, shift_start: t.shift_start, shift_end: t.shift_end }, after: pat });
      if (t.id !== me.id) await notify([t.id], 'dayoff', '📅', '#schedule', '#/schedule');
    }
    if (k !== undefined) await audit(req, 'contract_update', String(t.id));   // номер договора в журнал не пишется
    return { ok: true };
  });
}

/** За 30 дней до окончания договора — администраторам, HR и руководителю сотрудника, один раз на каждую дату окончания (после 09:00 по Ташкенту). */
export async function contractReminders(nowMin = tzMinutes()): Promise<number> {
  if (nowMin < 540) return 0;
  const today = tzDate();
  if ((await getSetting<string>('contract_remind_last', '')) === today) return 0;
  const due = (await q(
    `UPDATE employee_contracts c SET reminded_for=c.ends_on FROM users u
      WHERE u.id=c.user_id AND u.active AND c.ends_on BETWEEN $1::date AND $2::date AND c.reminded_for IS DISTINCT FROM c.ends_on
      RETURNING u.id, u.name, u.manager_id, to_char(c.ends_on,'DD.MM.YYYY') AS till`, [today, addDays(today, REMIND_DAYS)])).rows;
  const to = (await q(`SELECT DISTINCT u.id, u.lang, bool_or(r.role='admin') AS admin FROM users u JOIN user_roles r ON r.user_id=u.id WHERE u.active AND r.role IN ('admin','hr') GROUP BY u.id, u.lang`)).rows;
  const leads = (await q(`SELECT id, lang FROM users WHERE active AND id = ANY($1::int[])`, [due.map((d) => d.manager_id).filter(Boolean)])).rows;
  for (const d of due) for (const uz of [true, false]) for (const who of ['admin', 'lead', 'hr'] as const) {
    // каждому — один раз и со ссылкой туда, где ему открыта карточка: «Учёт сотрудников» есть только у администратора, у HR своей страницы нет
    const lead = leads.filter((x) => x.id === d.manager_id && !to.some((a) => a.id === x.id && a.admin));
    const ids = (who === 'lead' ? lead : to.filter((x) => x.admin === (who === 'admin') && !lead.some((l) => l.id === x.id))).filter((x) => (x.lang === 'uz') === uz).map((x) => x.id as number);
    if (ids.length) await notify(ids, 'system', uz ? `Shartnoma tugayapti: ${d.name}` : `Заканчивается договор: ${d.name}`, uz ? `Tugash sanasi: ${d.till}` : `Дата окончания: ${d.till}`, who === 'admin' ? '#/admin/users' : who === 'lead' ? `#/team/${d.id}` : null);
  }
  await setSetting('contract_remind_last', today);
  return due.length;
}
