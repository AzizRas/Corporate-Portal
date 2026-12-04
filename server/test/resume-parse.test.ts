// Чтение резюме без базы: текст из docx/rtf/pdf, ФИО (в том числе узбекское отчество), разделы, фото для аватара.
// Запуск: npx tsx --test test/resume-parse.test.ts
import { test } from 'node:test';
import assert from 'node:assert/strict';
import zlib from 'node:zlib';
import PDFDocument from 'pdfkit';
import { extractText, extractResumePhoto } from '../src/modules/hire-parse.js';
import { parseResume } from '../src/modules/hire-profile.js';

/** zip без сжатия (как docx) из пар «имя → содержимое». */
function zip(files: Record<string, string | Buffer>): Buffer {
  const parts: Buffer[] = [], dir: Buffer[] = [];
  let off = 0;
  for (const [name, body] of Object.entries(files)) {
    const data = Buffer.isBuffer(body) ? body : Buffer.from(body), n = Buffer.from(name), crc = zlib.crc32(data);
    const lh = Buffer.alloc(30); lh.writeUInt32LE(0x04034b50, 0); lh.writeUInt32LE(crc, 14); lh.writeUInt32LE(data.length, 18); lh.writeUInt32LE(data.length, 22); lh.writeUInt16LE(n.length, 26);
    const ch = Buffer.alloc(46); ch.writeUInt32LE(0x02014b50, 0); ch.writeUInt32LE(crc, 16); ch.writeUInt32LE(data.length, 20); ch.writeUInt32LE(data.length, 24); ch.writeUInt16LE(n.length, 28); ch.writeUInt32LE(off, 42);
    parts.push(lh, n, data); dir.push(ch, n); off += 30 + n.length + data.length;
  }
  const cd = Buffer.concat(dir), end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(dir.length / 2, 8); end.writeUInt16LE(dir.length / 2, 10); end.writeUInt32LE(cd.length, 12); end.writeUInt32LE(off, 16);
  return Buffer.concat([...parts, cd, end]);
}
/** PNG RGB: «фото» — шум и градиент (много оттенков), «логотип» — два плоских цвета. */
function png(w: number, h: number, px: (x: number, y: number) => [number, number, number]): Buffer {
  const raw = Buffer.alloc(h * (w * 3 + 1));
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) raw.set(px(x, y), y * (w * 3 + 1) + 1 + x * 3);
  const chunk = (t: string, d: Buffer) => { const b = Buffer.alloc(12 + d.length); b.writeUInt32BE(d.length, 0); b.write(t, 4, 'latin1'); d.copy(b, 8); b.writeUInt32BE(zlib.crc32(b.subarray(4, 8 + d.length)), 8 + d.length); return b; };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2;
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}
let seed = 7;
const rnd = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) % 40) - 20;
const PHOTO = png(240, 300, (x, y) => [150 + rnd() + (y >> 3), 110 + rnd() + (x >> 3), 90 + rnd()]);
const LOGO = png(200, 200, (x, y) => (x > 40 && x < 160 && y > 40 && y < 160 ? [220, 30, 30] : [255, 255, 255]));

const W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"';
const p = (t: string) => `<w:p><w:r><w:t xml:space="preserve">${t}</w:t></w:r></w:p>`;
const docx = (body: string, extra: Record<string, string | Buffer> = {}) => zip({
  '[Content_Types].xml': '<Types/>',
  'word/document.xml': `<w:document ${W}><w:body>${body}</w:body></w:document>`, ...extra,
});

test('docx: колонтитул, надпись без дубля, таблица «подпись — значение», список; ФИО с узбекским отчеством на второй строке', async () => {
  const body = [
    p('Навыки'), p('Python, Django, PostgreSQL'), p('Docker, Linux, Git'),
    p('Даминов Мадаминбек'), p('Равшанбек угли'),
    // надпись: Word кладёт текст дважды (основной и запасной вариант) — берём один раз
    `<w:p><w:r><mc:AlternateContent><mc:Choice><w:txbxContent>${p('Желаемая должность: Python-разработчик')}</w:txbxContent></mc:Choice><mc:Fallback><w:txbxContent>${p('Желаемая должность: Python-разработчик')}</w:txbxContent></mc:Fallback></mc:AlternateContent></w:r></w:p>`,
    `<w:tbl><w:tr><w:tc>${p('Город')}</w:tc><w:tc>${p('Ташкент')}</w:tc></w:tr></w:tbl>`,
    `<w:p><w:pPr><w:numPr><w:ilvl w:val="0"/></w:numPr></w:pPr><w:r><w:t>Опыт с Celery</w:t></w:r></w:p>`,
    `<w:p><w:del w:id="1"><w:r><w:delText>удалённый текст</w:delText></w:r></w:del><w:r><w:t>Образование</w:t></w:r></w:p>`,
    p('Ташкентский университет информационных технологий, 2020'),
  ].join('');
  const b = docx(body, { 'word/header1.xml': `<w:hdr ${W}>${p('Телефон: +998 90 949 99 08')}</w:hdr>` });
  const { kind, text } = await extractText(b);
  assert.equal(kind, 'docx');
  assert.match(text, /^Телефон: \+998 90 949 99 08/);
  assert.equal(text.match(/Желаемая должность/g)?.length, 1);
  assert.match(text, /Город — Ташкент/);
  assert.match(text, /• Опыт с Celery/);
  assert.doesNotMatch(text, /удалённый/);
  const r = parseResume(text);
  assert.deepEqual([r.last_name, r.first_name, r.middle_name], ['Даминов', 'Мадаминбек', 'Равшанбек угли']);
  assert.equal(r.position, 'Python-разработчик');
  assert.equal(r.city, 'Ташкент');
  assert.equal(r.profile.education[0]?.institution, 'Ташкентский университет информационных технологий, 2020');
});

