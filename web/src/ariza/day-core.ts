// «Итоги дня»: суммы по ячейкам сервера (регион × филиал × бренд × статус × возраст).
export interface Sums { carried: number; incoming: number; closed: number; written: number; open: number; overdue: number; p0: number }
export interface Cell extends Sums { region_id: number; filial: string; brand_id: number; status: string; age: number }
/** Было + поступило − закрыто − списание = открыто. */
export const FLOW = ['carried', 'incoming', 'closed', 'written'] as const;
const KEYS = [...FLOW, 'open', 'overdue', 'p0'] as const;
export function sumCells(cells: Sums[]): Sums {
  const s: Sums = { carried: 0, incoming: 0, closed: 0, written: 0, open: 0, overdue: 0, p0: 0 };
  for (const c of cells) for (const k of KEYS) s[k] += c[k];
  return s;
}
export function group<K extends 'brand_id' | 'filial' | 'status'>(cells: Cell[], key: K): [Cell[K], Sums][] {
  const m = new Map<Cell[K], Cell[]>();
  for (const c of cells) m.set(c[key], [...(m.get(c[key]) ?? []), c]);
  return [...m].map(([k, list]) => [k, sumCells(list)] as [Cell[K], Sums]).sort((a, b) => b[1].open - a[1].open);
}
