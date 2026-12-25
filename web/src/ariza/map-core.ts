// Расчёты карты заявок без DOM: перенесены из дашборда (rank.js, map.js, leader-share.js, parts.js), числа обязаны совпадать. Покрыто тестом server/test/arizalar-map.test.ts.

/** Период рейтинга, дней. */
export const PERIOD = 7;
/** Медиана считается по заявкам, принятым за столько дней. */
export const WINDOW = 30;
/** Меньше заявок за период — в рейтинг не попадает. */
export const MIN_REQUESTS = 30;
export const LATE_HOURS = 24;
export const STEPS = 5;
/** Мало заявок: со всеми не сравниваются. */
export const QUIET = ['Jizzax', 'Xorazm'];
/** Ступени медианы (до этого дня включительно): светлее — быстрее. */
export const BANDS = [3, 4, 6, 8, Infinity];

export type Metric = 'days' | 'open' | 'p0' | 'parts' | 'etas' | 'year' | 'leader';
export type Hist = [number, number, number][];
export interface Totals { total: number; open: number; overdue: number; late_days: number; p0: number; n: number; fast: number; openDays: number; done: number; handled: number; hist: Hist; past: Hist }
export interface Region extends Totals { id: number; name: string; manager: string; days: number | null; before: number | null }
export interface Row extends Region { etas: number; late: number; urgent: number; broken: number; requests: number }

export const fmt = (v: number) => (v === Infinity ? `${WINDOW}+` : v.toLocaleString('ru-RU', { maximumFractionDigits: 1 }));

/** Показатели карты по роли в заявках. */
export const metricsFor = (role: string): Metric[] => (({
  admin: ['days', 'open', 'p0', 'parts', 'etas', 'year', 'leader'], senior: ['days', 'open', 'p0', 'parts', 'etas'], supervisor: ['days', 'open', 'p0', 'etas'],
  manager: ['days', 'open', 'p0'], brand: ['open', 'p0', 'parts'], operator: ['open', 'etas'],
}) as Record<string, Metric[]>)[role] ?? [];

/** Что открыть сразу: руководству — скорость, остальным — открытые. */
export const firstMetric = (role: string): Metric => (['admin', 'senior', 'supervisor'].includes(role) ? 'days' : 'open');

/** hist: [дней, закрыто, открыто]. День, к которому закрыта половина (Каплан — Мейер: открытые тоже учтены); не закрыта — Infinity; заявок нет — null. */
export function closeDays(hist: Hist): number | null {
  const days = new Map<number, [number, number]>();
  let risk = 0;
  for (const [day, closed, open] of hist) { const at = days.get(day) ?? [0, 0]; days.set(day, [at[0] + closed, at[1] + open]); risk += closed + open; }
  if (!risk) return null;
  let alive = 1;
  for (const [day, [closed, open]] of [...days].sort((a, b) => a[0] - b[0])) {
    alive *= 1 - closed / risk;
    if (alive <= 0.5 + 1e-9) return day;
    risk -= closed + open;
  }
  return Infinity;
}
/** 1 — медленнее, чем неделю назад, -1 — быстрее, 0 — так же или сравнить не с чем. */
export const tendency = (s: { days: number | null; before: number | null }) => (s.days === null || s.before === null || s.days === s.before ? 0 : s.days > s.before ? 1 : -1);
const fastShare = (s: Totals) => (s.n ? s.fast / s.n : 0);
export const ranked = <T extends Totals & { days: number | null }>(items: T[]): T[] => items.filter((s) => s.handled >= MIN_REQUESTS && s.days !== null)
  .sort((a, b) => (a.days === b.days ? 0 : a.days! - b.days!) || fastShare(b) - fastShare(a));

const zero = (): Totals => ({ total: 0, open: 0, overdue: 0, late_days: 0, p0: 0, n: 0, fast: 0, openDays: 0, done: 0, handled: 0, hist: [], past: [] });

