// Разбор резюме: достаём текст из PDF, Word (docx и старый doc), ODT, RTF и обычного текста, потом ищем в нём поля кандидата.
// Это подсказка для формы: рекрутер проверяет поля и сохраняет. Ничего не сохраняется само.
import zlib from 'node:zlib';

export type ResumeKind = 'pdf' | 'docx' | 'odt' | 'doc' | 'rtf' | 'txt' | 'image' | 'unknown';

export function resumeKind(b: Buffer): ResumeKind {
  if (b.length < 4) return 'unknown';
  if (b.subarray(0, 4).toString('latin1') === '%PDF') return 'pdf';
  if (b[0] === 0x50 && b[1] === 0x4b) return b.subarray(0, 120).toString('latin1').includes('opendocument.text') ? 'odt' : 'docx';
  if (b[0] === 0xd0 && b[1] === 0xcf && b[2] === 0x11 && b[3] === 0xe0) return 'doc';
  if (b.subarray(0, 5).toString('latin1') === '{\\rtf') return 'rtf';
  if (b[0] === 0x89 && b.subarray(1, 4).toString('latin1') === 'PNG') return 'image';
  if (b[0] === 0xff && b[1] === 0xd8) return 'image';
  return isText(b) && !/^\s*</.test(b.subarray(0, 64).toString('utf8')) ? 'txt' : 'unknown';
}
function isText(b: Buffer) {
  const n = Math.min(b.length, 4000);
  let bad = 0;
  for (let i = 0; i < n; i++) { const c = b[i]; if (c === 0 || (c < 9) || (c > 13 && c < 32)) bad++; }
  return bad / n < 0.01;
}

