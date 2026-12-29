// Отчёт по перерывам за день, неделю или месяц: расчёт отделён от адресов (modules/breaks.ts), чтобы страница и Excel показывали одни и те же числа.
import { DEFAULTS, KINDS, bonusDay, lunchDone, overSec, type BreakSettings, type Kind } from './breaks.js';
import { q } from './db.js';
import { tzDate, tzMinutes } from './settings.js';

export type Period = 'day' | 'week' | 'month';
export interface Range { from: string; to: string }
const iso = (d: Date) => d.toISOString().slice(0, 10);
const utc = (day: string) => new Date(`${day}T00:00:00Z`);
const plus = (day: string, n: number) => iso(new Date(utc(day).getTime() + n * 86_400_000));
export const isDate = (x: unknown): x is string => typeof x === 'string' && /^20\d\d-\d\d-\d\d$/.test(x) && !Number.isNaN(utc(x).getTime()) && iso(utc(x)) === x;

/** Границы периода, в который попадает день: неделя — с понедельника, месяц — календарный. */
export function rangeOf(period: Period, day: string): Range {
  if (period === 'day') return { from: day, to: day };
  if (period === 'week') { const from = plus(day, -((utc(day).getUTCDay() + 6) % 7)); return { from, to: plus(from, 6) }; }
  const from = `${day.slice(0, 7)}-01`, d = utc(from);
  return { from, to: iso(new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0))) };
}
export const prevRange = (period: Period, r: Range): Range => rangeOf(period, plus(r.from, -1));

export interface StatRow { id: number; user_id: number; name: string; position: string | null; avatar_v: number; kind: Kind; note: string; one_max: number | null; day: string; started_at: Date; ended_at: Date | null; by_control: boolean; auto_closed: boolean }
/** Незакрытый перерыв считается до текущей минуты. Закрытый системой (forgot) времени не даёт: когда человек вернулся, неизвестно. */
export const secOf = (b: Pick<StatRow, 'started_at' | 'ended_at' | 'auto_closed'>, now: number) => (b.auto_closed ? 0 : Math.max(0, Math.round(((b.ended_at?.getTime() ?? now) - b.started_at.getTime()) / 1000)));

export async function statRows(r: Range, userId: number | null = null): Promise<StatRow[]> {
  return (await q<StatRow>(
    `SELECT b.id::int AS id, b.user_id, u.name, u.position, u.avatar_v, b.kind, b.note, b.one_max, to_char(b.work_date,'YYYY-MM-DD') AS day, b.started_at, b.ended_at,
            (b.started_by IS NOT NULL OR b.ended_by IS NOT NULL) AS by_control, b.auto_closed
       FROM breaks b JOIN users u ON u.id=b.user_id
      WHERE b.work_date BETWEEN $1::date AND $2::date AND ($3::int IS NULL OR b.user_id=$3) ORDER BY b.started_at, b.id`, [r.from, r.to, userId])).rows;
}

export interface StatClear { user_id: number; day: string; pot: 'lunch' | 'rest'; sec: number }
const statClears = async (r: Range): Promise<StatClear[]> => (await q<StatClear>(`SELECT user_id, to_char(work_date,'YYYY-MM-DD') AS day, pot, sum(sec)::int AS sec FROM break_clears WHERE work_date BETWEEN $1::date AND $2::date GROUP BY 1,2,3`, [r.from, r.to])).rows;

const zero = () => ({ count: 0, lunch: 0, rest: 0, work: 0, forgot: 0, by_control: 0 });
type Sums = ReturnType<typeof zero>;
function add(t: Sums, b: StatRow, sec: number) {
  t.count++; t[b.kind === 'work' ? 'work' : b.kind === 'lunch' ? 'lunch' : 'rest'] += sec;
  if (b.auto_closed) t.forgot++;
  if (b.by_control) t.by_control++;
}
export interface PersonStat extends Sums { user_id: number; name: string; position: string | null; avatar_v: number; days: number; over: number; over_days: number; longest: number; cleared: number; /** секунд бонуса потрачено */ bonus: number }

/** Сводка. Превышение считается за каждый день отдельно (правило лимитов — overSec: остаток обеда переходит на остальные перерывы) и складывается.
 *  Обнулённое руководителем время (clears) уменьшает только превышение: сколько человек отсутствовал на самом деле, в отчёте не меняется. */
