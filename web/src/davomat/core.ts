// Чистые расчёты «Посещаемости»: период, состояние дня, итоги.
export interface Day { day: string; kind: string; first: string | null; last: string | null; late: number; early?: number; early_ok?: string | null; start: string; end: string; self: string | null; entry: { status: string; note: string; by: string | null; at: string } | null }
export interface Row { id: number; name: string; position: string | null; avatar_v?: number; room: number | null; days: Day[] }
export type View = 'day' | 'week' | 'month';
export type State = 'no' | 'in' | 'off' | 'sick' | 'vacation' | 'absent';
export type Pick = State | 'late';
export const add = (d: string, n: number) => new Date(Date.parse(`${d}T00:00:00Z`) + n * 864e5).toISOString().slice(0, 10);
export const dow = (d: string) => new Date(`${d}T00:00:00Z`).getUTCDay() || 7;
export function rangeOf(view: View, date: string): [string, string] {
  if (view === 'day') return [date, date];
  if (view === 'week') { const m = add(date, 1 - dow(date)); return [m, add(m, 6)]; }
  const y = Number(date.slice(0, 4)), m = Number(date.slice(5, 7));
  return [`${date.slice(0, 7)}-01`, new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10)];
}
/** Соседний период; дальше сегодняшнего дня не уходим. */
export function step(view: View, date: string, n: number, today: string): string {
  const d = view === 'month' ? new Date(Date.UTC(Number(date.slice(0, 4)), Number(date.slice(5, 7)) - 1 + n, 1)).toISOString().slice(0, 10) : add(date, view === 'week' ? n * 7 : n);
  return d > today || (view === 'month' && d.slice(0, 7) === today.slice(0, 7)) ? today : d;
}
/** Состояние дня; null — день ещё не наступил или человек тогда не работал. Рабочий день без записи и отметки — «не внесено», а не прогул. */
export function stateOf(d: Day | undefined): State | null {
  if (!d) return null;
  if (d.entry) return d.entry.status as State;
  if (d.first) return 'in';
  if (d.kind === 'off' || d.kind === 'vacation' || d.kind === 'sick') return d.kind;
  return d.kind === 'none' ? null : 'no';
}
export const hits = (d: Day | undefined, p: Pick) => (p === 'late' ? !!d?.late : stateOf(d) === p);
export function totals(rows: Row[]) {
  const n: Record<Pick, number> = { no: 0, in: 0, late: 0, off: 0, sick: 0, vacation: 0, absent: 0 };
  let min = 0;
  for (const r of rows) for (const d of r.days) { const s = stateOf(d); if (s) n[s]++; if (d.late) { n.late++; min += d.late; } }
  return { ...n, min };
}