/** Файлы внутри zip (docx/odt) — читаем центральный каталог сами, без библиотек. */
type ZipEntry = { name: string; method: number; csize: number; off: number };
function zipEntries(b: Buffer): ZipEntry[] {
  let eocd = -1;
  for (let i = b.length - 22; i >= Math.max(0, b.length - 66000); i--) if (b.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  if (eocd < 0) return [];
  const total = b.readUInt16LE(eocd + 10), out: ZipEntry[] = [];
  let p = b.readUInt32LE(eocd + 16);
  for (let k = 0; k < total && p + 46 <= b.length; k++) {
    if (b.readUInt32LE(p) !== 0x02014b50) break;
    const nlen = b.readUInt16LE(p + 28), elen = b.readUInt16LE(p + 30), clen = b.readUInt16LE(p + 32);
    out.push({ name: b.subarray(p + 46, p + 46 + nlen).toString('utf8'), method: b.readUInt16LE(p + 10), csize: b.readUInt32LE(p + 20), off: b.readUInt32LE(p + 42) });
    p += 46 + nlen + elen + clen;
  }
  return out;
}
function zipRead(b: Buffer, e: ZipEntry, max = 20 * 1024 * 1024): Buffer | null {
  if (e.off + 30 > b.length) return null;
  const lh = e.off + 30 + b.readUInt16LE(e.off + 26) + b.readUInt16LE(e.off + 28);
  const raw = b.subarray(lh, lh + e.csize);
  try { return e.method === 0 ? raw : e.method === 8 ? zlib.inflateRawSync(raw, { maxOutputLength: max }) : null; } catch { return null; }
}
function unzip(b: Buffer, want: string): Buffer | null {
  const e = zipEntries(b).find((x) => x.name === want);
  return e ? zipRead(b, e) : null;
}

// ---------- фотография кандидата ----------
// Резюме делают кто как: фото квадратное или круглое (с прозрачными углами), рядом логотипы, иконки, фон страницы.
// Собираем все встроенные картинки и выбираем ту, что похожа на портрет: подходящая форма и размер, «фотографичность»
// (много оттенков, а не 3–4 цвета логотипа), раньше в документе. Ничего не угадали — лучше без фото, чем с логотипом.
type Pic = { data?: Buffer; mime: string; w: number; h: number; order: number; like: number; px?: { data: Uint8ClampedArray | Buffer; ch: number } };
const PNG_SIG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const SOF = new Set([0xc0, 0xc1, 0xc2, 0xc3, 0xc5, 0xc6, 0xc7, 0xc9, 0xca, 0xcb, 0xcd, 0xce, 0xcf]);

/** Размер JPEG и где он кончается (для картинок, найденных внутри чужого файла). */
function jpegInfo(d: Buffer, at = 0): { w: number; h: number; end: number } | null {
  if (d[at] !== 0xff || d[at + 1] !== 0xd8) return null;
  let w = 0, h = 0, j = at + 2;
  while (j + 4 <= d.length) {
    if (d[j] !== 0xff) return null;
    const m = d[j + 1];
    if (m === 0xff) { j++; continue; }
    if (m === 0x01 || (m >= 0xd0 && m <= 0xd8)) { j += 2; continue; }
    if (m === 0xd9) return w && h ? { w, h, end: j + 2 } : null;
    const len = d.readUInt16BE(j + 2);
    if (len < 2 || j + 2 + len > d.length) return null;
    if (SOF.has(m) && j + 9 <= d.length) { h = d.readUInt16BE(j + 5); w = d.readUInt16BE(j + 7); }
    if (m === 0xda) {                                   // сжатые данные: конец — первый FFD9 (внутри данных FF всегда экранирован)
      const e = d.indexOf(Buffer.from([0xff, 0xd9]), j + 2 + len);
      return w && h && e > 0 ? { w, h, end: e + 2 } : null;
    }
    j += 2 + len;
  }
  return null;
}
function pngInfo(d: Buffer, at = 0): { w: number; h: number; end: number } | null {
  if (!d.subarray(at, at + 8).equals(PNG_SIG) || at + 24 > d.length) return null;
  let j = at + 8;
  while (j + 12 <= d.length) {
    const len = d.readUInt32BE(j), type = d.subarray(j + 4, j + 8).toString('latin1');
    j += 12 + len;
    if (type === 'IEND') return j <= d.length ? { w: d.readUInt32BE(at + 16), h: d.readUInt32BE(at + 20), end: j } : null;
    if (len > d.length) return null;
  }
  return null;
}

/** PNG 8 бит без чересстрочности → пиксели (для оценки «фотографичности»); остальное не разбираем. */
function pngPixels(d: Buffer): { data: Buffer; ch: number; w: number; h: number } | null {
  try {
    const w = d.readUInt32BE(16), h = d.readUInt32BE(20), depth = d[24], type = d[25], inter = d[28];
    const ch = ({ 0: 1, 2: 3, 4: 2, 6: 4 } as Record<number, number>)[type];
    if (depth !== 8 || inter !== 0 || !ch || w * h > 6_000_000) return null;
    const idat: Buffer[] = [];
    for (let j = 8; j + 12 <= d.length;) {
      const len = d.readUInt32BE(j), t = d.subarray(j + 4, j + 8).toString('latin1');
      if (t === 'IDAT') idat.push(d.subarray(j + 8, j + 8 + len));
      if (t === 'IEND') break;
      j += 12 + len;
    }
    const raw = zlib.inflateSync(Buffer.concat(idat), { maxOutputLength: (w * ch + 1) * h + 16 });
    const out = Buffer.alloc(w * h * ch), stride = w * ch;
    for (let y = 0; y < h; y++) {
      const f = raw[y * (stride + 1)], src = y * (stride + 1) + 1, row = y * stride;
      for (let x = 0; x < stride; x++) {
        const a = x >= ch ? out[row + x - ch] : 0, up = y ? out[row - stride + x] : 0, c = y && x >= ch ? out[row - stride + x - ch] : 0;
        let v = raw[src + x];
        if (f === 1) v += a; else if (f === 2) v += up; else if (f === 3) v += (a + up) >> 1;
        else if (f === 4) { const pp = a + up - c, pa = Math.abs(pp - a), pb = Math.abs(pp - up), pc = Math.abs(pp - c); v += pa <= pb && pa <= pc ? a : pb <= pc ? up : c; }
        out[row + x] = v & 255;
      }
    }
    return { data: out, ch, w, h };
  } catch { return null; }
}

/** 0…1: насколько картинка похожа на фотографию. Логотип и иконка — несколько плоских цветов или много прозрачного. */
function photoLikeness(data: Uint8ClampedArray | Buffer, ch: number, w: number, h: number): number {
  const step = Math.max(1, Math.floor(Math.sqrt((w * h) / 6000)));
  const seen = new Set<number>();
  let n = 0, clear = 0;
  for (let y = 0; y < h; y += step) for (let x = 0; x < w; x += step) {
    const i = (y * w + x) * ch;
    n++;
    if ((ch === 4 && data[i + 3] < 128) || (ch === 2 && data[i + 1] < 128)) { clear++; continue; }
    const r = data[i], g = ch >= 3 ? data[i + 1] : r, b = ch >= 3 ? data[i + 2] : r;
    seen.add(((r >> 3) << 10) | ((g >> 3) << 5) | (b >> 3));
  }
  if (!n || clear / n > 0.35) return 0;            // круглое фото в квадрате прозрачно на ~21%, иконки — больше
  return seen.size < 40 ? 0.1 : Math.min(1, seen.size / 350);
}

/** Уменьшаем до 480 px по большей стороне (усреднением) и кодируем в PNG. */
function pixelsToPng(data: Uint8ClampedArray | Buffer, w: number, h: number, ch: number): Buffer {
  const k = Math.max(1, Math.ceil(Math.max(w, h) / 480)), W = Math.floor(w / k) || 1, H = Math.floor(h / k) || 1;
  const rgba = new Uint8ClampedArray(W * H * 4);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const acc = [0, 0, 0, 0]; let cnt = 0;
    for (let dy = 0; dy < k; dy++) for (let dx = 0; dx < k; dx++) {
      const sx = x * k + dx, sy = y * k + dy;
      if (sx >= w || sy >= h) continue;
      const i = (sy * w + sx) * ch, g = data[i];
      acc[0] += g; acc[1] += ch >= 3 ? data[i + 1] : g; acc[2] += ch >= 3 ? data[i + 2] : g; acc[3] += ch === 4 ? data[i + 3] : ch === 2 ? data[i + 1] : 255; cnt++;
    }
    const o = (y * W + x) * 4;
    for (let c = 0; c < 4; c++) rgba[o + c] = acc[c] / cnt;
  }
  return pngFromPixels(rgba, W, H, 4);
}