export function summarize(rows: StatRow[], s: Pick<BreakSettings, 'lunch' | 'rest'> & Partial<BreakSettings>, r: Range, now = Date.now(), clears: StatClear[] = []) {
  const people = new Map<number, PersonStat>(), perDay = new Map<string, { p: PersonStat; day: string; lunch: number; rest: number; each: number; lunches: StatRow[]; exits: Parameters<typeof bonusDay>[0] }>();
  const kinds = new Map<Kind, { count: number; sec: number }>(KINDS.map((k) => [k, { count: 0, sec: 0 }]));
  const days = new Map<string, Sums & { day: string; people: number; over_people: number }>();
  for (let d = r.from; d <= r.to; d = plus(d, 1)) days.set(d, { day: d, people: 0, over_people: 0, ...zero() });
  const hours = Array.from({ length: 24 }, (_, hour) => ({ hour, count: 0, lunch: 0 }));
  const total = { ...zero(), people: 0, person_days: 0, over: 0, over_people: 0, over_days: 0, avg: 0, cleared: 0, bonus: 0 };
  for (const b of rows) {
    const sec = secOf(b, now);
    let p = people.get(b.user_id);
    if (!p) people.set(b.user_id, p = { user_id: b.user_id, name: b.name, position: b.position, avatar_v: b.avatar_v, days: 0, over: 0, over_days: 0, longest: 0, cleared: 0, bonus: 0, ...zero() });
    for (const t of [total, p, days.get(b.day)!]) add(t, b, sec);
    if (b.kind !== 'work') p.longest = Math.max(p.longest, sec);
    const k = kinds.get(b.kind)!; k.count++; k.sec += sec;
    const h = hours[Math.floor(tzMinutes(b.started_at) / 60)]; h.count++; if (b.kind === 'lunch') h.lunch++;
    const key = `${b.user_id} ${b.day}`;
    let x = perDay.get(key);
    if (!x) perDay.set(key, x = { p, day: b.day, lunch: 0, rest: 0, each: 0, lunches: [], exits: [] });
    if (b.kind === 'lunch') x.lunches.push(b);
    x.exits.push({ ...b, sec, open: !b.ended_at });
    if (b.kind !== 'work') x[b.kind === 'lunch' ? 'lunch' : 'rest'] += sec;
  }
  for (const x of perDay.values()) {
    const b = bonusDay(x.exits, { bonus_max: s.bonus_max ?? DEFAULTS.bonus_max, min_bonus: s.min_bonus ?? DEFAULTS.min_bonus });
    x.each = b.over; x.p.bonus += b.used; total.bonus += b.used;
  }
  for (const c of clears) {
    const x = perDay.get(`${c.user_id} ${c.day}`);
    if (!x) continue;
    const sec = Math.min(c.sec, x[c.pot]);
    x[c.pot] -= sec; if (c.pot === 'rest') x.each = Math.max(0, x.each - sec); x.p.cleared += sec; total.cleared += sec;
  }
  for (const x of perDay.values()) {
    const over = overSec(x, lunchDone(x.lunches, s), s, x.each), d = days.get(x.day)!;
    x.p.days++; d.people++; total.person_days++;
    if (over) { x.p.over += over; x.p.over_days++; d.over_people++; total.over += over; total.over_days++; }
  }
  total.people = people.size; total.over_people = [...people.values()].filter((p) => p.over).length;
  total.avg = total.person_days ? Math.round((total.lunch + total.rest) / total.person_days) : 0;
  return { total, people: [...people.values()].sort((a, b) => b.over - a.over || b.lunch + b.rest - a.lunch - a.rest || a.name.localeCompare(b.name)), kinds: [...kinds].map(([kind, v]) => ({ kind, ...v })), days: [...days.values()], hours };
}

export async function breakStats(period: Period, date: string, s: BreakSettings) {
  const r = rangeOf(period, date), prev = prevRange(period, r);
  const [rows, before, cl, clBefore] = await Promise.all([statRows(r), statRows(prev), statClears(r), statClears(prev)]), now = Date.now();
  return { period, ...r, today: tzDate(), limits: { lunch: s.lunch, rest: s.rest, each: s.each }, prev: { ...prev, total: summarize(before, s, prev, now, clBefore).total }, ...summarize(rows, s, r, now, cl), rows };
}

/* ---------- Excel ---------- */
const RU = { sum: 'Сводка', people: 'Сотрудники', log: 'Перерывы', period: 'Период', n: 'Показатель', v: 'Значение', cnt: 'Перерывов', who: 'Брали перерывы, чел.', avg: 'В среднем на человека в день, мин', over: 'Сверх лимита, мин', overDays: 'Дней с превышением', overPeople: 'Превысили лимит, чел.', forgot: 'Не отметили возвращение', ctl: 'Отметил контролёр', cleared: 'Обнулено руководителем, мин', bonus: 'Использован бонус, мин',
  limL: 'Лимит обеда, мин в день', limR: 'Лимит других перерывов, мин в день', limE: 'На один выход, кроме обеда, мин', name: 'ФИО', pos: 'Должность', days: 'Дней с перерывами', lunch: 'Обед, мин', rest: 'Другие перерывы, мин', work: 'По работе, мин', longest: 'Самый долгий, мин', date: 'Дата', kind: 'Причина', from: 'Вышел', to: 'Вернулся', min: 'Минут', note: 'Примечание', still: 'ещё не вернулся',
  why: 'Пояснение',
  k: { lunch: 'Обед', tea: 'Чай / кофе', prayer: 'Намаз', wc: 'Туалет', personal: 'Личное дело', other: 'Другое', work: 'По работе' } as Record<Kind, string> };
