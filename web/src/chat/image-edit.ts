// Правка фото перед отправкой: поворот, отражение, кадр и рисунок. Чистая геометрия и отрисовка, без интерфейса (он в ImageEditor.svelte).
// Штрихи хранятся в пикселях исходного фото, кадр — в пикселях уже повёрнутого: поворот рисунок не сбивает.
export type Pt = { x: number; y: number };
export type Rect = { x: number; y: number; w: number; h: number };
export type Tool = 'pen' | 'marker' | 'arrow' | 'eraser';
export type Stroke = { tool: Tool; color: string; size: number; pts: Pt[] };
export type Edit = { rot: number; flip: boolean; crop: Rect; ratio: number | null; strokes: Stroke[] };
export type Handle = 'nw' | 'ne' | 'sw' | 'se' | 'n' | 's' | 'w' | 'e' | 'move';
type M = [number, number, number, number, number, number];

export const freshEdit = (W: number, H: number): Edit => ({ rot: 0, flip: false, crop: { x: 0, y: 0, w: W, h: H }, ratio: null, strokes: [] });
export const isFresh = (e: Edit, W: number, H: number) => !e.rot && !e.flip && !e.strokes.length && e.crop.x < 1 && e.crop.y < 1 && e.crop.w > W - 1 && e.crop.h > H - 1;
/** Размер фото после поворота */
export const turned = (e: Pick<Edit, 'rot'>, W: number, H: number) => (e.rot % 2 ? { w: H, h: W } : { w: W, h: H });

/** Матрица «исходное фото → повёрнутое»: сначала поворот по часовой, затем отражение по горизонтали */
export function matrix(e: Pick<Edit, 'rot' | 'flip'>, W: number, H: number): M {
  const m: M = e.rot === 1 ? [0, 1, -1, 0, H, 0] : e.rot === 2 ? [-1, 0, 0, -1, W, H] : e.rot === 3 ? [0, -1, 1, 0, 0, W] : [1, 0, 0, 1, 0, 0];
  if (!e.flip) return m;
  return [-m[0], m[1], -m[2], m[3], turned(e, W, H).w - m[4], m[5]];
}
/** Точка повёрнутого фото → точка исходного */
export function toSource(e: Pick<Edit, 'rot' | 'flip'>, W: number, H: number, p: Pt): Pt {
  const [a, b, c, d, tx, ty] = matrix(e, W, H), det = a * d - b * c, x = p.x - tx, y = p.y - ty;
  return { x: (d * x - c * y) / det, y: (a * y - b * x) / det };
}

export function flipped(e: Edit, W: number, H: number): Edit {
  return { ...e, flip: !e.flip, crop: { ...e.crop, x: turned(e, W, H).w - e.crop.x - e.crop.w } };
}
export function rotated(e: Edit, W: number, H: number): Edit {
  const c = e.crop, h = turned(e, W, H).h;
  return { ...e, rot: (e.rot + (e.flip ? 3 : 1)) % 4, crop: { x: h - c.y - c.h, y: c.x, w: c.h, h: c.w }, ratio: e.ratio ? 1 / e.ratio : null };
}
/** Самый большой кадр с заданными пропорциями, по центру */
export function ratioCrop(w: number, h: number, r: number): Rect {
  const cw = Math.min(w, h * r), ch = cw / r;
  return { x: (w - cw) / 2, y: (h - ch) / 2, w: cw, h: ch };
}

/** Кадр после перетаскивания ручки на (dx, dy); кадр не выходит за фото (w × h) и не меньше min */
export function dragCrop(c: Rect, handle: Handle, dx: number, dy: number, w: number, h: number, ratio: number | null, min: number): Rect {
  const clamp = (v: number, a: number, b: number) => Math.min(Math.max(v, a), b);
  if (handle === 'move') return { ...c, x: clamp(c.x + dx, 0, w - c.w), y: clamp(c.y + dy, 0, h - c.h) };
  const left = handle.includes('w'), right = handle.includes('e'), top = handle.includes('n'), bottom = handle.includes('s');
  const maxW = left ? c.x + c.w : w - c.x, maxH = top ? c.y + c.h : h - c.y;
  const minW = Math.min(min, maxW), minH = Math.min(min, maxH);
  let nw = left ? clamp(c.w - dx, minW, maxW) : right ? clamp(c.w + dx, minW, maxW) : c.w;
  let nh = top ? clamp(c.h - dy, minH, maxH) : bottom ? clamp(c.h + dy, minH, maxH) : c.h;
  if (ratio) { nw = Math.min(Math.max(nw, nh * ratio), maxW, maxH * ratio); nh = nw / ratio; }
  return { x: left ? c.x + c.w - nw : c.x, y: top ? c.y + c.h - nh : c.y, w: nw, h: nh };
}