function pngFromPixels(data: Uint8ClampedArray, width: number, height: number, channels: number): Buffer {
  const crcTable = new Uint32Array(256);
  for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; crcTable[n] = c >>> 0; }
  const chunk = (type: string, payload: Buffer) => {
    const name = Buffer.from(type), out = Buffer.alloc(12 + payload.length);
    out.writeUInt32BE(payload.length, 0); name.copy(out, 4); payload.copy(out, 8);
    let crc = 0xffffffff;
    for (const byte of out.subarray(4, 8 + payload.length)) crc = crcTable[(crc ^ byte) & 255] ^ (crc >>> 8);
    out.writeUInt32BE((crc ^ 0xffffffff) >>> 0, 8 + payload.length);
    return out;
  };
  const pixels = Buffer.alloc(height * (width * 4 + 1));
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const src = (y * width + x) * channels, dst = y * (width * 4 + 1) + 1 + x * 4;
    pixels[dst] = data[src]; pixels[dst + 1] = channels === 1 ? data[src] : data[src + 1];
    pixels[dst + 2] = channels === 1 ? data[src] : data[src + 2]; pixels[dst + 3] = channels === 4 ? data[src + 3] : 255;
  }
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0); header.writeUInt32BE(height, 4); header[8] = 8; header[9] = 6;
  return Buffer.concat([PNG_SIG, chunk('IHDR', header), chunk('IDAT', zlib.deflateSync(pixels)), chunk('IEND', Buffer.alloc(0))]);
}

/** Готовая картинка (JPEG/PNG целиком) → кандидат с оценкой. */
function picOf(data: Buffer, order: number): Pic | null {
  const j = jpegInfo(data), p = j ? null : pngInfo(data);
  const info = j ?? p;
  if (!info) return null;
  let like: number;
  if (j) like = data.length / (j.w * j.h) > 0.02 ? 1 : 0.3;       // плоская графика в JPEG сжимается почти в ноль
  else { const px = pngPixels(data); like = px ? photoLikeness(px.data, px.ch, px.w, px.h) : data[25] === 3 ? 0.2 : 0.5; }
  return { data, mime: j ? 'image/jpeg' : 'image/png', w: info.w, h: info.h, order, like };
}

/** Картинки, лежащие внутри файла как есть: .doc (поток Data), JPEG в PDF (DCTDecode), RTF после расшифровки hex. */
function scanEmbedded(b: Buffer, limit = 40): Pic[] {
  const out: Pic[] = [];
  for (let i = b.indexOf(0xff); i >= 0 && i < b.length - 4 && out.length < limit; i = b.indexOf(0xff, i + 1)) {
    if (b[i + 1] !== 0xd8 || b[i + 2] !== 0xff) continue;
    const j = jpegInfo(b, i);
    if (j) { const pic = picOf(Buffer.from(b.subarray(i, j.end)), out.length); if (pic) out.push(pic); i = j.end - 1; }
  }
  for (let i = b.indexOf(PNG_SIG); i >= 0 && out.length < limit; i = b.indexOf(PNG_SIG, i + 8)) {
    const p = pngInfo(b, i);
    if (p) { const pic = picOf(Buffer.from(b.subarray(i, p.end)), out.length); if (pic) out.push(pic); }
  }
  return out;
}

function bestPortrait(pics: Pic[]): Pic | null {
  let best: Pic | null = null, bestScore = -Infinity;
  for (const p of pics) {
    const ratio = p.w / p.h;
    if (p.w < 72 || p.h < 72 || ratio < 0.45 || ratio > 1.7 || p.w * p.h > 25_000_000 || p.like < 0.3) continue;
    // скан всей страницы (A4/Letter) — не портрет
    if (p.w >= 900 && (Math.abs(ratio - 0.707) < 0.02 || Math.abs(ratio - 0.773) < 0.02)) continue;
    if (p.data && p.data.length > 4 * 1024 * 1024) continue;
    const score = p.like * 3 + (1 - Math.min(1, Math.abs(ratio - 0.8))) + Math.min(p.w * p.h, 480_000) / 480_000 - p.order * 0.15;
    if (score > bestScore) { best = p; bestScore = score; }
  }
  return best;
}

/** Поток из OLE-файла (.doc) целиком. */
async function oleStream(b: Buffer, name: string): Promise<Buffer | null> {
  try {
    const { default: Ole } = await import('word-extractor/lib/ole-compound-doc.js');
    const { default: Reader } = await import('word-extractor/lib/buffer-reader.js');
    const doc = await new Ole(new Reader(b)).read();
    const st = doc.stream(name);
    return await new Promise<Buffer>((ok, bad) => { const parts: Buffer[] = []; st.on('data', (c: Buffer) => parts.push(c)); st.on('error', bad); st.on('end', () => ok(Buffer.concat(parts))); });
  } catch { return null; }
}

