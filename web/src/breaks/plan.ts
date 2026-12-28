// План залов: координаты мест и рисунок мебели (вид сверху). Зал 1 — по схеме, которую нарисовал заказчик; номера мест совпадают с break_seats.no.
// Рисунок — готовая разметка SVG без пользовательских данных; цвета берутся из переменных Board.svelte.
type P = [number, number];
export interface Spot { x: number; y: number; up: boolean }   // up — подпись над кружком
export const SIZE: Record<number, P> = { 1: [1260, 560], 2: [1200, 370] };
const DY = -52;   // зигзаг придвинут к верхнему ряду: пустой пол между ними не нужен
const X2 = (i: number) => 232 + i * 138;

// [место x, y, подпись сверху, перегородка x1, y1, x2, y2, где на ней монитор 0…1]
const DESKS: number[][] = [
  [125, 400, 0, 85, 315, 165, 315, .5], [248, 500, 0, 215, 400, 170, 490, .5], [235, 320, 1, 275, 400, 310, 315, .5], [365, 400, 1, 325, 485, 405, 485, .5], [482, 312, 1, 450, 400, 510, 400, .5],
  [478, 495, 0, 510, 400, 550, 490, .5], [590, 400, 0, 560, 315, 690, 315, .23], [660, 400, 0, 560, 315, 690, 315, .77], [775, 495, 0, 738, 400, 700, 490, .5], [760, 312, 1, 798, 400, 835, 315, .5],
  [867, 400, 1, 845, 485, 973, 485, .172], [1058, 312, 1, 1018, 400, 1078, 400, .5], [951, 400, 1, 845, 485, 973, 485, .828], [1048, 492, 0, 1078, 400, 1128, 495, .5], [1192, 392, 0],
];
export const SPOTS: Record<number, Spot[]> = {
  1: [...[0, 1, 2, 3].map((i) => ({ x: 665 + i * 98, y: 100, up: false })), ...DESKS.map((d) => ({ x: d[0], y: d[1] + DY, up: !!d[2] }))],
  2: [{ x: 1092, y: 185, up: false }, ...[93, 286].flatMap((y) => Array.from({ length: 6 }, (_, i) => ({ x: X2(i), y, up: y < 185 })))],
};

const rect = (x: number, y: number, w: number, h: number, cls: string, rx = 0) => `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${rx}" class="${cls}"/>`;
const leaf = (x: number, y: number, deg: number, r: number, tone: number) => `<ellipse cx="${r * .8}" rx="${r}" ry="${r * .46}" class="p-leaf${tone}" transform="translate(${x.toFixed(1)} ${y.toFixed(1)}) rotate(${deg.toFixed(0)})"/>`;
const mon = (x: number, y: number, deg = 0) => `<g transform="translate(${x} ${y}) rotate(${deg})">${rect(-19, -3.5, 38, 7, 'p-dark', 2.5)}${rect(-15, -1, 30, 2, 'p-glow', 1)}</g>`;
const floor = (w: number, h: number) => { let s = ''; for (let x = 60; x < w; x += 60) s += `M${x} 0V${h}`; for (let y = 60; y < h; y += 60) s += `M0 ${y}H${w}`; return `<path d="${s}" class="p-tile"/>`; };
const text = (x: number, y: number, t: string, deg = 0, cls = '') => `<text class="p-text ${cls}" transform="translate(${x} ${y}) rotate(${deg})">${t}</text>`;
function plant(x: number, y: number) {
  let s = `<circle cx="${x}" cy="${y + 5}" r="21" class="p-shade"/><circle cx="${x}" cy="${y}" r="19" class="p-white"/>`;
  for (let i = 0; i < 9; i++) s += leaf(x, y, i * 40, 14, i % 2 + 1);
  for (let i = 0; i < 6; i++) s += leaf(x, y, i * 60 + 20, 8, 3);
  return s;
}
const line = (pts: P[], cls: string) => `<polyline points="${pts.map((p) => p.join()).join(' ')}" class="p-line ${cls}"/>`;
/** Кашпо с зеленью вдоль ломаной. */
function hedge(pts: P[]) {
  let s = line(pts, 'p-edge') + line(pts, 'p-pot') + line(pts, 'p-soil');
  for (let i = 1; i < pts.length; i++) {
    const [a, b] = pts[i - 1], [c, d] = pts[i], n = Math.max(1, Math.round(Math.hypot(c - a, d - b) / 8)), deg = Math.atan2(d - b, c - a) * 180 / Math.PI;
    for (let j = 0; j <= n; j++) {
      const x = a + (c - a) * j / n, y = b + (d - b) * j / n, k = (j * 7 + i * 3) % 5;
      s += leaf(x, y, deg - 48 - k * 7, 6.5 + k % 3, k % 2 ? 2 : 3) + leaf(x, y, deg + 44 + k * 8, 6 + k % 3, k % 3 ? 2 : 3);
    }
  }
  return s;
}
export interface Labels { wardrobe: string; cooler: string; toRoom2: string; screen: string; passage: string; door: string }

