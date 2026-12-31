// Сетка альбома по пропорциям снимков, как в Telegram: ряды одинаковой ширины, в ряду у фото одна высота, порядок сохраняется.
type Pic = { w?: number | null; h?: number | null };
export type AlbumRow = { from: number; ratios: number[]; ratio: number };

// совсем узкие и совсем широкие слегка подрезаем, иначе ряд станет полоской; размер неизвестен — считаем квадратом
const ratioOf = (p: Pic) => (p.w && p.h ? Math.min(2.4, Math.max(0.6, p.w / p.h)) : 1);
const LOW = 0.24, HIGH = 0.8, TOTAL = 1.3;   // высота ряда и всего альбома в долях ширины

/** Перебираем все разбиения на ряды по 1–4 фото (их не больше 10) и берём самое ровное */
export function albumRows(pics: Pic[]): AlbumRow[] {
  const r = pics.map(ratioOf), n = r.length;
  // два похожих широких снимка (экраны, панорамы) — друг под другом во всю ширину: рядом они были бы нечитаемо мелкими
  if (n === 2 && Math.min(...r) > 1.2 && (r[0] + r[1]) / 2 > 1.4 && Math.abs(r[0] - r[1]) < 0.2) return r.map((x, from) => ({ from, ratios: [x], ratio: x }));
  let best: number[] = [], bestCost = Infinity;
  const walk = (at: number, cuts: number[], hs: number[]) => {
    if (at === n) {
      const total = hs.reduce((a, b) => a + b, 0), avg = total / hs.length;
      let cost = hs.reduce((c, h) => c + Math.abs(h - avg) + (h < LOW ? (LOW - h) * 8 : 0) + (h > HIGH ? (h - HIGH) * 4 : 0), 0) + Math.max(0, total - TOTAL) * 5 + Math.abs(total - 1) * 0.5;
      if (n > 1 && hs.length === n) cost += 0.4;   // столбик из одиночных фото — только для широких панорам
      if (cost < bestCost - 1e-9) { bestCost = cost; best = cuts; }
      return;
    }
    for (let k = 1; k <= Math.min(4, n - at); k++) walk(at + k, [...cuts, k], [...hs, 1 / r.slice(at, at + k).reduce((a, b) => a + b, 0)]);
  };
  walk(0, [], []);
  let at = 0;
  return best.map((k) => { const ratios = r.slice(at, at + k), row = { from: at, ratios, ratio: Math.max(1 / 1.1, ratios.reduce((a, b) => a + b, 0)) }; at += k; return row; });
}
