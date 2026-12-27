// Правка фото перед отправкой: поворот, отражение, кадр и рисунок. Чистая геометрия и отрисовка, без интерфейса (он в ImageEditor.svelte).
// Штрихи хранятся в пикселях исходного фото, кадр — в пикселях уже повёрнутого: поворот рисунок не сбивает.
export type Pt = { x: number; y: number };
export type Rect = { x: number; y: number; w: number; h: number };
export type Tool = 'pen' | 'marker' | 'arrow' | 'blur' | 'eraser';
export type Stroke = { tool: Tool; color: string; size: number; pts: Pt[] };
export type Shape = 'ellipse' | 'rect' | 'star' | 'bubble' | 'arrow';
/** Текст, эмодзи, стикер или фигура. x, y — центр, w, h, size — в пикселях исходного фото; rot и flip — как было повёрнуто фото при добавлении:
 *  от этого положения отсчитывается angle, поэтому надпись стоит прямо и на повёрнутом фото. size — кегль текста или толщина линии фигуры. */
export type Obj = { id: number; kind: 'text' | 'emoji' | 'sticker' | Shape; x: number; y: number; w: number; h: number; size: number; color: string; angle: number; rot: number; flip: boolean; text?: string; /** 0 — без фона, 1 — на цвете, 2 — на тёмной подложке */ look?: number; src?: string; /** фигура с заливкой */ fill?: boolean };
export type Edit = { rot: number; flip: boolean; crop: Rect; ratio: number | null; strokes: Stroke[]; objs: Obj[] };
export type Handle = 'nw' | 'ne' | 'sw' | 'se' | 'n' | 's' | 'w' | 'e' | 'move';
type M = [number, number, number, number, number, number];

export const freshEdit = (W: number, H: number): Edit => ({ rot: 0, flip: false, crop: { x: 0, y: 0, w: W, h: H }, ratio: null, strokes: [], objs: [] });
export const isFresh = (e: Edit, W: number, H: number) => !e.rot && !e.flip && !e.strokes.length && !e.objs.length && e.crop.x < 1 && e.crop.y < 1 && e.crop.w > W - 1 && e.crop.h > H - 1;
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

/** Поворот объекта на экране: [a, b, c, d] для CSS matrix(); обратная матрица — транспонированная */
export function objMatrix(e: Pick<Edit, 'rot' | 'flip'>, o: Obj): [number, number, number, number] {
  const [a, b, c, d] = srcMatrix(o), v = matrix(e, 0, 0);
  const n = (x: number) => x + 0;
  return [n(v[0] * a + v[2] * b), n(v[1] * a + v[3] * b), n(v[0] * c + v[2] * d), n(v[1] * c + v[3] * d)];
}
/** То же в осях исходного фото */
function srcMatrix(o: Obj): [number, number, number, number] {
  const m = matrix(o, 0, 0), cos = Math.cos(o.angle), sin = Math.sin(o.angle);
  return [m[0] * cos + m[1] * sin, m[2] * cos + m[3] * sin, -m[0] * sin + m[1] * cos, -m[2] * sin + m[3] * cos];
}
/** Точка исходного фото → повёрнутого */
export function toView(e: Pick<Edit, 'rot' | 'flip'>, W: number, H: number, p: Pt): Pt {
  const [a, b, c, d, tx, ty] = matrix(e, W, H);
  return { x: a * p.x + c * p.y + tx, y: b * p.x + d * p.y + ty };
}
/** Точка исходного фото в осях объекта, от его центра */
export function toLocal(o: Obj, p: Pt): Pt {
  const [a, b, c, d] = srcMatrix(o), x = p.x - o.x, y = p.y - o.y;
  return { x: a * x + b * y, y: c * x + d * y };
}

