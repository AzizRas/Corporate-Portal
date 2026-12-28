import sharp from 'sharp';
import { deleteFile, getFile, putFile } from './storage.js';

/* Уменьшенные копии фото из чата. Делаются при первом показе и лежат в хранилище рядом с оригиналом:
   s — квадрат для сеток и календаря, m — фото в переписке, b — размытое пятно для фото под спойлером. Оригинал открывается только в просмотре. */
export type ThumbSize = 's' | 'm' | 'b';
const SIZES: ThumbSize[] = ['s', 'm', 'b'];
const keyOf = (path: string, size: ThumbSize) => `${path}.${size}.webp`;
sharp.cache(false); sharp.concurrency(1);

// одновременно сжимаем не больше двух фото: сетка просит их десятками, а память сервера общая
let running = 0;
const queue: (() => void)[] = [];
async function slot<T>(fn: () => Promise<T>): Promise<T> {
  if (running >= 2) await new Promise<void>((go) => queue.push(go)); else running++;
  try { return await fn(); } finally { const next = queue.shift(); if (next) next(); else running--; }
}
const pending = new Map<string, Promise<Buffer | null>>();

/** Копия фото в webp; null — сделать не удалось или она не меньше оригинала: отдавайте оригинал. path пуст или null — не сохраняем. */
export function thumb(id: number, path: string | null, size: ThumbSize, original: () => Promise<Buffer | null>): Promise<Buffer | null> {
  const k = `${id}.${size}`;
  let p = pending.get(k);
  if (!p) {
    p = make(path, size, original).catch(() => null).finally(() => pending.delete(k));
    pending.set(k, p);
  }
  return p;
}
async function make(path: string | null, size: ThumbSize, original: () => Promise<Buffer | null>) {
  const ready = path ? await getFile(keyOf(path, size)).catch(() => null) : null;
  if (ready) return ready;
  return slot(async () => {
    const src = await original();
    if (!src) return null;
    const img = sharp(src, { failOn: 'none', limitInputPixels: 80_000_000 }).rotate();   // поворот из EXIF: в webp он не попадает
    const out = await (size === 'b' ? img.resize(24, 24, { fit: 'inside' }) : size === 's' ? img.resize(320, 320, { fit: 'cover' }) : img.resize(960, 960, { fit: 'inside', withoutEnlargement: true })).webp({ quality: 78 }).toBuffer();
    if (size === 'm' && out.length >= src.length) return null;
    if (path) await putFile(keyOf(path, size), out, 'image/webp').catch(() => {});
    return out;
  });
}

/** Файл чата вместе с его уменьшенными копиями. */
export async function deleteChatFile(path: string) {
  await deleteFile(path);
  for (const s of SIZES) await deleteFile(keyOf(path, s)).catch(() => {});
}

export type PhotoMeta = { w: number; h: number; mini: string };
/** Размер фото (с учётом поворота из EXIF) и размытая копия на 200–400 байт; null — не картинка или файл повреждён. */
export async function photoMeta(src: Buffer): Promise<PhotoMeta | null> {
  try {
    return await slot(async () => {
      const m = await sharp(src, { failOn: 'none', limitInputPixels: 80_000_000 }).metadata();
      if (!m.width || !m.height) return null;
      const turned = (m.orientation ?? 1) >= 5;
      const mini = await sharp(src, { failOn: 'none', limitInputPixels: 80_000_000 }).rotate().resize(20, 20, { fit: 'inside' }).webp({ quality: 40 }).toBuffer();
      return { w: turned ? m.height : m.width, h: turned ? m.width : m.height, mini: `data:image/webp;base64,${mini.toString('base64')}` };
    });
  } catch { return null; }
}
