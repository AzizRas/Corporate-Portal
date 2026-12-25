// Логотип заполняет кнопку бренда, как в дашборде: пустые поля вокруг него обрезаются, а подложка красится в цвет его собственного фона.
type Box = { l: number; t: number; r: number; b: number };
type Rgb = [number, number, number];
type Pixels = Uint8ClampedArray;

const CLEAR = 24;   // точка прозрачнее этого — пустое место
/** Точка близка к цвету c; null — прозрачная. */
const near = (p: Pixels, i: number, c: Rgb | null) =>
  c ? p[i + 3] >= CLEAR && Math.abs(p[i] - c[0]) + Math.abs(p[i + 1] - c[1]) + Math.abs(p[i + 2] - c[2]) < 40 : p[i + 3] < CLEAR;

/** Наименьший прямоугольник внутри box, который отличается от фона; весь box — фон — null. */
function bounds(p: Pixels, width: number, box: Box, bg: Rgb | null): Box | null {
  let l = box.r, t = box.b, r = box.l, b = box.t;
  for (let y = box.t; y < box.b; y++) for (let x = box.l; x < box.r; x++) {
    if (near(p, (y * width + x) * 4, bg)) continue;
    l = Math.min(l, x); r = Math.max(r, x + 1); t = Math.min(t, y); b = Math.max(b, y + 1);
  }
  return r > l ? { l, t, r, b } : null;
}

/** Цвет, если картинка (или её остаток) — цветной прямоугольник: почти все края одного цвета, либо все углы одинаковы и больше половины краёв того же цвета. */
function edgeColor(p: Pixels, width: number, { l, t, r, b }: Box): Rgb | null {
  const xs = Array.from({ length: r - l }, (_, i) => l + i), ys = Array.from({ length: b - t }, (_, i) => t + i);
  const at = (x: number, y: number) => (y * width + x) * 4;
  const edges = [xs.map((x) => at(x, t)), xs.map((x) => at(x, b - 1)), ys.map((y) => at(l, y)), ys.map((y) => at(r - 1, y))];
  const colorAt = (i: number): Rgb | null => (p[i + 3] < CLEAR ? null : [p[i], p[i + 1], p[i + 2]]);
  const filled = (c: Rgb, share: number) => edges.every((e) => e.filter((i) => near(p, i, c)).length > e.length * share);
  // точка на краю бывает полутоном: точный цвет берём на 2 точки глубже
  const exact = (c: Rgb): Rgb => { const i = at((l + r) >> 1, Math.min(t + 2, b - 1)); return near(p, i, c) ? colorAt(i) ?? c : c; };
  const middle = colorAt(edges[0][edges[0].length >> 1]);
  if (middle && filled(middle, 0.7)) return exact(middle);
  const corner = colorAt(edges[0][0]);
  return corner && [at(r - 1, t), at(l, b - 1), at(r - 1, b - 1)].every((i) => near(p, i, corner)) && filled(corner, 0.5) ? exact(corner) : null;
}

/** Уголки за пределами скруглённого прямоугольника закрашиваются цветом фона. */
function fillCorners(p: Pixels, width: number, { l, t, r, b }: Box, color: Rgb) {
  const limit = (r - l) * (b - t) * 0.04;   // пятно крупнее — уже сам логотип
  for (const start of [[l, t], [r - 1, t], [l, b - 1], [r - 1, b - 1]]) {
    const found = new Set<number>(), queue = [start];
    while (queue.length && found.size <= limit) {
      const [x, y] = queue.pop()!, i = (y * width + x) * 4;
      if (x < l || x >= r || y < t || y >= b || found.has(i) || near(p, i, color)) continue;
      found.add(i);
      queue.push([x + 1, y], [x - 1, y], [x, y + 1], [x, y - 1]);
    }
    if (found.size <= limit) for (const i of found) p.set([...color, 255], i);
  }
}

/** Что оставить от картинки и цвет подложки (null — фон прозрачный). Уголки закрашивает прямо в p. */
export function trimLogo(p: Pixels, width: number, height: number): { box: Box; bg: Rgb | null } {
  let box: Box = { l: 0, t: 0, r: width, b: height }, bg: Rgb | null = null;
  // внутри белых полей бывает цветной прямоугольник, поэтому режем в несколько шагов
  for (let step = 0; step < 4; step++) {
    const color = edgeColor(p, width, box);
    if (color) fillCorners(p, width, box, color);
    const next = bounds(p, width, box, color);
    if (!next) break;
    // цвет, близкий к фону, — полутоновая кайма: режем её, но фон не меняем
    const fringe = bg && color && Math.abs(color[0] - bg[0]) + Math.abs(color[1] - bg[1]) + Math.abs(color[2] - bg[2]) < 150;
    if (color && !fringe) bg = color;
    box = next;
  }
  return { box, bg };
}

export type Fitted = { src: string; bg: string };
const ready = new Map<string, Promise<Fitted | null>>();   // ключ — адрес с версией логотипа: при перерисовке картинка не мигает

/** Обрезанный логотип и цвет подложки; null — картинка не открылась, её показываем как есть. */
export function fitLogo(url: string): Promise<Fitted | null> {
  let out = ready.get(url);
  if (!out) { out = make(url).catch(() => { ready.delete(url); return null; }); ready.set(url, out); }
  return out;
}
async function make(url: string): Promise<Fitted> {
  const image = Object.assign(new Image(), { src: url });
  await image.decode();
  const canvas = (width: number, height: number) => Object.assign(document.createElement('canvas'), { width, height });
  const source = canvas(image.naturalWidth, image.naturalHeight), ctx = source.getContext('2d', { willReadFrequently: true })!;
  ctx.drawImage(image, 0, 0);
  const pixels = ctx.getImageData(0, 0, source.width, source.height), { box, bg } = trimLogo(pixels.data, source.width, source.height);
  ctx.putImageData(pixels, 0, 0);
  const cut = canvas(box.r - box.l, box.b - box.t);
  cut.getContext('2d')!.drawImage(source, box.l, box.t, cut.width, cut.height, 0, 0, cut.width, cut.height);
  return { src: cut.toDataURL(), bg: bg ? `rgb(${bg.join()})` : '#fff' };
}