const FONT = "Manrope, system-ui, sans-serif", EMOJI = '"Apple Color Emoji", "Segoe UI Emoji", "Noto Color Emoji", sans-serif';
export const LINE = 1.25;
let ruler: CanvasRenderingContext2D | null = null;
/** Надпись занимает место по тексту — пересчитываем после каждой правки текста и кегля */
export function fitText(o: Obj): Obj {
  if (o.kind !== 'text') return o;
  ruler ??= document.createElement('canvas').getContext('2d')!;
  ruler.font = `600 100px ${FONT}`;
  const lines = (o.text ?? '').split('\n'), w = Math.max(60, ...lines.map((t) => ruler!.measureText(t).width)) / 100;
  return { ...o, w: (w + 0.7) * o.size, h: (lines.length * LINE + 0.3) * o.size };
}
const pics = new Map<string, HTMLImageElement>();
/** Стикер надо загрузить до добавления: рисуем сразу, без ожидания */
export async function loadSticker(src: string) {
  if (pics.has(src)) return;
  const im = new Image(); im.src = src; await im.decode(); pics.set(src, im);
}
const luma = (hex: string) => { const n = parseInt(hex.slice(1), 16); return 0.299 * (n >> 16) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255); };

function drawObj(ctx: CanvasRenderingContext2D, o: Obj) {
  const [a, b, c, d] = srcMatrix(o), { w, h } = o;
  ctx.save();
  ctx.transform(a, b, c, d, o.x, o.y);
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.lineJoin = 'round'; ctx.lineCap = 'round';
  ctx.fillStyle = ctx.strokeStyle = o.color; ctx.lineWidth = o.size;
  if (o.kind === 'text') {
    if (o.look) {
      ctx.fillStyle = o.look === 1 ? o.color : 'rgba(0,0,0,.55)';
      ctx.beginPath(); ctx.roundRect(-w / 2, -h / 2, w, h, o.size * 0.3); ctx.fill();
      ctx.fillStyle = o.look === 1 ? (luma(o.color) > 150 ? '#000000' : '#ffffff') : o.color;
    }
    ctx.font = `600 ${o.size}px ${FONT}`;
    const lines = (o.text ?? '').split('\n');
    lines.forEach((t, i) => ctx.fillText(t, 0, (i - (lines.length - 1) / 2) * LINE * o.size));
  } else if (o.kind === 'emoji') { ctx.fillStyle = '#000'; ctx.font = `${h * 0.8}px ${EMOJI}`; ctx.fillText(o.text ?? '', 0, h * 0.05); }
  else if (o.kind === 'sticker') { const im = pics.get(o.src ?? ''); if (im) ctx.drawImage(im, -w / 2, -h / 2, w, h); }
  else {
    ctx.beginPath();
    if (o.kind === 'rect') ctx.rect(-w / 2, -h / 2, w, h);
    else if (o.kind === 'ellipse') ctx.ellipse(0, 0, w / 2, h / 2, 0, 0, Math.PI * 2);
    else if (o.kind === 'arrow') {
      // стрелка лежит вдоль ширины рамки; с заливкой — сплошной наконечник
      const q = Math.min(w, h * 0.9), x = w / 2;
      ctx.moveTo(-x, 0); ctx.lineTo(o.fill ? x - q / 2 : x, 0); ctx.stroke(); ctx.beginPath();
      ctx.moveTo(x - q, -h / 2); ctx.lineTo(x, 0); ctx.lineTo(x - q, h / 2);
      if (o.fill) ctx.closePath();
    } else if (o.kind === 'star') {
      for (let i = 0; i < 10; i++) { const t = -Math.PI / 2 + (i * Math.PI) / 5, q = i % 2 ? 0.4 : 1; ctx.lineTo((Math.cos(t) * q * w) / 2, (Math.sin(t) * q * h) / 2); }
      ctx.closePath();
    } else {
      // «облачко»: скруглённый прямоугольник с хвостиком снизу слева
      const l = -w / 2, t = -h / 2, x = w / 2, y = h * 0.3, q = Math.min(w, h * 0.8) * 0.2;
      ctx.moveTo(l + q, t); ctx.arcTo(x, t, x, y, q); ctx.arcTo(x, y, l, y, q); ctx.lineTo(l + w * 0.4, y); ctx.lineTo(l + w * 0.15, h / 2); ctx.lineTo(l + w * 0.2, y);
      ctx.arcTo(l, y, l, t, q); ctx.arcTo(l, t, x, t, q); ctx.closePath();
    }
    if (o.fill) ctx.fill();
    ctx.stroke();
  }
  ctx.restore();
}

