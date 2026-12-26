// Куда прокрутить широкую таблицу стрелкой ‹ ›: к следующим невидимым столбцам, не разрезая столбец у закреплённого края.
// cols — столбцы без закреплённого [начало, конец] в координатах таблицы; view — ширина окна; pinned — ширина закреплённого столбца.
export type Look = { left: number; view: number; pinned: number; max: number };

export function stepTarget(cols: [number, number][], { left, view, pinned, max }: Look, dir: 1 | -1): number {
  const clamp = (x: number) => Math.round(Math.min(max, Math.max(0, x))), room = Math.max(view - pinned, 1);
  if (dir > 0) {
    const next = cols.find(([, end]) => end > left + view + 1);
    // столбец шире окна уже стоит у края — листаем внутри него
    return clamp(next && next[0] - pinned > left + 1 ? next[0] - pinned : left + room * .8);
  }
  const from = left + pinned - room, prev = cols.find(([start]) => start >= from - 1);
  return clamp(prev && prev[0] - pinned < left - 1 ? prev[0] - pinned : left - room * .8);
}

/** Скорость самопрокрутки, px/с: сначала медленно, за полторы секунды — до полной. */
export const autoSpeed = (ms: number) => 160 + 840 * Math.min(1, Math.max(0, ms) / 1500) ** 2;
