// Чат, фаза 3: альбомы (несколько файлов одним сообщением), голосовые, перемотка (Range), раздел «Медиа», превью ссылок и защита от SSRF.
// Запуск: npx tsx --test test/chat-media.test.ts (БД portal_test_chatmedia пересоздаётся)
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import pg from 'pg';
import { createDb } from './helpers.js';

const base = process.env.TEST_DATABASE_URL || 'postgres://portal:portal@localhost:5432';
process.env.DATABASE_URL = `${base}/portal_test_chatmedia`;
process.env.ADMIN_PASSWORD = 'admin-test-1';
process.env.UPLOAD_DIR = '/tmp/portal-test-uploads-chatmedia';
let app: Awaited<ReturnType<typeof import('../src/app.js').buildApp>>;
let pool: pg.Pool;

before(async () => {
  const admin = new pg.Client({ connectionString: `${base}/postgres` });
  await admin.connect();
  await admin.query('DROP DATABASE IF EXISTS portal_test_chatmedia WITH (FORCE)');
  await createDb(admin, 'portal_test_chatmedia');
  await admin.end();
  fs.rmSync(process.env.UPLOAD_DIR!, { recursive: true, force: true });
  fs.mkdirSync(process.env.UPLOAD_DIR!, { recursive: true });
  const { migrate } = await import('../src/migrate.js');
  const seed = await import('../src/seed.js');
  await migrate(false);
  await seed.ensureBase();
  await seed.seedDemo();
  app = await (await import('../src/app.js')).buildApp();
  pool = (await import('../src/db.js')).pool;
});
after(async () => { await app.close(); await pool.end(); });

async function login(l: string, p = 'demo12345') {
  const r = await app.inject({ method: 'POST', url: '/api/login', payload: { login: l, password: p } });
  assert.equal(r.statusCode, 200, `вход ${l}`);
  const c = r.cookies[0];
  return { cookies: { [c.name]: c.value } };
}
const get = (who: any, url: string, headers: Record<string, string> = {}) => app.inject({ method: 'GET', url, headers, ...who });
const send = (who: any, method: 'POST', url: string, payload?: unknown) => app.inject({ method, url, payload: payload as any, ...who });
const uid = async (l: string) => (await pool.query(`SELECT id FROM users WHERE login=$1`, [l])).rows[0].id as number;
const form = (files: [string, Buffer][], fields: Record<string, string> = {}) => {
  const b = '----media';
  const parts = Object.entries(fields).map(([k, v]) => Buffer.from(`--${b}\r\nContent-Disposition: form-data; name="${k}"\r\n\r\n${v}\r\n`));
  for (const [name, buf] of files) parts.push(Buffer.from(`--${b}\r\nContent-Disposition: form-data; name="file"; filename="${name}"\r\nContent-Type: application/octet-stream\r\n\r\n`), buf, Buffer.from('\r\n'));
  return { body: Buffer.concat([...parts, Buffer.from(`--${b}--\r\n`)]), headers: { 'content-type': `multipart/form-data; boundary=${b}` } };
};
const up = (who: any, ch: string, files: [string, Buffer][], fields: Record<string, string> = {}) => { const f = form(files, fields); return app.inject({ method: 'POST', url: `/api/chat/${ch}/upload`, body: f.body, headers: f.headers, ...who }); };
const PNG = Buffer.from('89504e470d0a1a0a', 'hex');

let ch = '', op1: any, op2: any;

