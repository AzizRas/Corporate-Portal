// План залов: координаты мест и рисунок мебели (вид сверху). Зал 1 — по схеме, которую нарисовал заказчик; номера мест совпадают с break_seats.no.
// Рисунок — готовая разметка SVG без пользовательских данных; цвета берутся из переменных Board.svelte.
type P = [number, number];
export interface Spot { x: number; y: number; up: boolean }   // up — подпись над кружком
export const SIZE: Record<number, P> = { 1: [1200, 690], 2: [1000, 370] };

// [место x, y, подпись сверху, перегородка x1, y1, x2, y2, где на ней монитор 0…1]
const DESKS: number[][] = [
  [125, 400, 0, 85, 315, 165, 315, .5], [248, 500, 0, 215, 400, 170, 490, .5], [235, 320, 1, 275, 400, 310, 315, .5], [365, 400, 1, 325, 485, 405, 485, .5], [482, 312, 1, 450, 400, 510, 400, .5],
  [478, 495, 0, 510, 400, 550, 490, .5], [590, 400, 0, 560, 315, 690, 315, .23], [660, 400, 0, 560, 315, 690, 315, .77], [775, 495, 0, 738, 400, 700, 490, .5], [760, 312, 1, 798, 400, 835, 315, .5],
  [885, 400, 1, 845, 485, 925, 485, .5], [983, 310, 1, 970, 400, 1060, 400, .27], [1052, 310, 1, 970, 400, 1060, 400, .73], [1030, 492, 0, 1060, 400, 1110, 495, .5], [1146, 385, 0],
];
export const SPOTS: Record<number, Spot[]> = {
  1: [...[0, 1, 2, 3].map((i) => ({ x: 665 + i * 98, y: 96, up: false })), ...DESKS.map((d) => ({ x: d[0], y: d[1], up: !!d[2] }))],
  2: [{ x: 938, y: 185, up: false }, ...[88, 282].flatMap((y) => Array.from({ length: 6 }, (_, i) => ({ x: 200 + i * 116, y, up: y < 185 })))],
};

const rect = (x: number, y: number, w: number, h: number, cls: string, rx = 0) => `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${rx}" class="${cls}"/>`;
const leaf = (x: number, y: number, r: number) => `<circle cx="${x}" cy="${y}" r="${r}" class="p-leaf"/><circle cx="${x + 3}" cy="${y - 3}" r="${r * .55}" class="p-leaf2"/>`;
const mon = (x: number, y: number, deg = 0) => `<rect x="-19" y="-3" width="38" height="6" rx="2" class="p-dark" transform="translate(${x} ${y}) rotate(${deg})"/>`;
const floor = (w: number, h: number) => { let s = ''; for (let y = 30; y < h; y += 30) s += `<path d="M0 ${y}H${w}" class="p-plank"/>`; return s; };
const text = (x: number, y: number, t: string, deg = 0) => `<text class="p-text" transform="translate(${x} ${y}) rotate(${deg})">${t}</text>`;
const plant = (x: number, y: number) => rect(x - 18, y - 18, 36, 36, 'p-white', 6) + leaf(x - 7, y - 5, 14) + leaf(x + 9, y + 4, 14) + leaf(x, y + 10, 11);
function hedge(pts: P[]) {
  let s = `<polyline points="${pts.map((p) => p.join()).join(' ')}" class="p-hedge"/>`;
  for (let i = 1; i < pts.length; i++) {
    const [a, b] = pts[i - 1], [c, d] = pts[i], n = Math.max(1, Math.round(Math.hypot(c - a, d - b) / 13));
    for (let j = 0; j <= n; j++) s += leaf(Math.round(a + (c - a) * j / n), Math.round(b + (d - b) * j / n), 8 + (j * 5 + i) % 3);
  }
  return s;
}
export interface Labels { wardrobe: string; cooler: string; toRoom2: string; screen: string; passage: string; door: string }

function room1(l: Labels) {
  let s = floor(1200, 690) + rect(0, 0, 1200, 12, 'p-dark') + rect(1184, 0, 16, 690, 'p-dark') + rect(0, 678, 1200, 12, 'p-white') + rect(60, 12, 400, 34, 'p-wood', 3) + text(66, 64, l.wardrobe);
  s += rect(616, 12, 392, 46, 'p-desk') + rect(616, 12, 392, 12, 'p-white');
  for (let x = 622; x < 1005; x += 13) s += leaf(x, 18, 6);
  for (let i = 0; i < 5; i++) s += rect(613 + i * 98, 12, 6, 66, 'p-white', 2);
  for (let i = 0; i < 4; i++) s += mon(665 + i * 98, 36);
  s += rect(1144, 120, 30, 34, 'p-dark', 5) + `<circle cx="1159" cy="137" r="8" class="p-water"/>` + text(1098, 142, l.cooler) + text(20, 660, l.toRoom2) + text(1040, 660, l.screen);
  let mons = '';
  for (const [x, y, , a, b, c, d, t] of DESKS) {
    if (t === undefined) { s += '<polygon points="1060,400 1105,285 1110,495" class="p-desk"/>'; mons += mon(1092, 390, 90); continue; }
    const len = Math.hypot(c - a, d - b);
    let u = -(d - b) / len, v = (c - a) / len;
    if ((x - a) * u + (y - b) * v < 0) { u = -u; v = -v; }   // стол — с той стороны перегородки, где сидит человек
    s += `<polygon points="${a},${b} ${c},${d} ${c + u * 42},${d + v * 42} ${a + u * 42},${b + v * 42}" class="p-desk"/>`;
    mons += mon(a + (c - a) * t + u * 25, b + (d - b) * t + v * 25, Math.atan2(d - b, c - a) * 180 / Math.PI);
  }
  const lines: P[][] = [
    [[215, 400], [170, 490], [205, 540]], [[275, 400], [310, 315], [287, 262]], [[450, 400], [412, 315], [438, 262]], [[510, 400], [550, 490], [525, 540]], [[738, 400], [700, 490], [730, 540]],
    [[798, 400], [835, 315], [804, 262]], [[970, 400], [925, 300], [945, 250]], [[1060, 400], [1105, 285], [1150, 285]], [[1060, 400], [1110, 495], [1080, 560], [1120, 625]],
    [[40, 400], [85, 315], [165, 315], [215, 400], [275, 400], [325, 485], [405, 485], [450, 400], [510, 400], [560, 315], [690, 315], [738, 400], [798, 400], [845, 485], [925, 485], [970, 400], [1060, 400]],
  ];
  return s + mons + lines.map(hedge).join('');
}
function room2(l: Labels) {
  let s = floor(1000, 370) + rect(0, 0, 1000, 10, 'p-dark') + rect(0, 360, 1000, 10, 'p-dark') + rect(0, 10, 78, 350, 'p-pass') + '<path d="M78 24V346" class="p-dash"/><path d="M39 40V120M26 106l13 15 13-15" class="p-arrow"/>' + text(43, 332, l.passage, -90)
    + rect(100, 354, 80, 16, 'p-wood') + text(120, 348, l.door) + rect(104, 124, 770, 122, 'p-desk', 8);
  for (let i = 0; i < 6; i++) s += mon(200 + i * 116, 158) + mon(200 + i * 116, 212);
  return s + mon(850, 185, 90) + hedge([[140, 185], [815, 185]]) + plant(950, 52) + plant(950, 318) + plant(888, 318);
}
export const drawRoom = (room: number, l: Labels) => (room === 1 ? room1(l) : room2(l));