/** Фото кандидата из резюме (PDF, docx, odt, doc, rtf) или null. */
export async function extractResumePhoto(b: Buffer): Promise<{ data: Buffer; mime: string } | null> {
  const kind = resumeKind(b);
  let pics: Pic[] = [];
  if (kind === 'docx' || kind === 'odt') {
    const prefix = kind === 'docx' ? 'word/media/' : 'Pictures/';
    const entries = zipEntries(b).filter((e) => e.name.startsWith(prefix) && e.csize <= 10 * 1024 * 1024 && !/(logo|brand|banner|icon)/i.test(e.name))
      .sort((x, y) => x.name.localeCompare(y.name, 'en', { numeric: true }));
    entries.forEach((e, k) => { const d = zipRead(b, e, 10 * 1024 * 1024); const p = d && picOf(d, k); if (p) pics.push(p); });
  } else if (kind === 'doc') {
    // картинки .doc лежат в потоке Data; сектора файла могут идти вразброс, поэтому читаем поток целиком через OLE
    const data = await oleStream(b, 'Data');
    pics = scanEmbedded(data ?? b);
    if (data && !bestPortrait(pics)) pics = scanEmbedded(b);
  }
  else if (kind === 'rtf') {
    const s = b.toString('latin1');
    for (const m of s.matchAll(/\\(?:jpegblip|pngblip)\b([^{}]{400,})\}/g)) {
      // в группе сначала параметры (\picw240\pich300 …), потом hex: убираем управляющие слова, остаётся сама картинка
      const hex = m[1].replace(/\\[a-zA-Z]+-?\d* ?/g, '').replace(/\s+/g, '');
      if (!/^[0-9a-fA-F]+$/.test(hex)) continue;
      const pic = picOf(Buffer.from(hex, 'hex'), pics.length);
      if (pic) pics.push(pic);
    }
  } else if (kind === 'pdf') {
    pics = scanEmbedded(b);                                   // JPEG внутри PDF лежат как есть — берём оригинал без пересжатия
    if (!bestPortrait(pics)) {
      try {
        const { extractImages, getDocumentProxy } = await import('unpdf');
        const pdf = await getDocumentProxy(new Uint8Array(b));
        pics = [];
        for (let page = 1; page <= Math.min(pdf.numPages, 2); page++) {
          for (const im of await extractImages(pdf, page)) {
            const { width: w, height: h, channels: ch, data } = im;
            if (data.length !== w * h * ch || w < 72 || h < 72) continue;
            pics.push({ mime: 'image/png', w, h, order: pics.length + (page - 1) * 5, like: photoLikeness(data, ch, w, h), px: { data, ch } });
          }
        }
      } catch { /* битый PDF — без фото */ }
    }
  }
  const best = bestPortrait(pics);
  if (!best) return null;
  if (best.px) return { data: pixelsToPng(best.px.data, best.w, best.h, best.px.ch), mime: 'image/png' };
  return best.data ? { data: best.data, mime: best.mime } : null;
}

// ---------- текст ----------
const ENT: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
const unent = (s: string) => s.replace(/&(#x?[0-9a-f]+|[a-z]+);/gi, (m, e: string) => {
  if (e[0] === '#') { const n = e[1].toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10); return Number.isFinite(n) && n > 0 && n < 0x110000 ? String.fromCodePoint(n) : ''; }
  return ENT[e.toLowerCase()] ?? m;
});
const xmlText = (x: string) => unent(x
  .replace(/<w:tab\/>|<text:tab\/>/g, '\t').replace(/<w:br\b[^>]*\/>|<w:cr\/>|<text:line-break\/>/g, '\n')
  .replace(/<w:noBreakHyphen\/>/g, '-').replace(/<w:softHyphen\/>/g, '')
  .replace(/<text:s\b[^>]*\/>/g, ' ')
  .replace(/<w:numPr>/g, '• ')                                    // пункт списка: маркер встаёт в начало абзаца (pPr идёт первым)
  .replace(/<\/w:p>|<\/text:p>|<\/text:h>|<\/w:tr>|<\/w:tc>|<\/table:table-cell>/g, '\n')
  .replace(/<[^>]+>/g, ''));

/** docx/odt XML: убрать то, что Word хранит дважды или не показывает: запасные копии надписей, удалённые правки, коды полей. */
const cleanXml = (x: string) => x
  .replace(/<mc:Fallback>[\s\S]*?<\/mc:Fallback>/g, '')
  .replace(/<w:del\b[^>]*[^/]>[\s\S]*?<\/w:del>/g, '')
  .replace(/<w:instrText\b[^>]*>[\s\S]*?<\/w:instrText>/g, '')
  .replace(/<text:tracked-changes>[\s\S]*?<\/text:tracked-changes>/g, '')
  // строка таблицы из коротких ячеек («Телефон | +998…») → одна строка «Телефон — +998…», чтобы подписи узнавались
  .replace(/<w:tr\b[^>]*>((?:(?!<w:tr\b)[\s\S])*?)<\/w:tr>/g, (row, inner: string) => {
    const cells = inner.match(/<w:tc\b[\s\S]*?<\/w:tc>/g);
    if (!cells || cells.length < 2 || inner.includes('<w:tbl') || cells.some((c) => (c.match(/<w:p\b/g) ?? []).length > 1)) return row;
    const parts = cells.map((c) => xmlText(c).replace(/\s+/g, ' ').trim()).filter(Boolean);
    return parts.length >= 2 && parts.every((t) => t.length <= 80) ? `<w:p>${parts.join(' — ').replace(/[<&]/g, (ch) => (ch === '<' ? '&lt;' : '&amp;'))}</w:p>` : row;
  });

function docxText(b: Buffer): string {
  const entries = zipEntries(b);
  const part = (re: RegExp) => entries.filter((e) => re.test(e.name)).sort((x, y) => x.name.localeCompare(y.name, 'en', { numeric: true }))
    .map((e) => { const d = zipRead(b, e); return d ? xmlText(cleanXml(d.toString('utf8'))).trim() : ''; }).filter(Boolean);
  // колонтитулы часто держат ФИО и контакты; сначала шапка, потом тело, сноски, подвал
  return [...new Set(part(/^word\/header\d*\.xml$/)), ...part(/^word\/document\.xml$/), ...part(/^word\/(footnotes|endnotes)\.xml$/), ...new Set(part(/^word\/footer\d*\.xml$/))].join('\n');
}
function odtText(b: Buffer): string {
  const styles = unzip(b, 'styles.xml')?.toString('utf8') ?? '';
  const heads = [...styles.matchAll(/<style:header>([\s\S]*?)<\/style:header>/g)].map((m) => xmlText(cleanXml(m[1])).trim()).filter(Boolean);
  const body = unzip(b, 'content.xml');
  return [...new Set(heads), body ? xmlText(cleanXml(body.toString('utf8'))) : ''].join('\n');
}