const UZ: typeof RU = { sum: 'Umumiy', people: 'Xodimlar', log: 'Tanaffuslar', period: 'Davr', n: 'Ko‘rsatkich', v: 'Qiymat', cnt: 'Tanaffuslar soni', who: 'Tanaffusga chiqqanlar', avg: 'Bir kishiga kuniga o‘rtacha, daq', over: 'Limitdan oshgan, daq', overDays: 'Limitdan oshgan kunlar', overPeople: 'Limitdan oshganlar, kishi', forgot: 'Qaytganini belgilamagan', ctl: 'Nazoratchi belgilagan', cleared: 'Rahbar tozalagan, daq', bonus: 'Ishlatilgan bonus, daq',
  limL: 'Tushlik limiti, kuniga daq', limR: 'Boshqa tanaffuslar limiti, kuniga daq', limE: 'Bir chiqishga (tushlikdan tashqari), daq', name: 'F.I.Sh.', pos: 'Lavozimi', days: 'Tanaffusli kunlar', lunch: 'Tushlik, daq', rest: 'Boshqa tanaffuslar, daq', work: 'Ish yuzasidan, daq', longest: 'Eng uzuni, daq', date: 'Sana', kind: 'Sababi', from: 'Chiqdi', to: 'Qaytdi', min: 'Daqiqa', note: 'Izoh', still: 'hali qaytmagan',
  why: 'Izoh (sabab)',
  k: { lunch: 'Tushlik', tea: 'Choy / kofe', prayer: 'Namoz', wc: 'Hojatxona', personal: 'Shaxsiy ish', other: 'Boshqa', work: 'Ish yuzasidan' } };
const min = (sec: number) => Math.round(sec / 6) / 10;
const dmy = (d: string) => d.split('-').reverse().join('.');
export async function statsXlsx(d: Awaited<ReturnType<typeof breakStats>>, lang: string): Promise<Buffer> {
  const { default: ExcelJS } = await import('exceljs');
  const w = lang === 'uz' ? UZ : RU, t = d.total, wb = new ExcelJS.Workbook();
  const sheet = (title: string, cols: [string, number][]) => {
    const ws = wb.addWorksheet(title, { views: [{ state: 'frozen', ySplit: 1 }] });
    ws.columns = cols.map(([header, width]) => ({ header, width })); ws.getRow(1).font = { bold: true };
    return ws;
  };
  const a = sheet(w.sum, [[w.n, 44], [w.v, 26]]);
  for (const x of [[w.period, d.from === d.to ? dmy(d.from) : `${dmy(d.from)} – ${dmy(d.to)}`], [w.who, t.people], [w.cnt, t.count], [w.avg, min(t.avg)], [w.lunch, min(t.lunch)], [w.rest, min(t.rest)], [w.work, min(t.work)], [w.overPeople, t.over_people], [w.over, min(t.over)], [w.bonus, min(t.bonus)], [w.cleared, min(t.cleared)],
    [w.forgot, t.forgot], [w.ctl, t.by_control], [w.limL, d.limits.lunch], [w.limR, d.limits.rest], ...(d.limits.each ? [[w.limE, d.limits.each]] : [])]) a.addRow(x);
  a.getColumn(2).alignment = { horizontal: 'right' };
  const b = sheet(w.people, [[w.name, 36], [w.pos, 26], [w.days, 18], [w.cnt, 16], [w.lunch, 14], [w.rest, 24], [w.work, 18], [w.over, 20], [w.overDays, 22], [w.longest, 18], [w.forgot, 26], [w.ctl, 22], [w.cleared, 28], [w.bonus, 24]]);
  for (const p of d.people) b.addRow([p.name, p.position ?? '', p.days, p.count, min(p.lunch), min(p.rest), min(p.work), min(p.over), p.over_days, min(p.longest), p.forgot, p.by_control, min(p.cleared), min(p.bonus)]);
  b.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: 14 } };
  const c = sheet(w.log, [[w.date, 12], [w.name, 36], [w.kind, 16], [w.from, 10], [w.to, 10], [w.min, 10], [w.why, 40], [w.note, 28]]);
  const hm = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Tashkent', hour: '2-digit', minute: '2-digit' });
  for (const x of d.rows) c.addRow([dmy(x.day), x.name, w.k[x.kind], hm.format(x.started_at), x.ended_at && !x.auto_closed ? hm.format(x.ended_at) : '', x.auto_closed ? '' : min(secOf(x, Date.now())), x.note, x.auto_closed ? w.forgot : !x.ended_at ? w.still : x.by_control ? w.ctl : '']);
  c.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: 8 } };
  return Buffer.from(await wb.xlsx.writeBuffer());
}