test('Альбом: несколько файлов одним сообщением, подпись одна; лимиты; пересылка и превью в списке', async () => {
  op1 = await login('op1'); op2 = await login('op2');
  ch = (await send(op1, 'POST', '/api/chat/dm', { user_id: await uid('op2') })).json().channel;
  const r = await up(op1, ch, [['a.png', PNG], ['b.png', PNG], ['отчёт.pdf', Buffer.from('%PDF-1.4')]], { body: 'Фото со смены' });
  assert.equal(r.statusCode, 200, r.body);
  const m = (await get(op2, `/api/chat/${ch}`)).json().messages.at(-1);
  assert.equal(m.body, 'Фото со смены');
  assert.equal(m.files.length, 3); assert.equal(m.file.name, 'a.png', 'первый файл — для старых клиентов');
  const list = (await get(op2, '/api/chat/channels')).json().channels.find((c: any) => c.id === ch);
  assert.equal(list.last_kind, 'album'); assert.equal(list.last_files, 3);
  assert.equal((await up(op1, ch, Array.from({ length: 11 }, (_, i) => [`${i}.png`, PNG] as [string, Buffer]))).statusCode, 413, 'не больше 10 файлов');
  assert.equal((await up(op1, ch, [['ok.png', PNG], ['x.exe', Buffer.from('MZ')]])).statusCode, 415, 'один плохой — отказ целиком');
  // пересылка переносит все файлы
  const g = (await send(op1, 'POST', '/api/chat/groups', { name: 'Альбомы', member_ids: [await uid('op2')] })).json().channel;
  assert.equal((await send(op2, 'POST', '/api/chat/forward', { ids: [m.id], to: g })).statusCode, 200);
  assert.equal((await get(op1, `/api/chat/${g}`)).json().messages.at(-1).files.length, 3);
  // поиск по имени любого файла альбома
  assert.ok((await get(op1, `/api/chat/${ch}/search?q=${encodeURIComponent('отчёт')}`)).json().messages.some((x: any) => x.id === m.id));
});

test('Спойлер: отмечаются только выбранные фото, пересылка сохраняет, документ и PDF не скрываются, в календарь не попадает', async () => {
  const last = async (c: string) => (await get(op2, `/api/chat/${c}`)).json().messages.at(-1);
  const c2 = (await send(op1, 'POST', '/api/chat/groups', { name: 'Спойлеры', member_ids: [await uid('op2')] })).json().channel;
  assert.equal((await up(op1, c2, [['s.png', PNG]], { spoiler: '0' })).statusCode, 200);
  const one = await last(c2);
  assert.equal(one.file.spoiler, true);
  assert.equal((await get(op2, `/api/chat/${c2}/media?type=photo`)).json().items[0].file.spoiler, true);
  const day = new Date(Date.now() + 5 * 3600_000).toISOString().slice(0, 10);
  const cal = (await get(op2, `/api/chat/${c2}/calendar?from=${day}&to=${day}`)).json();
  assert.equal(cal.days[0].photo, null, 'скрытое фото не показываем в календаре');
  await up(op1, c2, [['a.png', PNG], ['b.png', PNG], ['c.pdf', Buffer.from('%PDF-1.4')]], { spoiler: '1,2,x,99' });
  const album = await last(c2);
  assert.deepEqual(album.files.map((f: any) => f.spoiler), [false, true, false]);
  await send(op1, 'POST', '/api/chat/forward', { ids: [album.id], to: c2 });
  assert.deepEqual((await last(c2)).files.map((f: any) => f.spoiler), [false, true, false], 'пересылка сохраняет спойлер');
  await up(op1, c2, [['d.png', PNG]], { spoiler: '0', as_doc: '1' });
  assert.equal((await last(c2)).file.spoiler, false);
});

test('Голосовое: длительность и волна сохраняются, тело пустое; Range для перемотки', async () => {
  const audio = Buffer.from('OggS-voice-bytes-0123456789');
  const r = await up(op1, ch, [['rec.ogg', audio]], { voice: '1', duration_ms: '4200', waveform: '1,5,9,31,12,0' });
  assert.equal(r.statusCode, 200, r.body);
  const m = (await get(op2, `/api/chat/${ch}`)).json().messages.at(-1);
  assert.deepEqual([m.body, m.file.voice, m.file.duration_ms, m.file.waveform, m.file.name], ['', true, 4200, '1,5,9,31,12,0', 'voice.ogg']);
  assert.equal((await get(op2, '/api/chat/channels')).json().channels.find((c: any) => c.id === ch).last_kind, 'voice');
  const bad = await up(op1, ch, [['rec.ogg', audio]], { voice: '1', duration_ms: '1000', waveform: '<script>' });
  assert.equal((await get(op2, `/api/chat/${ch}`)).json().messages.find((x: any) => x.id === bad.json().id).file.waveform, null, 'мусор вместо волны не сохраняется');
  const part = await get(op2, `/api/chat/file/${m.file.id}`, { range: 'bytes=5-9' });
  assert.equal(part.statusCode, 206); assert.equal(part.body, 'voice'); assert.equal(part.headers['content-range'], `bytes 5-9/${audio.length}`);
  assert.equal((await get(op2, `/api/chat/file/${m.file.id}`, { range: 'bytes=500-' })).statusCode, 416);
});

