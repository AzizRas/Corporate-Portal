// Расчёты «Статистики» без DOM: перенесены из дашборда (stats.js), числа обязаны совпадать. Покрыто тестом server/test/arizalar-map.test.ts.
import { PERIOD } from './map-core';

export type Bucket = 'day' | 'week' | 'month';
export interface Cur { open: number; overdue: number; late_days: number }
export interface Flow { total: number; open: number; overdue: number; written: number }
export interface Point extends Flow { at: string }

export function add<K extends string>(rows: any[], keys: readonly K[]): Record<K, number> {
  const a = Object.fromEntries(keys.map((k) => [k, 0])) as Record<K, number>;
  for (const r of rows) for (const k of keys) a[k] += r[k];
  return a;
}
export const pct = (a: number, b: number) => (b ? Math.round((100 * a) / b) : 0);
export const avgLate = (s: Cur) => (s.overdue ? Math.round(s.late_days / s.overdue) : 0);
export const curOf = (rows: any[]): Cur => add(rows, ['open', 'overdue', 'late_days']);
export const closedOf = (p: Flow) => p.total - p.open - p.written;
export function group<T, K>(rows: T[], key: (r: T) => K): [K, T[]][] {
  const m = new Map<K, T[]>();
  for (const r of rows) { const k = key(r), l = m.get(k); if (l) l.push(r); else m.set(k, [r]); }
  return [...m];
}
/** Разрез открытых заявок: больше всего открытых — сверху. */
export const split = <K>(rows: any[], key: (r: any) => K) => group(rows, key).map(([k, l]) => ({ k, ...curOf(l) })).sort((a, b) => b.open - a.open);

/** Менеджеры: сейчас и среднее за PERIOD дней (для стрелок). id менеджера нет в разрезах — ключ по имени, как в дашборде. */
export function managerRows(current: any[], speed: any[], manager: (region: number) => string) {
  const past = new Map(group(speed, (r) => manager(r.region_id)).map(([name, l]) => [name, add(l, ['open_days', 'overdue_days', 'late_sum', 'p0_days'])]));
  return group(current, (r) => manager(r.region_id)).map(([name, l]) => {
    const s = curOf(l), a = past.get(name) ?? { open_days: 0, overdue_days: 0, late_sum: 0, p0_days: 0 };
    return { name, cells: [
      { v: s.open, avg: a.open_days / PERIOD }, { v: s.overdue, avg: a.overdue_days / PERIOD },
      { v: pct(s.overdue, s.open), avg: a.open_days ? (100 * a.overdue_days) / a.open_days : 0 },
      { v: avgLate(s), avg: a.overdue_days ? a.late_sum / a.overdue_days : 0 },
      { v: add(l.filter((r) => r.p0), ['open']).open, avg: a.p0_days / PERIOD },
    ] };
  }).sort((a, b) => b.cells[1].v - a.cells[1].v);
}
/** 1 — больше среднего за период, -1 — меньше; в пределах 10% — 0. */
export const trendOf = (now: number, avg: number) => (now > avg * 1.1 ? 1 : now < avg * 0.9 ? -1 : 0);

/** Все дни (недели, месяцы) периода подряд, включая пустые. */
export function timeline(data: { bucket: Bucket; day: string | null; trend: { bucket: string }[] }, days: number): string[] {
  if (!data.day) return [];
  const next = (d: string) => { const x = new Date(`${d}T00:00:00Z`); if (data.bucket === 'month') x.setUTCMonth(x.getUTCMonth() + 1); else x.setUTCDate(x.getUTCDate() + (data.bucket === 'week' ? 7 : 1)); return x.toISOString().slice(0, 10); };
  const from = data.bucket === 'day' ? new Date(Date.parse(`${data.day}T00:00:00Z`) - (days - 1) * 864e5).toISOString().slice(0, 10) : data.trend[0]?.bucket, out: string[] = [];
  for (let d = from; d && d <= data.day; d = next(d)) out.push(d);
  return out;
}
export const pointsOf = (data: any, trend: any[], days: number): Point[] => timeline(data, days).map((at) => ({ at, ...add(trend.filter((r) => r.bucket === at), ['total', 'open', 'overdue', 'written']) }));
/** Среднее поступление: незаконченный последний период его не занижает. */
export function averageOf(points: Point[], data: { bucket: Bucket; day: string | null; today: string }) {
  const full = points.length > 1 && (data.bucket !== 'day' || data.day === data.today) ? points.slice(0, -1) : points;
  return full.length ? Math.round(add(full, ['total']).total / full.length) : 0;
}