const CHARSET_CP: Record<number, number> = { 204: 1251, 238: 1250, 161: 1253, 162: 1254, 177: 1255, 178: 1256, 186: 1257, 163: 1258, 222: 874 };
const RTF_SKIP = new Set(['fonttbl', 'colortbl', 'stylesheet', 'info', 'pict', 'themedata', 'colorschememapping', 'latentstyles', 'datastore', 'xmlnstbl',
  'listtable', 'listoverridetable', 'rsidtbl', 'generator', 'mmathPr', 'pgdsctbl', 'object', 'objdata', 'filetbl', 'revtbl', 'fldinst', 'shpinst', 'nonshppict', 'bkmkstart', 'bkmkend']);
const RTF_CHAR: Record<string, string> = { par: '\n', line: '\n', row: '\n', cell: '\n', nestcell: '\n', sect: '\n', page: '\n', tab: '\t',
  emdash: '—', endash: '–', bullet: '•', lquote: '‘', rquote: '’', ldblquote: '“', rdblquote: '”', emspace: ' ', enspace: ' ', qmspace: ' ' };
const decodeCp = (bytes: number[], cp: number) => {
  try { return new TextDecoder(cp === 10000 ? 'macintosh' : `windows-${cp}`).decode(Uint8Array.from(bytes)); } catch { return Buffer.from(bytes).toString('latin1'); }
};
/** RTF → текст: Юникод (\uN, запасной символ пропускаем), кодовые страницы документа и шрифтов (кириллица в cp1251), таблицы, спецсимволы. */
function fromRtf(s: string): string {
  const ansi = Number(/\\ansicpg(\d+)/.exec(s)?.[1] ?? 1252);
  const fontCp = new Map<number, number>();
  const ftbl = /\{\\fonttbl([\s\S]*?)\}\s*(?:\{\\colortbl|\{\\\*?\\?stylesheet|\{\\info|\\)/.exec(s)?.[1] ?? s.slice(0, 20000);
  for (const m of ftbl.matchAll(/\\f(\d+)[^{};]*?\\fcharset(\d+)/g)) { const cp = CHARSET_CP[Number(m[2])]; if (cp) fontCp.set(Number(m[1]), cp); }
  const out: string[] = [];
  let bytes: number[] = [], bytesCp = ansi, skipFallback = 0, i = 0;
  type St = { skip: boolean; uc: number; cp: number };
  let st: St = { skip: false, uc: 1, cp: ansi };
  const stack: St[] = [];
  const flush = () => { if (bytes.length) { out.push(decodeCp(bytes, bytesCp)); bytes = []; } };
  const emit = (t: string) => { if (!st.skip) { flush(); out.push(t); } };
  while (i < s.length) {
    const c = s[i];
    if (c === '{') {
      stack.push(st); st = { ...st }; i++; skipFallback = 0;
      if (s.startsWith('\\*', i)) st.skip = true;
      else { const m = /^\\([a-zA-Z]+)/.exec(s.slice(i, i + 24)); if (m && RTF_SKIP.has(m[1])) st.skip = true; }
      continue;
    }
    if (c === '}') { flush(); st = stack.pop() ?? st; i++; skipFallback = 0; continue; }
    if (c === '\\') {
      if (s[i + 1] === "'") {
        const hex = s.slice(i + 2, i + 4); i += 4;
        if (skipFallback > 0) { skipFallback--; continue; }
        if (!st.skip && /^[0-9a-fA-F]{2}$/.test(hex)) { if (bytesCp !== st.cp) { flush(); bytesCp = st.cp; } bytes.push(parseInt(hex, 16)); }
        continue;
      }
      const m = /^\\([a-zA-Z]+)(-?\d+)? ?/.exec(s.slice(i, i + 40));
      if (m) {
        i += m[0].length;
        const w = m[1], n = m[2] === undefined ? null : Number(m[2]);
        skipFallback = 0;
        if (w === 'bin' && n) { i += n; continue; }
        if (w === 'u' && n !== null) { emit(String.fromCharCode(n < 0 ? n + 65536 : n)); skipFallback = st.uc; continue; }
        if (w === 'uc') st.uc = n ?? 1;
        else if (w === 'f' && n !== null) st.cp = fontCp.get(n) ?? ansi;
        else if (RTF_CHAR[w]) emit(RTF_CHAR[w]);
        continue;
      }
      const sym = s[i + 1]; i += 2; skipFallback = 0;
      if (sym === '~') emit(' '); else if (sym === '_') emit('-');
      else if (sym === '{' || sym === '}' || sym === '\\') emit(sym);
      else if (sym === '\n' || sym === '\r') emit('\n');
      continue;
    }
    i++;
    if (c === '\r' || c === '\n') continue;
    if (skipFallback > 0) { skipFallback--; continue; }
    emit(c);
  }
  flush();
  return out.join('');
}

/** Старый .doc: разбираем по-настоящему (word-extractor); если файл битый — берём читаемые куски. */
async function fromDoc(b: Buffer): Promise<string> {
  try {
    const { default: WordExtractor } = await import('word-extractor');
    const d = await new WordExtractor().extract(b);
    const raw = { filterUnicode: false };
    const t = [d.getHeaders({ ...raw, includeFooters: false }), d.getBody(raw), d.getTextboxes({ ...raw, includeHeadersAndFooters: false }), d.getFootnotes(raw), d.getFooters(raw)]
      .map((x) => String(x ?? '').trim()).filter(Boolean).join('\n')
      // конец ячейки таблицы word-extractor отдаёт табуляцией: это перенос строки, кроме «Подпись:<tab>значение»
      .replace(/([^\n:])\t+/g, '$1\n');
    if (t.length >= 20) return t;
  } catch { /* старый способ ниже */ }
  const parts: string[] = [];
  for (const m of b.toString('utf16le').matchAll(/[\p{L}\p{N}\p{P}\p{Zs}\n\r\t+@№]{8,}/gu)) parts.push(m[0]);
  if (parts.join('').length < 60) {
    const w = new TextDecoder('windows-1251').decode(b);
    for (const m of w.matchAll(/[А-Яа-яЁёA-Za-z0-9@+.,:;()\-–/ \r\n\t]{12,}/g)) parts.push(m[0]);
  }
  return parts.join('\n').replace(/\r/g, '\n');
}

const decodeText = (b: Buffer) => {
  if (b[0] === 0xff && b[1] === 0xfe) return b.toString('utf16le');
  const u = b.toString('utf8');
  if (!u.includes('�')) return u.replace(/^﻿/, '');
  return new TextDecoder('windows-1251').decode(b);
};

/** Строки PDF по вертикальной позиции текстовых кусков: без этого весь текст склеивается в одну строку.
 *  Между кусками одной строки с видимым промежутком ставим пробел, иначе слова слипаются («ОпытработыPython»). */
function pdfLines(items: { str?: string; transform?: number[]; width?: number; height?: number; hasEOL?: boolean }[]): string {
  const out: string[] = [];
  let line = '', lastY: number | null = null, lastEnd: number | null = null;
  for (const it of items) {
    if (typeof it.str !== 'string') continue;
    const y = it.transform?.[5] ?? 0, x = it.transform?.[4] ?? 0, fs = Math.abs(it.transform?.[3] ?? 0) || it.height || 10;
    if (lastY !== null && Math.abs(y - lastY) > 3 && line.trim()) { out.push(line); line = ''; lastEnd = null; }
    if (it.str && line && lastEnd !== null && x - lastEnd > fs * 0.15 && !/\s$/.test(line) && !/^\s/.test(it.str)) line += ' ';
    line += it.str; lastY = y;
    if (it.str) lastEnd = x + (it.width ?? 0);
    if (it.hasEOL) { out.push(line); line = ''; lastY = null; lastEnd = null; }
  }
  if (line.trim()) out.push(line);
  return out.join('\n');
}
/** PDF переносит длинные строки: склеиваем то, что явно продолжение (адрес почты, строчная буква после длинной строки). */
function mendWraps(text: string): string {
  const ls = text.split('\n'), out: string[] = [];
  for (const l of ls) {
    const prev = out.length ? out[out.length - 1] : '', t = l.trim();
    if (prev && /[\w.-]@[\w-]+$/.test(prev) && /^\.[a-z]{2,}/i.test(t)) out[out.length - 1] = prev + t;
    else if (prev.trim().length >= 40 && /^[a-zа-яёўқғҳ(]/.test(t) && !/[.!?:;]$/.test(prev.trim())) out[out.length - 1] = `${prev.trimEnd()} ${t}`;
    else out.push(l);
  }
  return out.join('\n');
}

export async function extractText(b: Buffer): Promise<{ kind: ResumeKind; text: string }> {
  const kind = resumeKind(b);
  let text = '';
  try {
    if (kind === 'pdf') {
      const { getDocumentProxy } = await import('unpdf');
      const pdf = await getDocumentProxy(new Uint8Array(b));
      const pages: string[] = [];
      for (let i = 1; i <= Math.min(pdf.numPages, 20); i++) pages.push(pdfLines((await (await pdf.getPage(i)).getTextContent()).items as any[]));
      text = mendWraps(pages.join('\n').replace(/\n{2,}/g, '\n'));
    } else if (kind === 'docx') text = docxText(b);
    else if (kind === 'odt') text = odtText(b);
    else if (kind === 'rtf') text = fromRtf(b.toString('latin1'));
    else if (kind === 'doc') text = await fromDoc(b);
    else if (kind === 'txt') text = decodeText(b);
  } catch { text = ''; }
  text = text.replace(/\r/g, '\n').replace(/[­​﻿]/g, '').replace(/[ \t ]+/g, ' ').replace(/ ?\n ?/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
  return { kind, text: text.slice(0, 60000) };
}

// ---------- поиск полей ----------
export interface ResumeFields {
  first_name: string; last_name: string; middle_name: string; phone: string; email: string; birthday: string | null;
  position: string; company: string; city: string; salary_expect: number | null; skills: string;
  /** Всё, что в файле осталось: текст и куда его, возможно, подставить (target пустой, если непонятно). Рекрутер сам выбирает назначение. */
  chunks: { text: string; target: string }[];
  profile?: unknown;
}
const CITIES = ['Ташкент', 'Самарканд', 'Бухара', 'Андижан', 'Наманган', 'Фергана', 'Нукус', 'Карши', 'Навои', 'Ургенч', 'Термез', 'Джизак', 'Гулистан', 'Коканд', 'Москва', 'Санкт-Петербург', 'Алматы', 'Астана', 'Бишкек', 'Тошкент', 'Samarqand', 'Buxoro', 'Toshkent', 'Tashkent', 'Samarkand'];
const BAD_NAME = /резюме|resume|curriculum|\bcv\b|анкета|контакт|телефон|phone|e-?mail|почта|опыт|образование|навыки|должность|желаем|зарплата|город|адрес|ташкент|узбекистан|о себе|цель|ish tajriba|ma.lumot/i;
const BAD_POSITION = /^(?:мужчина|женщина|мужской|женский|male|female|man|woman)$/i;
const MONTHS: Record<string, number> = { января: 1, февраля: 2, марта: 3, апреля: 4, мая: 5, июня: 6, июля: 7, августа: 8, сентября: 9, октября: 10, ноября: 11, декабря: 12 };
const pad = (n: number) => String(n).padStart(2, '0');
const validDate = (y: number, m: number, d: number) => (y > 1940 && y < new Date().getFullYear() - 14 && m >= 1 && m <= 12 && d >= 1 && d <= 31 ? `${y}-${pad(m)}-${pad(d)}` : null);

const word = "[A-ZА-ЯЁЎҚҒҲ][a-zа-яёўқғҳ'’ʼ‘`-]{1,24}";
// узбекское отчество: «Равшанбек угли», «Ravshanbek o‘g‘li», «Дилшод кизи»
const PATR_WORD = /^(?:угли|уғли|ўғли|угли|оглы|огли|ogli|o['‘’ʼ`]?g['‘’ʼ`]?li|ugli|кизи|қизи|кызы|qizi|kizi)$/i;
const PATR_SUFFIX = /(ович|евич|ьич|овна|евна|ична|инична|ovich|evich|ovna|evna)$/i;
const NAME_RE = new RegExp(`^${word}( ${word}){1,3}$`);
const cleanLine = (l: string) => l.replace(/[,|•·]+/g, ' ').replace(/\s+/g, ' ').trim();
const looksName = (l: string) => {
  const w = l.split(' ');
  const core = w.length >= 3 && PATR_WORD.test(w[w.length - 1]) ? w.slice(0, -1).join(' ') : l;   // «… угли» с маленькой буквы
  return NAME_RE.test(core) && !BAD_NAME.test(l);
};
/** Строка — только отчество («Равшанбек угли», «Равшанович»): продолжение ФИО с предыдущей строки. */
const isPatrLine = (l: string) => { const w = l.split(' '); return (w.length === 2 && new RegExp(`^${word}$`).test(w[0]) && PATR_WORD.test(w[1])) || (w.length === 1 && PATR_SUFFIX.test(w[0]) && new RegExp(`^${word}$`).test(w[0])); };
const TECH = /\b(python|java|javascript|typescript|docker|linux|git|excel|word|office|sql|postgresql|mysql|react|vue|php|html|css|android|ios|windows|autocad|photoshop|figma|jira|django|laravel|kotlin|swift|golang|kubernetes|celery)\b|1с/i;
const SURN = /(ов|ова|ев|ева|ёв|ёва|ин|ина|ын|ына|ский|ская|цкий|цкая|ко|юк|ук|як|ян|дзе|yev|yeva|ov|ova|ev|eva|in|ina)$/i;

/** ФИО: подпись «ФИО:», иначе лучшая строка из начала. Оценка: фамилия по окончанию, отчество, совпадение с именем файла;
 *  перечисления через запятую и названия технологий («Docker, Linux, Git») — не имя. */
function pickName(lines: string[], labeled: string, hint: string): { name: string; at: number } {
  if (looksName(cleanLine(labeled))) return { name: cleanLine(labeled), at: -1 };
  const h = hint.toLowerCase();
  let best = { name: '', at: -1 }, bestScore = -Infinity;
  lines.slice(0, 40).forEach((raw, i) => {
    const l = cleanLine(raw);
    if (!looksName(l)) return;
    const w = l.split(' ');
    let score = -i * 0.1;
    if (/[,;]/.test(raw)) score -= 4;
    if (TECH.test(l)) score -= 6;
    if (w.some((x) => SURN.test(x))) score += 3;
    if (w.some((x) => PATR_SUFFIX.test(x) || PATR_WORD.test(x))) score += 3;
    if (h && w.filter((x) => x.length > 2 && h.includes(x.toLowerCase())).length >= 2) score += 6;
    if (isPatrLine(cleanLine(lines[i + 1] ?? ''))) score += 3;
    if (score > bestScore) { bestScore = score; best = { name: l, at: i }; }
  });
  if (bestScore < -3) return { name: '', at: -1 };
  // отчество перенесено на следующую строку
  const next = best.at >= 0 ? cleanLine(lines[best.at + 1] ?? '') : '';
  if (next && isPatrLine(next) && best.name.split(' ').length <= 3) return { name: `${best.name} ${next}`, at: best.at + 1 };
  return best;
}

function splitName(full: string): { first_name: string; last_name: string; middle_name: string } {
  const w = full.split(/\s+/);
  // «Даминов Мадаминбек Равшанбек угли»: отчество — два последних слова
  if (w.length >= 3 && PATR_WORD.test(w[w.length - 1])) {
    const rest = w.slice(0, -2), middle = w.slice(-2).join(' ');
    return rest.length ? { ...splitName(rest.join(' ')), middle_name: middle } : { first_name: '', last_name: '', middle_name: middle };
  }
  const patr = /(ович|евич|ьич|овна|евна|ична|инична|оглы|кызы|qizi|o'g'li|ugli|ўғли|қизи)$/i;
  const surn = /(ов|ова|ев|ева|ёв|ёва|ин|ина|ын|ына|ский|ская|цкий|цкая|ой|ко|юк|ук|як|ян|дзе|ва|yev|yeva|ov|ova|ский)$/i;
  let last = '', first = '', middle = '';
  if (w.length === 1) first = w[0];
  else if (w.length === 2) { if (surn.test(w[0]) && !surn.test(w[1])) [last, first] = w; else if (surn.test(w[1]) && !surn.test(w[0])) [first, last] = w; else [last, first] = w; }
  else {
    const pi = w.findIndex((x, i) => i > 0 && patr.test(x));
    if (pi === 2 && w.length === 3) { [last, first, middle] = w; }
    else if (pi === 1 && w.length === 3) { [first, middle, last] = w; }
    else if (surn.test(w[0])) { last = w[0]; first = w[1]; middle = w.slice(2).join(' '); }
    else { first = w[0]; last = w[w.length - 1]; middle = w.slice(1, -1).join(' '); }
  }
  return { first_name: first, last_name: last, middle_name: middle };
}

const label = (text: string, names: string[], maxLen = 120): string => {
  const re = new RegExp(`(?:^|\\n)\\s*(?:${names.join('|')})\\s*[:：—–-]\\s*([^\\n]{1,${maxLen}})`, 'i');
  return re.exec(text)?.[1].trim() ?? '';
};

export function parseBasic(text: string, hint = ''): ResumeFields {
  const out: ResumeFields = { first_name: '', last_name: '', middle_name: '', phone: '', email: '', birthday: null, position: '', company: '', city: '', salary_expect: null, skills: '', chunks: [] };
  if (!text) return out;
  out.email = /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+/.exec(text)?.[0] ?? '';
  for (const m of text.matchAll(/(?:\+?\s?\d[\d\s().-]{7,18}\d)/g)) {
    const d = m[0].replace(/\D/g, '');
    if (d.length >= 9 && d.length <= 13 && !/^(19|20)\d{6,}$/.test(d)) { out.phone = d.startsWith('998') ? `+${d}` : m[0].trim().replace(/\s+/g, ' '); break; }
  }
  // ФИО: подпись, иначе первая подходящая строка в начале
  const labeled = label(text, ['ФИО', 'Ф\\.И\\.О\\.?', 'Фамилия,? имя,? отчество', 'Имя', 'Full name', 'Name', 'F\\.I\\.Sh\\.?']);
  const lines = text.split('\n').map((l) => l.trim()).filter(Boolean);
  const picked = pickName(lines, labeled, hint), cand = picked.name;
  if (cand) Object.assign(out, splitName(cand));
  // дата рождения
  const bd = /(?:родил(?:ся|ась)|дата рождения|д\.?\s?р\.?|birth(?:day| date)?|tug.ilgan(?: sana)?)[^\d\n]{0,12}(\d{1,2})[.\-/ ](\d{1,2}|[а-я]+)[.\-/ ](\d{4})/i.exec(text);
  if (bd) { const mo = /^\d+$/.test(bd[2]) ? Number(bd[2]) : MONTHS[bd[2].toLowerCase()]; if (mo) out.birthday = validDate(Number(bd[3]), mo, Number(bd[1])); }
  // желаемая должность
  const pos = label(text, ['Желаемая должность', 'Должность', 'Позиция', 'Вакансия', 'Position', 'Desired position', 'Objective', 'Lavozim', 'Kasb'], 100);
  if (pos && !BAD_POSITION.test(pos.trim())) out.position = pos;
  else {
    const i = picked.at >= 0 ? picked.at : cand ? lines.findIndex((l) => l.includes(cand.split(' ')[0])) : -1;
    const next = i >= 0 ? lines[i + 1] : '';
    if (next && next.length <= 80 && !/[@\d]/.test(next) && !BAD_NAME.test(next) && !BAD_POSITION.test(next.trim()) && !isPatrLine(cleanLine(next)) && !/[:：]$/.test(next)) out.position = next;
  }
  out.company = label(text, ['Последнее место работы', 'Компания', 'Текущее место работы', 'Company', 'Employer'], 100);
  out.city = label(text, ['Город', 'Проживает', 'Город проживания', 'City', 'Location', 'Shahar'], 60).split(/[,;(]/)[0].trim()
    || CITIES.find((c) => new RegExp(`(^|[^А-Яа-яA-Za-z])${c}([^А-Яа-яA-Za-z]|$)`, 'i').test(text)) || '';
  // зарплата
  const sal = /(?:зарплат\w*|з\/п|оклад|salary|oylik|maosh)[^\d\n]{0,40}(\d[\d\s.,]{2,12}\d)\s*(млн|тыс|k|к|m)?/i.exec(text);
  if (sal) {
    let n = Number(sal[1].replace(/[\s.,]/g, ''));
    const unit = (sal[2] || '').toLowerCase();
    if (unit === 'млн' || unit === 'm') n *= 1_000_000; else if (unit) n *= 1000;
    if (n >= 100 && n < 2_000_000_000) out.salary_expect = n;
  }
  out.skills = label(text, ['Ключевые навыки', 'Навыки', 'Skills', 'Key skills', 'Ko.nikmalar'], 300);
  return out;
}
