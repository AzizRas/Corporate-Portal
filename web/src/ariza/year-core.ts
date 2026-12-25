// Расчёты «Отчёта 2026» без DOM: перенесены из дашборда (year.js), числа обязаны совпадать.
import type { Row } from './map-core';

/** [регион, бренд, техника, модель, месяц, P0, что сломано, сколько, дней до закрытия (null — не закрыта)] */
export type YearRow = [number | null, number, string, string, string, boolean, string, number, number | null];
export interface YearData { from: string | null; to: string | null; brands: { id: number; name: string; logo: number | null }[]; rows: YearRow[] }
export const [REGION, BRAND, PRODUCT, MODEL, MONTH, P0, BROKEN, N, DAYS] = [0, 1, 2, 3, 4, 5, 6, 7, 8] as const;

export const total = (rows: YearRow[]) => rows.reduce((n, r) => n + r[N], 0);
export const ofBrand = (d: YearData, brand: number) => (brand ? d.rows.filter((r) => r[BRAND] === brand) : d.rows);
/** Сумма по ключу, больше — выше; пустой ключ пропускается. */
export function top(rows: YearRow[], key: (r: YearRow) => string | undefined): [string, number][] {
  const m = new Map<string, number>();
  for (const r of rows) { const k = key(r); if (k) m.set(k, (m.get(k) ?? 0) + r[N]); }
  return [...m].sort((a, b) => b[1] - a[1]);
}
export function median(pairs: [number, number][]): number | null {
  const sorted = [...pairs].sort((a, b) => a[0] - b[0]), all = sorted.reduce((n, [, c]) => n + c, 0);
  const at = (place: number) => { let passed = 0; for (const [v, c] of sorted) if ((passed += c) >= place) return v; return 0; };
  return all ? (at(Math.ceil(all / 2)) + at(Math.floor(all / 2) + 1)) / 2 : null;
}
/** Медиана дней до закрытия; закрытых нет — null. */
export const closing = (rows: YearRow[]) => median(rows.filter((r) => r[DAYS] !== null).map((r) => [r[DAYS]!, r[N]]));
/** Для карты: open — все заявки региона. */
export const yearStats = (rows: YearRow[], regions: { id: number; name: string }[]) => regions.map(({ id, name }) => { const mine = rows.filter((r) => r[REGION] === id); return { id, name, open: total(mine), p0: total(mine.filter((r) => r[P0])) } as Row; });
export const brandNames = (d: YearData) => new Map(d.brands.map((b) => [b.id, b.name]));
export const models = (rows: YearRow[], names: Map<number, string>, count: number) => top(rows, (r) => (r[MODEL] ? `${r[MODEL]}${r[PRODUCT] ? ` (${r[PRODUCT]})` : ''} · ${names.get(r[BRAND])}` : '')).slice(0, count);
export const placeOf = (stats: Row[], s: Row) => [...stats].sort((a, b) => b.open - a.open).indexOf(s) + 1;

/** Все месяцы периода, и пустые тоже. Среднее — только по полным месяцам. */
export function months(rows: YearRow[], from: string, to: string) {
  const counts = new Map(top(rows, (r) => r[MONTH])), points: { at: string; n: number }[] = [];
  for (let [y, m] = from.split('-').map(Number); ; [y, m] = m === 12 ? [y + 1, 1] : [y, m + 1]) {
    const at = `${y}-${String(m).padStart(2, '0')}`;
    if (at > to.slice(0, 7)) break;
    points.push({ at, n: counts.get(at) ?? 0 });
  }
  const whole = new Date(Date.parse(`${to}T00:00:00Z`) + 864e5).getUTCDate() === 1, full = points.slice(from.endsWith('-01') ? 0 : 1, whole ? points.length : -1);
  return { points, average: full.length ? Math.round(full.reduce((n, p) => n + p.n, 0) / full.length) : 0 };
}