/** По каждому региону: пришло, открыто, просрочено, P0 и скорость. brand 0 — все. */
export function regionStats(data: any, brand: number): Region[] {
  const mine = (r: any) => !brand || r.brand_id === brand;
  return data.regions.map((region: any) => {
    const s = zero(), here = (r: any) => r.region_id === region.id && mine(r);
    for (const r of data.trend) if (here(r)) s.total += r.total;
    for (const r of data.current) if (here(r)) { s.open += r.open; s.overdue += r.overdue; s.late_days += r.late_days; if (r.p0) s.p0 += r.open; }
    for (const r of data.speed) if (here(r)) { s.n += r.n; s.fast += r.fast; s.openDays += r.open_days; s.done += r.done; s.handled += r.handled; s.hist.push(...r.hist); s.past.push(...(r.past ?? [])); }
    return { id: region.id, name: region.name, manager: region.manager.trim(), ...s, days: closeDays(s.hist), before: closeDays(s.past) };
  });
}
export function managerStats(regions: Region[]) {
  const map = new Map<string, Region[]>();
  for (const r of regions) if (r.manager) { const k = r.manager.toLowerCase(); map.set(k, [...(map.get(k) ?? []), r]); }
  return [...map.values()].map((list) => {
    const s: any = zero();
    for (const r of list as any[]) for (const k in s) s[k] = Array.isArray(s[k]) ? s[k].concat(r[k]) : s[k] + r[k];
    return { ...(s as Totals), name: list[0].manager, ids: list.map((r) => r.id), regions: list.map((r) => r.name), days: closeDays(s.hist) };
  });
}
export const share = (s: Totals) => Math.round(100 * fastShare(s));
/** Доля просроченных, %. Если есть и те и другие, округление не даёт 0 или 100. */
export function lateShare({ open, overdue }: { open: number; overdue: number }): number | null {
  if (!open) return null;
  const p = Math.round((100 * overdue) / open);
  return overdue && overdue < open ? Math.min(99, Math.max(1, p)) : p;
}
export const sumOpen = (rows: { open: number; overdue: number }[]) => rows.reduce((a, r) => ({ open: a.open + r.open, overdue: a.overdue + r.overdue }), { open: 0, overdue: 0 });
/** По брендам; ключ 0 — все. */
export function brandCounts(rows: any[], key: string) {
  const m = new Map<number, number>([[0, 0]]);
  for (const r of rows) { m.set(0, m.get(0)! + r[key]); m.set(r.brand_id, (m.get(r.brand_id) ?? 0) + r[key]); }
  return m;
}
export function partsByRegion(rows: any[], id: number, brand: number) {
  const mine = rows.filter((r) => r.region_id === id && (!brand || r.brand_id === brand));
  return { open: mine.reduce((n, r) => n + r.qty, 0), requests: new Set(mine.flatMap((r) => r.requests)).size };
}

export const isLate = (r: any) => r.status === 'pending' && Math.floor((Date.now() - Date.parse(r.requestedAt)) / 36e5) >= LATE_HOURS;
/** Обещание нарушено: дата последнего ответа прошла, заявка открыта, нового запроса нет. */
export function brokenRows(pending: any[], answered: any[], today: string): any[] {
  const last = new Map<string, any>(), asked = new Set(pending.map((r) => r.request));
  for (const r of answered) if (!(last.get(r.request)?.id > r.id)) last.set(r.request, r);
  return [...last.values()].filter((r) => r.open && r.promisedDate < today && !asked.has(r.request));
}
export type Only = 'all' | 'late' | 'broken' | 'urgent';
export const onlyRows = (k: Only, pending: any[], answered: any[], today: string) => (k === 'broken' ? brokenRows(pending, answered, today) : k === 'late' ? pending.filter(isLate) : k === 'urgent' ? pending.filter((r) => r.category === 'urgent') : pending);

/** Показатель региона. У запросов цвет и место — по просроченным ответам, а подпись — все ожидающие. */
export const value = (s: Row, m: Metric): number | null => (m === 'days' ? s.days : m === 'etas' ? s.late : m === 'p0' ? s.p0 : s.open);
export const step = (v: number, max: number, m: Metric) => (m === 'days' ? BANDS.findIndex((to) => v <= to) : max ? Math.min(STEPS - 1, Math.floor((v / max) * STEPS)) : 0);
export const text = (s: Row | undefined, m: Metric) => { const v = s && (m === 'etas' ? s.etas : value(s, m)); return v == null ? '—' : fmt(v); };
const desc = (a: number, b: number) => (a === b ? 0 : b - a);
export function rankRows(rows: Row[], m: Metric): Row[] {
  const apart = (s: Row) => Number(m === 'days' && QUIET.includes(s.name));
  return rows.filter((s) => value(s, m) !== null).sort((a, b) => apart(a) - apart(b) || desc(value(a, m)!, value(b, m)!) || (m === 'etas' ? b.etas - a.etas : 0));
}
