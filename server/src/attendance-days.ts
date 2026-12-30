// Табель по дням: итог каждого дня считается из отметок (attendance_marks), графика (users + schedule_days) и отпусков (user_leaves).
// Запись контролёра в «Посещаемости» (attendance_days) главнее отметок и графика. Итог не хранится: если график или отпуск поменяют задним числом, итог пересчитается сам. Обеда нет — только «пришёл / ушёл».
import { q } from './db.js';
import { getSetting, setSetting, tzDate, tzMinutes } from './settings.js';
import { notify } from './notify.js';
import { patternOn, patternsFor } from './work-pattern.js';

export type DayKind =
  | 'present'      // пришёл и ушёл
  | 'working'      // сегодня пришёл, ещё на работе
  | 'incomplete'   // пришёл, а уход не отметил (прошлый день)
  | 'pending'      // есть отметка, которую должен подтвердить руководитель
  | 'absent'       // рабочий день, отметок нет
  | 'not_yet'      // сегодня, отметок ещё нет
  | 'off' | 'vacation' | 'sick'
  | 'none';        // раньше приёма на работу или в будущем

export interface Day { day: string; kind: DayKind; first: string | null; last: string | null; minutes: number; planned: number;
  /** Смена по графику. */ start: string; end: string;
  /** На сколько минут пришёл позже начала смены. */ late: number;   // в пределах льготных минут — 0
  /** Рабочий день по плану. */ work: boolean;
  /** На сколько минут ушёл до конца смены и что решил руководитель. */ early: number; early_ok: 'pending' | 'approved' | 'rejected' | null;
  /** Когда отметился сам. */ self: string | null;
  entry: { status: string; note: string; by: string | null; at: string } | null }
/** grace — опоздание не больше стольких минут не считается; remind — через сколько минут после начала смены напомнить контролёру о неотмеченных (0 — не напоминать). */
export interface DavomatSettings { grace: number; remind: number }
export const davomatSettings = async (): Promise<DavomatSettings> => ({ grace: 5, remind: 30, ...(await getSetting<Partial<DavomatSettings>>('davomat', {})) });
export const monthClosed = async (day: string): Promise<boolean> => (await q(`SELECT 1 FROM attendance_months WHERE month=date_trunc('month', $1::date)::date`, [day])).rows.length > 0;
const toMin = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));
const isoDow = (day: string) => { const d = new Date(`${day}T00:00:00Z`).getUTCDay(); return d === 0 ? 7 : d; };
const addDays = (day: string, n: number) => new Date(Date.parse(`${day}T00:00:00Z`) + n * 864e5).toISOString().slice(0, 10);

export function datesBetween(from: string, to: string): string[] {
  const out: string[] = [];
  for (let d = from; d <= to && out.length < 62; d = addDays(d, 1)) out.push(d);
  return out;
}

