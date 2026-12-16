// Урок из блоков (шаг 3 «Программа» конструктора): заголовок, текст, фото, YouTube, файл, «Важно», «Таблица», «Проверь себя».
// Блоки хранятся в lessons.blocks; body_ru/body_uz и video_url выводятся из них — на этих полях держатся
// поиск по «Справочнику», время чтения и ИИ-проверка «своими словами».
import { q } from './db.js';

export type Block =
  | { t: 'h'; ru: string; uz: string }
  | { t: 'text'; ru: string; uz: string }
  | { t: 'note'; ru: string; uz: string }
  | { t: 'img'; file: number; cap_ru: string; cap_uz: string }
  | { t: 'video'; url: string; cap_ru: string; cap_uz: string }
  | { t: 'file'; file: number }
  | { t: 'vfile'; file: number; cap_ru: string; cap_uz: string }
  | { t: 'table'; ru: string[][]; uz: string[][]; cap_ru: string; cap_uz: string }
  | { t: 'check'; q_ru: string; q_uz: string; o_ru: string[]; o_uz: string[]; a: number; e_ru: string; e_uz: string };

export const MAX_BLOCKS = 60;
/** Видео в уроках — только YouTube (решение по обучению). */
export const isYoutube = (s: string) => /^https?:\/\/(www\.|m\.)?(youtube\.com\/(watch\?|shorts\/|embed\/|live\/)|youtu\.be\/)\S+$/i.test(s);

const s = (v: unknown, max: number) => String(v ?? '').replace(/\u0000/g, '').slice(0, max);
const arr = (v: unknown, n: number, max: number) => (Array.isArray(v) ? v : []).slice(0, n).map((x) => s(x, max).trim());

export const TABLE_ROWS = 40, TABLE_COLS = 8;
/** Таблица из ячеек: не больше 40 строк и 8 столбцов, все строки одной длины; like — форма, под которую подгоняем (перевод). */
function grid(v: unknown, like: string[][] | null): string[][] {
  const rows = (Array.isArray(v) ? v : []).slice(0, like?.length ?? TABLE_ROWS).map((r) => (Array.isArray(r) ? r : []));
  const cols = like ? (like[0]?.length ?? 0) : Math.min(TABLE_COLS, Math.max(0, ...rows.map((r) => r.length)));
  const out = Array.from({ length: like?.length ?? rows.length }, (_, i) => Array.from({ length: cols }, (_, j) => s(rows[i]?.[j], 300).trim()));
  return out;
}

/** Чистит блоки; ошибка — код для ответа 400: video (не YouTube), file (чужой или нет файла), check (мало вариантов), too_many. */
export function cleanBlocks(v: unknown, courseFiles: Set<number>): { blocks: Block[]; err: string | null } {
  if (!Array.isArray(v)) return { blocks: [], err: null };
  if (v.length > MAX_BLOCKS) return { blocks: [], err: 'too_many' };
  const out: Block[] = [];
  for (const b of v as any[]) {
    const t = b?.t;
    if (t === 'h' || t === 'text' || t === 'note') {
      const max = t === 'h' ? 200 : t === 'note' ? 2000 : 20000;
      const ru = s(b.ru, max).trim(), uz = s(b.uz, max).trim();
      if (ru || uz) out.push({ t, ru, uz });
    } else if (t === 'img' || t === 'file' || t === 'vfile') {
      const file = Number(b.file);
      if (!courseFiles.has(file)) return { blocks: [], err: 'file' };
      out.push(t === 'img' || t === 'vfile' ? { t, file, cap_ru: s(b.cap_ru, 300).trim(), cap_uz: s(b.cap_uz, 300).trim() } : { t, file });
    } else if (t === 'video') {
      const url = s(b.url, 500).trim();
      if (!url) continue;
      if (!isYoutube(url)) return { blocks: [], err: 'video' };
      out.push({ t, url, cap_ru: s(b.cap_ru, 300).trim(), cap_uz: s(b.cap_uz, 300).trim() });
    } else if (t === 'table') {
      // первая строка — шапка; узбекский вариант той же формы, пустая ячейка показывается по-русски
      const ru = grid(b.ru, null);
      if (!ru.some((r) => r.some(Boolean))) continue;
      out.push({ t, ru, uz: grid(b.uz, ru), cap_ru: s(b.cap_ru, 300).trim(), cap_uz: s(b.cap_uz, 300).trim() });
    } else if (t === 'check') {
      const q_ru = s(b.q_ru, 500).trim(), o_ru = arr(b.o_ru, 6, 300).filter(Boolean);
      if (!q_ru && !o_ru.length) continue;
      if (!q_ru || o_ru.length < 2) return { blocks: [], err: 'check' };
      const o_uz = arr(b.o_uz, 6, 300);
      const a = Number(b.a);
      out.push({ t, q_ru, q_uz: s(b.q_uz, 500).trim(), o_ru, o_uz: o_ru.map((_, i) => o_uz[i] ?? ''), a: a >= 0 && a < o_ru.length ? Math.floor(a) : 0,
        e_ru: s(b.e_ru, 1000).trim(), e_uz: s(b.e_uz, 1000).trim() });
    }
  }
  return { blocks: out, err: null };
}