function drawStroke(ctx: CanvasRenderingContext2D, s: Stroke) {
  const p = s.pts, a = p[0], z = p[p.length - 1];
  if (!a) return;
  ctx.save();
  ctx.lineCap = 'round'; ctx.lineJoin = 'round'; ctx.lineWidth = s.size; ctx.strokeStyle = s.color;
  if (s.tool === 'eraser') { ctx.globalCompositeOperation = 'destination-out'; ctx.strokeStyle = '#000'; ctx.lineWidth = s.size * 2.5; }
  if (s.tool === 'marker') { ctx.globalAlpha = 0.45; ctx.lineWidth = s.size * 2.5; }
  ctx.beginPath(); ctx.moveTo(a.x, a.y);
  if (s.tool === 'arrow') {
    const len = Math.hypot(z.x - a.x, z.y - a.y), ang = Math.atan2(z.y - a.y, z.x - a.x), head = Math.min(len, s.size * 4.5);
    ctx.lineTo(z.x, z.y);
    for (const d of [-0.55, 0.55]) { ctx.moveTo(z.x, z.y); ctx.lineTo(z.x - head * Math.cos(ang + d), z.y - head * Math.sin(ang + d)); }
  } else if (p.length < 3) ctx.lineTo(z.x + 0.01, z.y);
  else {
    // сглаживаем: кривая идёт через середины отрезков
    for (let i = 1; i < p.length - 1; i++) ctx.quadraticCurveTo(p[i].x, p[i].y, (p[i].x + p[i + 1].x) / 2, (p[i].y + p[i + 1].y) / 2);
    ctx.lineTo(z.x, z.y);
  }
  ctx.stroke(); ctx.restore();
}

/** Рисует область area повёрнутого фото на весь холст. Рисунок — отдельным слоем, чтобы ластик стирал его, а не фото. */
export function render(cv: HTMLCanvasElement, layer: HTMLCanvasElement, img: HTMLImageElement, e: Edit, area: Rect) {
  const W = img.naturalWidth, H = img.naturalHeight, kx = cv.width / area.w, ky = cv.height / area.h;
  const [a, b, c, d, tx, ty] = matrix(e, W, H);
  const place = (ctx: CanvasRenderingContext2D) => ctx.setTransform(a * kx, b * ky, c * kx, d * ky, (tx - area.x) * kx, (ty - area.y) * ky);
  const ctx = cv.getContext('2d')!;
  ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.clearRect(0, 0, cv.width, cv.height);
  place(ctx); ctx.imageSmoothingQuality = 'high'; ctx.drawImage(img, 0, 0, W, H);
  if (!e.strokes.length) return;
  if (layer.width !== cv.width || layer.height !== cv.height) { layer.width = cv.width; layer.height = cv.height; }
  const l = layer.getContext('2d')!;
  l.setTransform(1, 0, 0, 1, 0, 0); l.clearRect(0, 0, layer.width, layer.height);
  place(l); for (const s of e.strokes) drawStroke(l, s);
  ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.drawImage(layer, 0, 0);
}

const MAX_SIDE = 4096, MAX_BYTES = 10 * 1024 * 1024;
/** Готовое фото файлом: PNG остаётся PNG (если влезает в лимит чата), остальное — JPEG */
export async function exportEdit(img: HTMLImageElement, e: Edit, name: string, type: string): Promise<File> {
  const k = Math.min(1, MAX_SIDE / Math.max(e.crop.w, e.crop.h));
  const cv = document.createElement('canvas');
  cv.width = Math.max(1, Math.round(e.crop.w * k)); cv.height = Math.max(1, Math.round(e.crop.h * k));
  render(cv, document.createElement('canvas'), img, e, e.crop);
  const blob = (t: string, q?: number) => new Promise<Blob | null>((ok) => cv.toBlob(ok, t, q));
  let out = type === 'image/png' ? await blob('image/png') : null;
  if (!out || out.size > MAX_BYTES) {
    // у JPEG нет прозрачности — подкладываем белый, иначе фон станет чёрным
    const ctx = cv.getContext('2d')!;
    ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.globalCompositeOperation = 'destination-over'; ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, cv.width, cv.height);
    out = await blob('image/jpeg', 0.92);
  }
  if (!out) throw new Error('export');
  const ext = out.type === 'image/png' ? 'png' : 'jpg';
  return new File([out], `${name.replace(/\.[^.]+$/, '') || 'photo'}.${ext}`, { type: out.type });
}