/** Дни людей за период [from, to] (YYYY-MM-DD, не больше 62 дней). */
export async function dayTable(ids: number[], from: string, to: string): Promise<Map<number, Day[]>> {
  const out = new Map<number, Day[]>();
  if (!ids.length) return out;
  const dates = datesBetween(from, to), today = tzDate();
  const [us, sd, lv, mk, en, fr, { grace }, el] = await Promise.all([
    q(`SELECT id, days_off, to_char(shift_start,'HH24:MI') AS s, to_char(shift_end,'HH24:MI') AS e,
              to_char(COALESCE(hired_at, created_at::date),'YYYY-MM-DD') AS since
         FROM users WHERE id = ANY($1::int[])`, [ids]),
    q(`SELECT user_id, to_char(day,'YYYY-MM-DD') AS day, kind, to_char(shift_start,'HH24:MI') AS s, to_char(shift_end,'HH24:MI') AS e
         FROM schedule_days WHERE status='approved' AND day BETWEEN $2::date AND $3::date AND user_id = ANY($1::int[])`, [ids, from, to]),
    q(`SELECT user_id, kind, to_char(from_date,'YYYY-MM-DD') AS f, to_char(to_date,'YYYY-MM-DD') AS t
         FROM user_leaves WHERE from_date <= $3::date AND to_date >= $2::date AND user_id = ANY($1::int[])`, [ids, from, to]),
    q(`SELECT user_id, to_char(work_date,'YYYY-MM-DD') AS day, kind, at, status FROM attendance_marks
        WHERE work_date BETWEEN $2::date AND $3::date AND status <> 'rejected' AND user_id = ANY($1::int[]) ORDER BY at`, [ids, from, to]),
    q(`SELECT d.user_id, to_char(d.day,'YYYY-MM-DD') AS day, d.status, d.at, d.note, d.entered_at, a.name AS by FROM attendance_days d LEFT JOIN users a ON a.id=d.entered_by
        WHERE d.day BETWEEN $2::date AND $3::date AND d.user_id = ANY($1::int[])`, [ids, from, to]),
    // закрытые месяцы: итог сохранён; текущий месяц закрыть нельзя
    from.slice(0, 7) < today.slice(0, 7) ? q(`SELECT user_id, to_char(day,'YYYY-MM-DD') AS day, data FROM attendance_frozen WHERE day BETWEEN $2::date AND $3::date AND user_id = ANY($1::int[])`, [ids, from, to]) : { rows: [] as any[] },
    davomatSettings(),
    q(`SELECT user_id, to_char(work_date,'YYYY-MM-DD') AS day, status FROM attendance_early WHERE left_at IS NOT NULL AND work_date BETWEEN $2::date AND $3::date AND user_id = ANY($1::int[])`, [ids, from, to]),
  ]);
  const elBy = new Map(el.rows.map((r) => [`${r.user_id}|${r.day}`, r.status]));
  const frBy = new Map(fr.rows.map((r) => [`${r.user_id}|${r.day}`, r.data as Day]));
  const enBy = new Map(en.rows.map((r) => [`${r.user_id}|${r.day}`, r]));
  const sdBy = new Map(sd.rows.map((r) => [`${r.user_id}|${r.day}`, r]));
  const lvBy = new Map<number, any[]>();
  for (const r of lv.rows) lvBy.set(r.user_id, [...(lvBy.get(r.user_id) ?? []), r]);
  const mkBy = new Map<string, any[]>();
  for (const r of mk.rows) { const k = `${r.user_id}|${r.day}`; mkBy.set(k, [...(mkBy.get(k) ?? []), r]); }

  const hist = await patternsFor(ids);
  for (const u of us.rows) {
    const days: Day[] = [];
    for (const day of dates) {
      const frozen = frBy.get(`${u.id}|${day}`);
      if (frozen) { days.push(frozen); continue; }
      const pt = patternOn(hist.get(u.id), day, { days_off: u.days_off ?? [], shift_start: u.s, shift_end: u.e });
      // план дня: постоянный график на эту дату, поверх него — одобренная особая смена или выходной, поверх всего — отпуск
      let plan: 'work' | 'off' | 'vacation' | 'sick' = pt.days_off.includes(isoDow(day)) ? 'off' : 'work';
      let s = pt.shift_start, e = pt.shift_end;
      const o = sdBy.get(`${u.id}|${day}`);
      if (o) { plan = o.kind; if (o.kind === 'work') { s = o.s ?? s; e = o.e ?? e; } }
      const leave = (lvBy.get(u.id) ?? []).find((l) => day >= l.f && day <= l.t);
      if (leave) plan = leave.kind;
      const ent = enBy.get(`${u.id}|${day}`);
      if (ent && ent.status !== 'absent') plan = ent.status === 'in' ? plan : ent.status;
      const planned = plan === 'work' ? Math.max(0, toMin(e) - toMin(s)) : 0;

      const own = mkBy.get(`${u.id}|${day}`) ?? [], self = own.find((m) => m.kind === 'in');
      const marks = !ent ? own : ent.status !== 'in' ? [] : [{ kind: 'in', at: ent.at, status: 'ok' }, ...own.filter((m) => m.at > ent.at).map((m) => ({ ...m, status: 'ok' }))];
      let gone = false;
      let kind: DayKind = 'none', first: string | null = null, last: string | null = null, minutes = 0;
      if (ent && ent.status !== 'in') kind = ent.status;
      else if (marks.length) {
        // пары «пришёл → ушёл»; незакрытый приход минут не даёт
        let openAt: Date | null = null;
        for (const m of marks) {
          if (m.kind === 'in') { openAt ??= new Date(m.at); first ??= new Date(m.at).toISOString(); }
          else if (openAt) { minutes += Math.max(0, Math.round((new Date(m.at).getTime() - openAt.getTime()) / 60000)); openAt = null; last = new Date(m.at).toISOString(); }
        }
        gone = !openAt;
        if (marks.some((m) => m.status === 'pending')) kind = 'pending';
        else if (openAt) kind = day === today ? 'working' : ent ? 'present' : 'incomplete';   // уход контролёр не вносит, его отсутствие — не ошибка
        else kind = 'present';
      } else if (day >= u.since && day <= today) {
        if (plan === 'off' || plan === 'vacation' || plan === 'sick') kind = plan;
        else kind = day < today ? 'absent' : 'not_yet';
      }
      const lag = first && plan === 'work' ? tzMinutes(new Date(first)) - toMin(s) : 0;
      const cut = gone && last && plan === 'work' && toMin(e) > toMin(s) ? Math.max(0, toMin(e) - tzMinutes(new Date(last))) : 0;
      days.push({ day, work: plan === 'work', early: cut, early_ok: cut ? elBy.get(`${u.id}|${day}`) ?? null : null, kind, first, last, minutes, planned: day < today ? planned : 0, start: s, end: e,
        late: lag > grace ? lag : 0, self: self ? new Date(self.at).toISOString() : null,
        entry: ent ? { status: ent.status, note: ent.note, by: ent.by, at: new Date(ent.entered_at).toISOString() } : null });
    }
    out.set(u.id, days);
  }
  return out;
}