/** Текст урока из блоков в простом markdown: для поиска, времени чтения и ИИ. */
export function blocksText(blocks: Block[], lang: 'ru' | 'uz'): string {
  const pick = (ru: string, uz: string) => (lang === 'uz' ? uz || ru : ru);
  const parts: string[] = [];
  for (const b of blocks) {
    if (b.t === 'h') parts.push(`## ${pick(b.ru, b.uz)}`);
    else if (b.t === 'text') parts.push(pick(b.ru, b.uz));
    else if (b.t === 'note') parts.push(`> ${pick(b.ru, b.uz).replace(/\n/g, ' ')}`);
    else if (b.t === 'table') parts.push(b.ru.map((r, i) => r.map((c, j) => (lang === 'uz' && b.uz[i]?.[j]) || c).join(' | ')).join('\n'));
    else if (b.t === 'img' || b.t === 'video' || b.t === 'vfile') { const c = pick(b.cap_ru, b.cap_uz); if (c) parts.push(c); }
  }
  return parts.join('\n\n');
}

export const firstVideo = (blocks: Block[]) => (blocks.find((b) => b.t === 'video') as { url: string } | undefined)?.url ?? '';
export const fileIdsOf = (v: unknown): number[] =>
  (Array.isArray(v) ? v : []).filter((b: any) => b && (b.t === 'img' || b.t === 'file' || b.t === 'vfile')).map((b: any) => Number(b.file)).filter((n) => n > 0);

/** Файлы курса из этого набора id — для проверки блоков. */
export async function courseFileSet(courseId: number, ids: number[]): Promise<Set<number>> {
  if (!ids.length) return new Set();
  return new Set((await q('SELECT id FROM training_files WHERE course_id=$1 AND id = ANY($2::int[])', [courseId, ids])).rows.map((r) => r.id as number));
}

/** Блоки для показа: к фото и файлам добавляются имя, тип, размер и адрес. */
export async function blocksOut(blocks: Block[]): Promise<any[]> {
  const ids = fileIdsOf(blocks);
  const files = ids.length ? new Map((await q('SELECT id,name,mime,size FROM training_files WHERE id = ANY($1::int[])', [ids])).rows.map((r) => [r.id, r])) : new Map();
  return blocks.map((b) => {
    if (b.t !== 'img' && b.t !== 'file' && b.t !== 'vfile') return b;
    const f = files.get(b.file);
    return f ? { ...b, name: f.name, mime: f.mime, size: f.size, src: `/api/training/files/${b.file}` } : { ...b, missing: true };
  });
}

/* ---------- загрузка ---------- */
export const IMG_MAX = 5 * 1024 * 1024, FILE_MAX = 15 * 1024 * 1024, VID_MAX = 200 * 1024 * 1024;
/** Видео с компьютера: только то, что играет браузер (MP4/M4V/WebM/MOV). */
export const VIDEO_EXT: Record<string, string> = { mp4: 'video/mp4', m4v: 'video/mp4', webm: 'video/webm', mov: 'video/quicktime' };
/** Тип по расширению — клиентскому mimetype не верим. SVG не принимаем: в нём может быть скрипт. */
export const IMAGE_EXT: Record<string, string> = { jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp', gif: 'image/gif' };
export const DOC_EXT: Record<string, string> = {
  pdf: 'application/pdf', doc: 'application/msword', docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xls: 'application/vnd.ms-excel', xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  ppt: 'application/vnd.ms-powerpoint', pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  txt: 'text/plain', csv: 'text/csv', ...IMAGE_EXT,
};
const MAGIC: Record<string, (b: Buffer) => boolean> = {
  'image/jpeg': (b) => b[0] === 0xff && b[1] === 0xd8,
  'image/png': (b) => b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])),
  'image/gif': (b) => b.subarray(0, 4).toString('latin1') === 'GIF8',
  'image/webp': (b) => b.subarray(0, 4).toString('latin1') === 'RIFF' && b.subarray(8, 12).toString('latin1') === 'WEBP',
  'application/pdf': (b) => b.subarray(0, 5).toString('latin1') === '%PDF-',
};
/** H.265 (HEVC) часть браузеров не показывает: идёт один звук без картинки. Кодек ищем в блоке moov, не в самих кадрах. */
function isHevc(buf: Buffer): boolean {
  for (let at = 0; at + 8 <= buf.length;) {
    let size = buf.readUInt32BE(at);
    if (size === 1 && at + 16 <= buf.length) size = Number(buf.readBigUInt64BE(at + 8));
    else if (size === 0) size = buf.length - at;
    if (size < 8) break;
    if (buf.toString('latin1', at + 4, at + 8) === 'moov') {
      const moov = buf.subarray(at, at + size);
      return moov.includes('hvc1') || moov.includes('hev1');
    }
    at += size;
  }
  return false;
}
/** Подходит ли файл: kind img — только картинки до 5 МБ, file — документы и картинки до 15 МБ, vid — видео до 200 МБ. */
export function checkUpload(kind: 'img' | 'file' | 'vid', filename: string, buf: Buffer): { mime: string } | { err: string } {
  const ext = (filename.match(/\.([a-z0-9]+)$/i)?.[1] ?? '').toLowerCase();
  const mime = (kind === 'img' ? IMAGE_EXT : kind === 'vid' ? VIDEO_EXT : DOC_EXT)[ext];
  if (!mime) return { err: 'bad_type' };
  if (buf.length > (kind === 'img' ? IMG_MAX : kind === 'vid' ? VID_MAX : FILE_MAX)) return { err: 'too_big' };
  if (!buf.length || (MAGIC[mime] && !MAGIC[mime](buf))) return { err: 'bad_type' };
  // контейнеры видео: MP4/MOV начинаются с блока размера и «ftyp» на смещении 4, WebM — с EBML-заголовка
  if (kind === 'vid' && !(mime === 'video/webm' ? buf.readUInt32BE(0) === 0x1a45dfa3 : buf.subarray(4, 8).toString('latin1') === 'ftyp')) return { err: 'bad_type' };
  if (kind === 'vid' && mime !== 'video/webm' && isHevc(buf)) return { err: 'video_hevc' };
  return { mime };
}