export function flipped(e: Edit, W: number, H: number): Edit {
  // надписи и стикеры переезжают вместе с фото, но сами не зеркалятся: наклон меняет знак
  const objs = e.objs.map((o) => { const [a, b] = objMatrix(e, o); return { ...o, rot: e.rot, flip: !e.flip, angle: -Math.atan2(b, a) }; });
  return { ...e, objs, flip: !e.flip, crop: { ...e.crop, x: turned(e, W, H).w - e.crop.x - e.crop.w } };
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
  if (s.tool === 'blur') ctx.lineWidth = s.size * 4;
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

// Размытие — сильно уменьшенная копия фото: подробностей в ней нет, поэтому закрашенный номер или имя по готовой картинке не восстановить
const lows = new WeakMap<HTMLImageElement, HTMLCanvasElement>();
function low(img: HTMLImageElement) {
  let c = lows.get(img);
  if (!c) {
    const W = img.naturalWidth, H = img.naturalHeight, q = Math.min(1 / 8, 64 / Math.max(W, H));
    c = document.createElement('canvas'); c.width = Math.max(1, Math.round(W * q)); c.height = Math.max(1, Math.round(H * q));
    const x = c.getContext('2d')!; x.imageSmoothingQuality = 'high'; x.drawImage(img, 0, 0, c.width, c.height);
    lows.set(img, c);
  }
  return c;
}
const sized = (c: HTMLCanvasElement, w: number, h: number) => { if (c.width !== w || c.height !== h) { c.width = w; c.height = h; } const x = c.getContext('2d')!; x.setTransform(1, 0, 0, 1, 0, 0); x.globalCompositeOperation = 'source-over'; x.clearRect(0, 0, w, h); return x; };
export type Layers = { ink: HTMLCanvasElement; mask: HTMLCanvasElement };
export const layers = (): Layers => ({ ink: document.createElement('canvas'), mask: document.createElement('canvas') });

/** Рисует область area повёрнутого фото на весь холст. Рисунок — отдельным слоем, чтобы ластик стирал его, а не фото; надписи, стикеры и фигуры — сверху.
 *  skip — надпись, которую сейчас правят в поле ввода. */
export function render(cv: HTMLCanvasElement, tmp: Layers, img: HTMLImageElement, e: Edit, area: Rect, skip = 0) {
  const W = img.naturalWidth, H = img.naturalHeight, kx = cv.width / area.w, ky = cv.height / area.h;
  const [a, b, c, d, tx, ty] = matrix(e, W, H);
  const place = (ctx: CanvasRenderingContext2D) => ctx.setTransform(a * kx, b * ky, c * kx, d * ky, (tx - area.x) * kx, (ty - area.y) * ky);
  const ctx = cv.getContext('2d')!;
  ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.clearRect(0, 0, cv.width, cv.height);
  place(ctx); ctx.imageSmoothingQuality = 'high'; ctx.drawImage(img, 0, 0, W, H);
  if (e.strokes.length) {
    const l = sized(tmp.ink, cv.width, cv.height), list = e.strokes;
    for (let i = 0; i < list.length; i++) {
      if (list[i].tool !== 'blur') { place(l); drawStroke(l, list[i]); continue; }
      // подряд идущее размытие — одной маской
      const m = sized(tmp.mask, cv.width, cv.height);
      place(m); drawStroke(m, list[i]);
      while (list[i + 1]?.tool === 'blur') drawStroke(m, list[++i]);
      m.globalCompositeOperation = 'source-in'; m.drawImage(low(img), 0, 0, W, H);
      l.setTransform(1, 0, 0, 1, 0, 0); l.drawImage(tmp.mask, 0, 0);
    }
    ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.drawImage(tmp.ink, 0, 0);
  }
  place(ctx); for (const o of e.objs) if (o.id !== skip) drawObj(ctx, o);
}

const MAX_SIDE = 4096, MAX_BYTES = 10 * 1024 * 1024;
/** Готовое фото файлом: PNG остаётся PNG (если влезает в лимит чата), остальное — JPEG */
export async function exportEdit(img: HTMLImageElement, e: Edit, name: string, type: string): Promise<File> {
  const k = Math.min(1, MAX_SIDE / Math.max(e.crop.w, e.crop.h));
  const cv = document.createElement('canvas');
  cv.width = Math.max(1, Math.round(e.crop.w * k)); cv.height = Math.max(1, Math.round(e.crop.h * k));
  render(cv, layers(), img, e, e.crop);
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