test('Очередь музыки: обычный, обратный и случайный порядок, повтор списка', async () => {
  const { neighbour: n, shuffled } = await import('../../web/src/chat/music.js');
  const ids = [1, 2, 3];
  assert.deepEqual([n(ids, 1, 1, 'normal', 'off', []), n(ids, 3, 1, 'normal', 'off', []), n(ids, 1, -1, 'normal', 'off', [])], [2, null, null]);
  assert.deepEqual([n(ids, 3, 1, 'reverse', 'off', []), n(ids, 1, 1, 'reverse', 'off', []), n(ids, 2, -1, 'reverse', 'off', [])], [2, null, 3]);
  assert.deepEqual([n(ids, 3, 1, 'normal', 'all', []), n(ids, 1, -1, 'normal', 'all', []), n(ids, 1, 1, 'reverse', 'all', [])], [1, 3, 3], 'список замкнут в круг');
  assert.equal(n(ids, 3, 1, 'normal', 'one', []), null, 'повтор одной песни не мешает кнопке «дальше»');
  const mix = shuffled([1, 2, 3, 4, 5], 3);
  assert.equal(mix[0], 3); assert.deepEqual([...mix].sort(), [1, 2, 3, 4, 5]);
  assert.equal(n([1, 2, 3, 4, 5], 3, 1, 'shuffle', 'off', mix), mix[1]); assert.equal(n([1, 2, 3, 4, 5], mix[4], 1, 'shuffle', 'off', mix), null);
  assert.equal(n(ids, 9, 1, 'normal', 'all', []), null);
});