test('docx: фото среди логотипов выбирается, без фото — пусто (логотип не становится аватаром)', async () => {
  const withPhoto = await extractResumePhoto(docx(p('Иванов Иван'), { 'word/media/image1.png': LOGO, 'word/media/image2.png': PHOTO }));
  assert.ok(withPhoto && withPhoto.mime === 'image/png' && withPhoto.data.equals(PHOTO));
  assert.equal(await extractResumePhoto(docx(p('Иванов Иван'), { 'word/media/image1.png': LOGO })), null);
});

test('rtf: кириллица в cp1251 и \\u с запасным символом, таблица, фото из \\pict', async () => {
  const rtf = '{\\rtf1\\ansi\\ansicpg1251{\\fonttbl{\\f0\\fswiss\\fcharset204 Arial;}}{\\*\\generator X;}\\f0 ' +
    "\\'c8\\'e2\\'e0\\'ed\\'ee\\'e2 \\'c8\\'e2\\'e0\\'ed\\par " +
    '\\uc1\\u1055\\\'cf\\u1088\\\'f0\\u1086\\\'ee\\u1075\\\'e3\\u1088\\\'f0\\u1072\\\'e0\\u1084\\\'ec\\u1084\\\'ec\\u1080\\\'e8\\u1089\\\'f1\\u1090\\\'f2\\par ' +
    "\\'d2\\'e5\\'eb\\'e5\\'f4\\'ee\\'ed: +998 90 111 22 33\\cell \\row " +
    `{\\*\\shppict{\\pict\\pngblip\\picw240\\pich300 ${PHOTO.toString('hex')}}}}`;
  const { kind, text } = await extractText(Buffer.from(rtf, 'latin1'));
  assert.equal(kind, 'rtf');
  assert.equal(text, 'Иванов Иван\nПрограммист\nТелефон: +998 90 111 22 33');
  const r = parseResume(text);
  assert.deepEqual([r.last_name, r.first_name, r.position], ['Иванов', 'Иван', 'Программист']);
  assert.ok((await extractResumePhoto(Buffer.from(rtf, 'latin1')))?.data.equals(PHOTO));
});

test('pdf: слова не слипаются, фото со страницы, перенос e-mail склеен', async () => {
  const pdf = await new Promise<Buffer>((ok) => {
    const d = new PDFDocument({ size: 'A4', margin: 50 }), parts: Buffer[] = [];
    d.on('data', (c: Buffer) => parts.push(c)); d.on('end', () => ok(Buffer.concat(parts)));
    d.image(PHOTO, 50, 50, { width: 96 });
    d.fontSize(18).text('Daminov', 170, 60, { continued: false }).text('Madaminbek', 250, 60);
    d.fontSize(12).text('Frontend developer', 170, 90).text('Email: madamin.developer@example', 170, 110).text('.com', 170, 124);
    d.end();
  });
  const { text } = await extractText(pdf);
  assert.match(text, /Daminov Madaminbek/);
  assert.match(text, /madamin\.developer@example\.com/);
  const r = parseResume(text, 'Резюме Daminov Madaminbek.pdf');
  assert.deepEqual([r.last_name, r.first_name, r.email], ['Daminov', 'Madaminbek', 'madamin.developer@example.com']);
  const ph = await extractResumePhoto(pdf);
  assert.ok(ph && ph.data.length > 1000);
});

test('ФИО: латиница с o‘g‘li, перечисление технологий — не имя; раздел «Ko‘nikmalar:» в одной строке', () => {
  const r = parseResume(['Docker, Linux, Git', 'Daminov Madaminbek Ravshanbek o‘g‘li', 'Frontend dasturchi', 'Ko‘nikmalar: React, TypeScript', 'Ta’lim', 'TATU, 2021'].join('\n'));
  assert.deepEqual([r.last_name, r.first_name, r.middle_name, r.position], ['Daminov', 'Madaminbek', 'Ravshanbek o‘g‘li', 'Frontend dasturchi']);
  assert.equal(r.profile.skills[0]?.text, 'React, TypeScript');
  assert.equal(r.profile.education[0]?.institution, 'TATU, 2021');
});
