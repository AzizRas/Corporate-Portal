// Подсчёт баллов за звонок. Чистый модуль: тот же расчёт на экране — web/src/quality/core.ts, их сверяет тест.
export interface Text2 { ru: string; uz: string }
/** levels — баллы по убыванию; без них — полный, половина, ноль. */
export interface Criterion { name: Text2; max: number; say: Text2; levels?: number[] }
export interface CallType { name: Text2; list: Criterion[]; zero?: Text2; danger?: boolean }
export interface Criteria { common: Criterion[]; types: CallType[] }
/** v — балл вместо полного; null — «не успел»: критерий выпадает, итог пересчитывается на 100. t — секунда записи, c — комментарий. */
export interface Mark { v: number | null; t: number; c: string }
export interface Zero { t: number; c: string }
export interface Review { type: number; marks: Record<string, Mark>; zero: Zero | null; cut: boolean }

export const PASS = 80, COMMON = 30, SPECIAL = 70;
export const levelsOf = (c: Criterion): number[] => c.levels ?? [c.max, c.max / 2, 0];
/** Критерии звонка с ключами: g0… — общие, t0… — по виду обращения. */
export const linesOf = (cr: Criteria, type: number): [string, Criterion][] =>
  [...cr.common.map((c, i): [string, Criterion] => [`g${i}`, c]), ...(cr.types[type]?.list ?? []).map((c, i): [string, Criterion] => [`t${i}`, c])];

export function scoreOf(cr: Criteria, r: Review) {
  const got = { g: 0, t: 0 }, max = { g: 0, t: 0 };
  for (const [k, c] of linesOf(cr, r.type)) {
    const p = k[0] as 'g' | 't', m = r.marks[k];
    if (m?.v === null) continue;
    max[p] += c.max; got[p] += m ? m.v! : c.max;
  }
  if (r.zero) got.t = 0;
  const all = max.g + max.t;
  return { common: got.g, commonMax: max.g, special: got.t, specialMax: max.t, total: all ? Math.round(((got.g + got.t) / all) * 10_000) / 100 : 0 };
}

export interface Fault { k: string; name: Text2; v: number; max: number; lost: number; t: number; c: string }
/** Снятые баллы по порядку записи. При «0 за вид обращения» его критерии по отдельности не показываются. */
export function faultsOf(cr: Criteria, r: Review): Fault[] {
  const out: Fault[] = linesOf(cr, r.type).flatMap(([k, c]) => {
    const m = r.marks[k];
    return m && m.v !== null && m.v < c.max && !(r.zero && k[0] === 't') ? [{ k, name: c.name, v: m.v, max: c.max, lost: c.max - m.v, t: m.t, c: m.c }] : [];
  });
  const zero = cr.types[r.type]?.zero;
  if (r.zero && zero) { const max = scoreOf(cr, r).specialMax; out.push({ k: 'z', name: zero, v: 0, max, lost: max, ...r.zero }); }
  return out.sort((a, b) => a.t - b.t);
}

const str = (v: unknown, n: number) => (typeof v === 'string' ? v.replaceAll('\0', '').trim().slice(0, n) : '');
const sec = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) && v >= 0 && v < 86_400 ? Math.floor(v) : null);
/** Оценка из запроса; null — не сходится с критериями. */
export function parseReview(cr: Criteria, b: any): Review | null {
  const type = b?.type, t = Number.isInteger(type) ? cr.types[type] : undefined, cut = b?.cut === true;
  if (!t || typeof b.marks !== 'object' || !b.marks || Array.isArray(b.marks)) return null;
  const lines = new Map(linesOf(cr, type)), marks: Record<string, Mark> = {};
  for (const [k, m] of Object.entries<any>(b.marks)) {
    const c = lines.get(k), at = sec(m?.t);
    if (!c || at === null || !(m.v === null ? cut : levelsOf(c).includes(m.v))) return null;
    if (m.v !== c.max) marks[k] = { v: m.v, t: at, c: str(m.c, 500) };
  }
  let zero: Zero | null = null;
  if (b.zero) { const at = sec(b.zero.t); if (!t.zero || at === null) return null; zero = { t: at, c: str(b.zero.c, 500) }; }
  return { type, marks, zero, cut };
}

/** Новые баллы от администратора: {common: [..], types: [[..], ..]}. Суммы обязаны остаться 30 и 70. */
export function reweigh(cr: Criteria, b: any): Criteria | null {
  const apply = (list: Criterion[], v: unknown, sum: number): Criterion[] | null => {
    if (!Array.isArray(v) || v.length !== list.length || !v.every((x) => Number.isInteger(x) && x > 0) || v.reduce((a, x) => a + x, 0) !== sum) return null;
    // свои ступени (5/3/2/0) верны только для прежнего балла
    return list.map((c, i) => { if (v[i] === c.max) return c; const { levels: _, ...rest } = c; return { ...rest, max: v[i] }; });
  };
  const common = apply(cr.common, b?.common, COMMON);
  if (!common || !Array.isArray(b.types) || b.types.length !== cr.types.length) return null;
  const types = cr.types.map((t, i) => { const list = apply(t.list, b.types[i], SPECIAL); return list && { ...t, list }; });
  return types.every(Boolean) ? { common, types: types as CallType[] } : null;
}