test('Вложения до отправки: тип, размер и число проверяются в браузере по тем же правилам, что на сервере', async () => {
  const { FILE_ACCEPT, takeFiles } = await import('../../web/src/chat/send-media.js');
  const src = fs.readFileSync(new URL('../src/modules/chat.ts', import.meta.url), 'utf8');
  const server = [.../ALLOWED_EXT = new Set\(\[([^\]]+)/.exec(src)![1].matchAll(/'(\w+)'/g)].map((x) => `.${x[1]}`);
  assert.deepEqual(FILE_ACCEPT.split(',').sort(), server.sort());
  const f = (name: string, mb = 1) => ({ name, size: mb * 1024 * 1024 }) as File;
  const names = (r: { ok: File[]; why: string | null; name: string }) => [r.ok.map((x) => x.name), r.why, r.name];
  assert.deepEqual(names(takeFiles([f('a.PDF', 10), f('x.exe'), f('b.png')], [])), [['a.PDF', 'b.png'], 'type', 'x.exe']);
  assert.deepEqual(names(takeFiles([f('big.zip', 10.1)], [])), [[], 'size', 'big.zip']);
  assert.deepEqual(names(takeFiles([f('e.pdf', 9), f('f.txt')], [{ file: f('1.pdf', 32) }])), [['f.txt'], 'size', 'e.pdf']);
  assert.deepEqual(names(takeFiles([f('9.txt'), f('10.txt'), f('11.txt')], Array(8).fill({ file: f('n.txt') }))), [['9.txt', '10.txt'], 'count', '11.txt']);
});

test('Музыка: длительность хранится по порядку файлов, название и исполнитель — из имени', async () => {
  const c3 = (await send(op1, 'POST', '/api/chat/dm', { user_id: await uid('op3') })).json().channel;
  await up(op1, c3, [['a.txt', Buffer.from('x')], ['Jah Khalib - Медина.mp3', Buffer.from('ID3')], ['b.mp3', Buffer.from('ID3')]], { audio_ms: '5000,222000,мусор' });
  const m = (await get(op1, `/api/chat/${c3}`)).json().messages.at(-1);
  assert.deepEqual(m.files.map((f: any) => [f.name, f.voice, f.duration_ms]), [['a.txt', false, null], ['Jah Khalib - Медина.mp3', false, 222000], ['b.mp3', false, null]]);
  const { trackOf } = await import('../../web/src/chat/music.js');
  assert.deepEqual(trackOf('Jah Khalib - Медина.mp3'), { performer: 'Jah Khalib', title: 'Медина' });
  assert.deepEqual(trackOf('Hi-Fi_track.mp3'), { performer: '', title: 'Hi-Fi track' });
  assert.deepEqual(trackOf('.mp3'), { performer: '', title: '.mp3' });
});

test('Удалили пост канала — файлы комментариев к нему тоже стёрты', async () => {
  const chan = (await send(op1, 'POST', '/api/chat/groups', { name: 'Канал с файлами', kind: 'channel', member_ids: [await uid('op2')] })).json().channel;
  const post = (await send(op1, 'POST', `/api/chat/${encodeURIComponent(chan)}`, { body: 'пост' })).json().id;
  const r = await up(op1, encodeURIComponent(chan), [['c.txt', Buffer.from('комментарий')]], { thread_id: String(post) });
  assert.equal(r.statusCode, 200, r.body);
  const p = (await pool.query(`SELECT f.path FROM chat_files f JOIN chat_messages m ON m.id=f.message_id WHERE m.thread_id=$1`, [post])).rows[0].path;
  const full = `${process.env.UPLOAD_DIR}/${p}`;
  assert.equal(fs.existsSync(full), true);
  assert.equal((await send(op1, 'POST', '/api/chat/messages/delete', { ids: [post], scope: 'all' })).statusCode, 200);
  assert.equal(fs.existsSync(full), false);
});

test('Раздел «Медиа»: фото, файлы, голосовые и ссылки по отдельности; чужой чат закрыт', async () => {
  await send(op1, 'POST', `/api/chat/${ch}`, { body: 'Смотри https://example.com/a и www.test.uz.' });
  const kinds = async (t: string) => (await get(op2, `/api/chat/${ch}/media?type=${t}`)).json().items;
  assert.equal((await kinds('photo')).length, 2);
  assert.deepEqual((await kinds('file')).map((x: any) => x.file.name), ['отчёт.pdf']);
  assert.equal((await kinds('voice')).length, 2);
  assert.deepEqual((await kinds('link')).map((x: any) => x.url), ['https://example.com/a', 'https://www.test.uz']);
  assert.equal((await get(op2, `/api/chat/${ch}/media?type=zzz`)).statusCode, 400);
  assert.equal((await get(await login('op3'), `/api/chat/${ch}/media?type=photo`)).statusCode, 403);
  const info = (await get(op2, `/api/chat/${ch}/members`)).json();
  assert.ok(info.media === undefined || info.media.voice >= 0);
});

test('Превью ссылок: SSRF закрыт (локальные, частные, служебные адреса, чужие порты), разбор og-тегов', async () => {
  const { allowedUrl, blockedIp, parseMeta } = await import('../src/link-preview.js');
  for (const ip of ['127.0.0.1', '10.1.2.3', '172.20.0.1', '192.168.1.1', '169.254.169.254', '100.64.0.1', '0.0.0.0', '::1', 'fd00::1', 'fe80::1', '::ffff:127.0.0.1'])
    assert.equal(blockedIp(ip), true, ip);
  assert.equal(blockedIp('93.184.216.34'), false);
  for (const u of ['http://localhost/', 'http://127.0.0.1/', 'http://[::1]/', 'http://169.254.169.254/latest/meta-data', 'https://example.com:8443/', 'ftp://example.com/', 'http://user:pw@example.com/', 'http://db.internal/'])
    assert.equal(allowedUrl(u), null, u);
  assert.ok(allowedUrl('https://example.com/path?x=1'));
  assert.equal((await get(op1, `/api/chat/link-preview?url=${encodeURIComponent('http://127.0.0.1:3999/api/me')}`)).statusCode, 400);
  const meta = parseMeta(`<html><head><title>Запасной</title><meta property="og:title" content="Заголовок &amp; ещё"><meta name="description" content="Описание">
    <meta property="og:image" content="/img.png"><meta property="og:site_name" content="Пример"></head></html>`, new URL('https://example.com/a'));
  assert.deepEqual(meta, { site: 'Пример', title: 'Заголовок & ещё', description: 'Описание', image: 'https://example.com/img.png' });
  assert.equal(parseMeta('<html><body>нет ничего</body></html>', new URL('https://x.uz/')), null);
  assert.equal(parseMeta('<title>T</title><meta property="og:image" content="http://insecure/x.png">', new URL('https://x.uz/'))!.image, null, 'картинки только по https');
});

test('Уменьшенные фото: квадрат и копия для переписки, поворот, кеш на диске, удаление вместе с сообщением, доступ', async () => {
  const sharp = (await import('sharp')).default, dir = process.env.UPLOAD_DIR!;
  const op1 = await login('op1'), op3 = await login('op3');
  const me = (await pool.query(`SELECT id FROM users WHERE login='op1'`)).rows[0].id, op2 = (await pool.query(`SELECT id FROM users WHERE login='op2'`)).rows[0].id;
  const ch = (await app.inject({ method: 'POST', url: '/api/chat/groups', payload: { kind: 'group', name: 'Фото', member_ids: [op2] }, ...op1 })).json().channel;
  const noise = Buffer.alloc(2000 * 1200 * 3); for (let i = 0; i < noise.length; i++) noise[i] = (i * 7919) % 251;
  const big = await sharp(noise, { raw: { width: 2000, height: 1200, channels: 3 } }).withMetadata({ orientation: 6 }).jpeg({ quality: 95 }).toBuffer();
  const add = async (name: string, mime: string, buf: Buffer, inDb = false) => {
    const m = (await pool.query(`INSERT INTO chat_messages(channel,user_id,body) VALUES($1,$2,'') RETURNING id`, [ch, me])).rows[0].id;
    if (!inDb) fs.writeFileSync(`${dir}/${name}`, buf);
    const f = (await pool.query(`INSERT INTO chat_files(message_id,name,mime,size,path,data) VALUES($1,$2,$3,$4,$5,$6) RETURNING id`, [m, name, mime, buf.length, inDb ? '' : name, inDb ? buf : null])).rows[0].id;
    return { m: Number(m), url: `/api/chat/file/${f}` };
  };
  const a = await add('big.jpg', 'image/jpeg', big);
  const size = async (r: any) => { const x = await sharp(r.rawPayload).metadata(); return [r.headers['content-type'], x.width, x.height]; };
  const many = await Promise.all(Array.from({ length: 6 }, () => get(op1, `${a.url}?s=s`)));
  for (const r of many) assert.deepEqual(await size(r), ['image/webp', 320, 320]);
  const m = await get(op1, `${a.url}?s=m`);
  assert.deepEqual(await size(m), ['image/webp', 576, 960], 'повёрнуто по EXIF'); assert.ok(m.rawPayload.length < big.length);
  assert.ok(fs.existsSync(`${dir}/big.jpg.s.webp`) && fs.existsSync(`${dir}/big.jpg.m.webp`));
  assert.equal((await get(op1, a.url)).rawPayload.length, big.length, 'без s — оригинал');
  assert.equal((await get(op3, `${a.url}?s=s`)).statusCode, 404, 'чужому не видно');
  const d = await add('db.jpg', 'image/jpeg', big, true);
  assert.deepEqual(await size(await get(op1, `${d.url}?s=s`)), ['image/webp', 320, 320], 'файл в базе');
  const bad = await add('bad.jpg', 'image/jpeg', Buffer.from('это не картинка'));
  const r = await get(op1, `${bad.url}?s=m`); assert.deepEqual([r.statusCode, r.headers['content-type']], [200, 'image/jpeg'], 'битое фото — как есть');
  const gif = await add('x.gif', 'image/gif', await sharp({ create: { width: 900, height: 900, channels: 3, background: 'red' } }).gif().toBuffer());
  assert.equal((await get(op1, `${gif.url}?s=m`)).headers['content-type'], 'image/gif', 'анимация не теряется');
  const { deleteChatFile } = await import('../src/thumbs.js');
  await deleteChatFile('big.jpg');
  assert.deepEqual(fs.readdirSync(dir).filter((f) => f.startsWith('big.jpg')), [], 'копии удалены с оригиналом');
});

test('Фото: размер и размытая копия сохраняются; ответ на фото несёт миниатюру и автора; у старых фото размер заполняется при показе', async () => {
  const { default: sharp } = await import('sharp');
  const jpg = await sharp({ create: { width: 600, height: 300, channels: 3, background: '#1a8f7a' } }).withMetadata({ orientation: 6 }).jpeg().toBuffer();
  assert.equal((await up(op1, ch, [['ёлка.jpg', jpg]])).statusCode, 200);
  const last = async () => (await get(op2, `/api/chat/${ch}`)).json().messages.at(-1);
  const pic = await last();
  assert.deepEqual([pic.file.w, pic.file.h], [300, 600], 'поворот из EXIF учтён'); assert.match(pic.file.mini, /^data:image\/webp;base64,/); assert.ok(pic.file.mini.length < 1200);
  assert.equal((await send(op2, 'POST', `/api/chat/${ch}`, { body: 'красиво', reply_to: pic.id })).statusCode, 200);
  const ans = await last();
  assert.equal(ans.reply_user_id, await uid('op1')); assert.equal(ans.reply_media.file.id, pic.file.id); assert.equal(ans.reply_media.n, 1); assert.equal(ans.reply_media.sticker, false);
  assert.equal((await send(op2, 'POST', `/api/chat/${ch}`, { body: 'и ещё', reply_to: ans.id })).statusCode, 200);
  assert.equal((await last()).reply_media.file, null, 'ответ на текст — без вложения');
  await pool.query('UPDATE chat_files SET w=NULL,h=NULL,mini=NULL WHERE id=$1', [pic.file.id]);
  assert.equal((await get(op2, `/api/chat/file/${pic.file.id}?s=m`)).statusCode, 200);
  let row: any;
  for (let i = 0; i < 40 && !row?.w; i++) { await new Promise((ok) => setTimeout(ok, 50)); row = (await pool.query('SELECT w,h,mini FROM chat_files WHERE id=$1', [pic.file.id])).rows[0]; }
  assert.equal(row.w * 2, row.h, 'пропорции восстановлены'); assert.ok(row.mini);
});

test('Спойлер: до нажатия отдаётся только размытое пятно; список чатов получает миниатюры (до трёх, без документов)', async () => {
  const { default: sharp } = await import('sharp');
  const jpg = await sharp({ create: { width: 800, height: 400, channels: 3, background: '#a33' } }).jpeg().toBuffer();
  assert.equal((await up(op1, ch, [['1.jpg', jpg], ['2.jpg', jpg], ['3.jpg', jpg], ['4.jpg', jpg]], { spoiler: '0' })).statusCode, 200);
  const row = async () => (await get(op2, '/api/chat/channels')).json().channels.find((c: any) => c.id === ch);
  const th = (await row()).last_thumbs;
  assert.equal(th.length, 3); assert.deepEqual(th.map((x: any) => x.spoiler), [true, false, false]);
  const b = await get(op2, `/api/chat/file/${th[0].id}?s=b`);
  assert.equal(b.statusCode, 200); assert.equal(b.headers['content-type'], 'image/webp');
  const meta = await sharp(b.rawPayload).metadata();
  assert.ok(meta.width! <= 24 && meta.height! <= 24, 'по пятну снимок не разобрать');
  assert.equal((await up(op1, ch, [['план.jpg', jpg]], { as_doc: '1' })).statusCode, 200);
  assert.equal((await row()).last_thumbs, null, 'документ — без миниатюры');
  await send(op1, 'POST', `/api/chat/${ch}`, { body: 'текст' });
  assert.equal((await row()).last_thumbs, null);
  const bad = await up(op1, ch, [['битый.png', PNG]], { spoiler: '0' });
  assert.equal(bad.statusCode, 200);
  assert.equal((await get(op2, `/api/chat/file/${(await row()).last_thumbs[0].id}?s=b`)).statusCode, 404, 'пятно не вышло — оригинал вместо него не отдаём');
});

test('Ответ на часть текста: фрагмент сохраняется, выдуманное и скрытое под спойлер не цитируется; то же у отложенных', async () => {
  const src = (await send(op1, 'POST', `/api/chat/${ch}`, { body: 'Склад **закрыт** до\n15:00, код ||4321|| у охраны' })).json().id;
  const reply = async (reply_quote?: unknown) => { const r = await send(op2, 'POST', `/api/chat/${ch}`, { body: 'понял', reply_to: src, reply_quote }); assert.equal(r.statusCode, 200, r.body); return (await get(op1, `/api/chat/${ch}`)).json().messages.at(-1); };
  let m = await reply('закрыт до 15:00');
  assert.equal(m.reply_quote, 'закрыт до 15:00', 'разметка и переносы не мешают'); assert.equal(m.reply_to, src);
  for (const bad of ['склад открыт', '4321', 'код 4321 у охраны', '   ', { a: 1 }, undefined]) { m = await reply(bad); assert.equal(m.reply_quote, null, String(bad)); assert.equal(m.reply_to, src, 'ответ остаётся обычным'); }
  const at = new Date(Date.now() + 3600_000).toISOString();
  assert.equal((await send(op2, 'POST', `/api/chat/${ch}`, { body: 'позже', reply_to: src, reply_quote: 'у охраны', send_at: at })).statusCode, 200);
  assert.equal((await pool.query(`SELECT reply_quote FROM chat_scheduled WHERE body='позже'`)).rows[0].reply_quote, 'у охраны');
});
