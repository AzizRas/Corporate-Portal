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
