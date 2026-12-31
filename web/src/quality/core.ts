// Чистая часть «Качества звонков» для экрана. Подсчёт повторяет server/src/call-score.ts (итог при завершении считает сервер), совпадение проверяет тест.
export interface Text2 { ru: string; uz: string }
export interface Criterion { name: Text2; max: number; say: Text2; levels?: number[] }
export interface CallType { name: Text2; list: Criterion[]; zero?: Text2; danger?: boolean }
export interface Criteria { common: Criterion[]; types: CallType[] }
export interface Mark { v: number | null; t: number; c: string }
export interface Review { type: number | null; marks: Record<string, Mark>; zero: { t: number; c: string } | null; cut: boolean }
export interface Fault { k: string; name: Text2; v: number; max: number; lost: number; t: number; c: string }
export type Word = [string, number, number];

export const PASS = 80;
export const levelsOf = (c: Criterion): number[] => c.levels ?? [c.max, c.max / 2, 0];
export const linesOf = (cr: Criteria, type: number | null): [string, Criterion][] =>
  [...cr.common.map((c, i): [string, Criterion] => [`g${i}`, c]), ...(cr.types[type ?? -1]?.list ?? []).map((c, i): [string, Criterion] => [`t${i}`, c])];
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
export function faultsOf(cr: Criteria, r: Review): Fault[] {
  const out: Fault[] = linesOf(cr, r.type).flatMap(([k, c]) => {
    const m = r.marks[k];
    return m && m.v !== null && m.v < c.max && !(r.zero && k[0] === 't') ? [{ k, name: c.name, v: m.v, max: c.max, lost: c.max - m.v, t: m.t, c: m.c }] : [];
  });
  const zero = cr.types[r.type ?? -1]?.zero;
  if (r.zero && zero) { const max = scoreOf(cr, r).specialMax; out.push({ k: 'z', name: zero, v: 0, max, lost: max, ...r.zero }); }
  return out.sort((a, b) => a.t - b.t);
}

export const mmss = (t: number) => `${String(Math.floor(t / 60)).padStart(2, '0')}:${String(Math.floor(t % 60)).padStart(2, '0')}`;
export const num = (n: number) => String(Math.round(n * 100) / 100).replace('.', ',');

/** Распознаватель пишет по-узбекски буквами ş, ç, ö, ğ; на экране нужна принятая запись: sh, ch, o‘, g‘. */
const LAT: Record<string, string> = { ş: 'sh', Ş: 'Sh', ç: 'ch', Ç: 'Ch', ö: 'o‘', Ö: 'O‘', ğ: 'g‘', Ğ: 'G‘', ñ: 'ng', Ñ: 'Ng' };
export const latin = (s: string) => s.replace(/[şŞçÇöÖğĞñÑ]/g, (c) => LAT[c]);

/** Реплики для показа: запись одноканальная, говорящего в ней не узнать, поэтому текст делится по концу фразы и по паузам. */
export interface Phrase { start: number; from: number; to: number }
export function phrasesOf(words: Word[]): Phrase[] {
  const out: Phrase[] = [];
  for (let i = 0, from = 0; i < words.length; i++) {
    const next = words[i + 1], long = i - from >= 24;
    if (!next || next[1] - words[i][2] > 0.9 || (/[.?!…]$/.test(words[i][0]) && i - from >= 2) || (long && /[,;:]$/.test(words[i][0])) || i - from >= 40) { out.push({ start: words[from][1], from, to: i + 1 }); from = i + 1; }
  }
  return out;
}
/** Слово, до которого дошла запись: последнее начавшееся; -1 — речь ещё не началась. */
export function wordAt(words: Word[], pos: number): number {
  let a = 0, b = words.length;
  while (a < b) { const m = (a + b) >> 1; if (words[m][1] <= pos + 0.02) a = m + 1; else b = m; }
  return a - 1;
}