function room1(l: Labels) {
  let s = floor(1260, 560) + rect(0, 0, 1260, 10, 'p-dark') + rect(1250, 0, 10, 560, 'p-dark') + rect(60, 14, 400, 38, 'p-shade', 4) + rect(60, 10, 400, 36, 'p-desk', 3);
  for (let x = 117; x < 450; x += 57) s += `<path d="M${x} 10v36" class="p-seam"/>`;
  s += text(60, 70, l.wardrobe) + rect(616, 14, 392, 50, 'p-shade') + rect(616, 10, 392, 48, 'p-desk') + hedge([[624, 20], [1000, 20]]);
  for (let i = 0; i < 5; i++) s += rect(613 + i * 98, 10, 6, 66, 'p-white', 3);
  for (let i = 0; i < 4; i++) s += mon(665 + i * 98, 44);
  s += rect(1190, 96, 32, 36, 'p-white', 7) + '<circle cx="1206" cy="114" r="9" class="p-water"/>' + text(1206, 150, l.cooler, 0, 'p-mid') + text(20, 542, l.toRoom2) + text(1236, 542, l.screen, 0, 'p-end');
  let shades = '', desks = '', mons = '';
  for (const [x, y, , a, b, c, d, t] of DESKS) {
    let pts = '1078,400 1123,285 1170,285 1107,455';
    if (t === undefined) mons += mon(1121, 352, 111);
    else {
      const len = Math.hypot(c - a, d - b);
      let u = -(d - b) / len, v = (c - a) / len;
      if ((x - a) * u + (y - b) * v < 0) { u = -u; v = -v; }   // стол — с той стороны перегородки, где сидит человек
      pts = `${a},${b} ${c},${d} ${c + u * 44},${d + v * 44} ${a + u * 44},${b + v * 44}`;
      mons += mon(a + (c - a) * t + u * 25, b + (d - b) * t + v * 25, Math.atan2(d - b, c - a) * 180 / Math.PI);
    }
    shades += `<polygon points="${pts}" class="p-shade" transform="translate(0 5)"/>`; desks += `<polygon points="${pts}" class="p-desk"/>`;
  }
  const lines: P[][] = [
    [[215, 400], [170, 490], [205, 540]], [[275, 400], [310, 315], [287, 262]], [[450, 400], [412, 315], [438, 262]], [[510, 400], [550, 490], [525, 540]], [[738, 400], [700, 490], [730, 540]],
    [[798, 400], [835, 315], [804, 262]], [[1018, 400], [973, 315], [998, 262]], [[1078, 400], [1123, 285], [1170, 285]], [[1078, 400], [1128, 495], [1098, 545]],
    [[40, 400], [85, 315], [165, 315], [215, 400], [275, 400], [325, 485], [405, 485], [450, 400], [510, 400], [560, 315], [690, 315], [738, 400], [798, 400], [845, 485], [973, 485], [1018, 400], [1078, 400]],
  ];
  const low = lines.map((h) => line(h.map(([x, y]) => [x, y + 5]), 'p-under')).join('');
  return `${s}<g transform="translate(0 ${DY})">${shades}${low}${desks}${mons}${lines.map(hedge).join('')}</g>`;
}
function room2(l: Labels) {
  let s = floor(1200, 370) + rect(0, 0, 86, 370, 'p-pass') + '<path d="M86 22V348" class="p-dash"/>' + rect(0, 0, 1200, 10, 'p-dark') + rect(0, 360, 1200, 10, 'p-dark') + '<path d="M43 36V96M32 85l11 11 11-11" class="p-arrow"/>' + text(48, 336, l.passage, -90)
    + rect(104, 358, 84, 12, 'p-door', 2) + text(146, 350, l.door, 0, 'p-mid') + rect(130, 130, 892, 122, 'p-shade', 12) + rect(130, 124, 892, 122, 'p-desk', 12);
  for (let i = 0; i < 6; i++) s += mon(X2(i), 149) + mon(X2(i), 221);
  return s + mon(1000, 185, 90) + hedge([[160, 185], [968, 185]]) + plant(1150, 50) + plant(1150, 318) + plant(1096, 318);
}
export const drawRoom = (room: number, l: Labels) => (room === 1 ? room1(l) : room2(l));