export function summarize(days: Day[]) {
  const c = { present: 0, absent: 0, incomplete: 0, pending: 0, vacation: 0, sick: 0, minutes: 0, planned: 0, late_days: 0, late_min: 0, early_days: 0, early_min: 0 };
  for (const d of days) {
    if (d.kind === 'present' || d.kind === 'working') c.present++;
    else if (d.kind in c) (c as any)[d.kind]++;
    c.minutes += d.minutes; c.planned += d.planned; if (d.late) { c.late_days++; c.late_min += d.late; }
    if (d.early && d.early_ok !== 'approved') { c.early_days++; c.early_min += d.early; }   // с разрешения руководителя — не нарушение
  }
  return c;
}

/** Напоминание тем, кто вчера не отметил уход (раз в сутки, после 10:00 по Ташкенту). */
export async function attendanceReminders(): Promise<number> {
  const today = tzDate();
  if (tzMinutes() < 600) return 0;
  if ((await getSetting<string>('attendance_remind_last', '')) === today) return 0;
  await setSetting('attendance_remind_last', today);
  const yest = addDays(today, -1);
  const ids = (await q(`SELECT id FROM users WHERE active AND NOT is_system`)).rows.map((r) => r.id as number);
  const t = await dayTable(ids, yest, yest);
  const who = ids.filter((id) => t.get(id)?.[0]?.kind === 'incomplete');
  if (who.length) await notify(who, 'attendance', 'Вы не отметили уход', 'Вчера не было отметки ухода. Сообщите руководителю — он подтвердит время.', '#/att');
  return who.length;
}
