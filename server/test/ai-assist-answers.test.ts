// «Спросить ИИ» отвечает и по «Помощнику оператора»: коды ошибок, неисправности, гарантия; понимает опечатки и смесь языков.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import pg from 'pg';
import { createDb } from './helpers.js';
import { ASKS, FRESH } from '../eval/ai-answers.js';

const base = process.env.TEST_DATABASE_URL || 'postgres://portal:portal@localhost:5432';
process.env.DATABASE_URL = `${base}/portal_test_ai_assist_answers`;
process.env.ADMIN_PASSWORD = 'admin-test-1';
delete process.env.ANTHROPIC_API_KEY; delete process.env.OPENROUTER_API_KEY; delete process.env.EMBED_MODEL;

let app: any, pool: pg.Pool, S: typeof import('../src/assist-search.js'), cookies: Record<string, string>;
const post = async (url: string, payload: any) => (await app.inject({ method: 'POST', url, payload, cookies })).json();
const chat = (text: string, find?: string) => post('/api/search/chat', { messages: [{ role: 'user', content: text }], find });

before(async () => {
  const admin = new pg.Client({ connectionString: `${base}/postgres` });
  await admin.connect();
  await admin.query('DROP DATABASE IF EXISTS portal_test_ai_assist_answers WITH (FORCE)');
  await createDb(admin, 'portal_test_ai_assist_answers');
  await admin.end();
  const { migrate } = await import('../src/migrate.js'), seed = await import('../src/seed.js');
  await migrate(false); await seed.ensureBase(); await seed.seedDemo();
  await (await import('../src/modules/assist.js')).seedAssist(true);
  app = await (await import('../src/app.js')).buildApp();
  pool = (await import('../src/db.js')).pool; S = await import('../src/assist-search.js');
  const r = await app.inject({ method: 'POST', url: '/api/login', payload: { login: 'op1', password: 'demo12345' } });
  cookies = Object.fromEntries(r.cookies.map((c: any) => [c.name, c.value]));
});
after(async () => { await app.close(); await pool.end(); });

test('код ошибки узнаётся в любой записи и не мерещится в обычных фразах', () => {
  const known = new Set(['E3', 'E9', 'E10', 'F5', 'U3', 'P4', 'CL', 'EE', 'EH00']);
  for (const [s, want] of [['e03 ошибка чо делать', 'E03'], ['Е-03', 'E03'], ['ео3 ашибка', 'E03'], ['э3 на стералке', 'E3'], ['ошибка е 10', 'E10'], ['ф5 чиқди', 'F5'], ['xato 3', 'E3'], ['cl xato', 'CL'], ['код ЕЕ', 'EE'], ['п4', 'P4'], ['E003', 'E003']] as const)
    assert.equal(S.codesIn(s, known).codes[0], want, s);
  for (const s of ['с 5 января отпуск', 'в 10 придёт мастер', 'bor de', 'за 3 дня', 'ошибка вышла 3 раза', '14 kun ichida'] as const) assert.deepEqual(S.codesIn(s, known).codes, [], s);
  assert.equal(S.codesIn('f99 ошибка', known).missing, 'F99');
});

test('поиск находит нужный источник без модели — даже с опечатками', async () => {
  const miss: string[] = [], all = [...ASKS, ...FRESH];
  for (const [text, src] of all) {
    const r = await S.searchAssist(text, 'ru');
    if (src === '-' ? !r.missing : !r.docs.some((d) => src.test(d.href))) miss.push(`${text} → ${r.docs.map((d) => d.href).join(' ') || r.missing}`);
  }
  if (miss.length) console.log(miss.join('\n'));
  assert.ok(miss.length <= 2, `не найдено ${miss.length} из ${all.length}:\n${miss.join('\n')}`);
});

test('подсказка модели не подменяет слова человека: чужой код отбрасывается, чужая техника ничего не прячет', async () => {
  assert.equal(S.trustFind('stiralka siqmayapti', 'стиральная машина не отжимает E03'), 'стиральная машина не отжимает');
  assert.equal(S.trustFind('ео3 чиқди', 'ошибка E03'), 'ошибка E03'); assert.equal(S.trustFind('е ноль три', 'ошибка E03'), 'ошибка E03');
  const r = await S.searchAssist('F05 kodi chiqyapti', 'uz', 'F05 xato kir yuvish mashinasi');
  assert.ok(r.docs.some((d) => /codes\/ac/.test(d.href)), 'коды кондиционеров на месте');
});

test('вид техники сужает коды; имена и телефоны сервисных центров в тексты не попадают', async () => {
  const wm = await S.searchAssist('стералка е3', 'ru');
  assert.ok(wm.docs.filter((d) => d.code).length && wm.docs.filter((d) => d.code).every((d) => /codes\/wm/.test(d.href)));
  const fridge = await S.searchAssist('холодильник е3', 'ru');
  assert.ok(fridge.docs.every((d) => !d.code)); assert.equal(fridge.missing, 'E3');
  const sc = (await S.searchAssist('сервисный центр ташкент адрес', 'ru')).docs.filter((d) => /\/sc\//.test(d.href));
  assert.ok(sc.length);
  const people = (await pool.query(`SELECT snapshot->'SC' AS sc FROM assist_releases WHERE active`)).rows[0].sc.flatMap((s: any) => s.people);
  for (const d of sc) for (const p of people) assert.ok(!d.text.includes(p.tel), d.text);
});

test('чат без ИИ отвечает по таблице кодов и даёт ссылку на помощника', async () => {
  const a = await chat('e03 ошибка чо делать');
  assert.equal(a.mode, 'kb'); assert.match(a.answer, /E03/); assert.match(a.sources[0].href, /^#\/assist\/codes\/wmT1A\/E03$/);
  const quick = await post('/api/search/chat/kb', { messages: [{ role: 'user', content: 'халадилник не марозит' }] });
  assert.ok(quick.guide.some((g: any) => /sym\/fridge/.test(g.href)));
  assert.equal((await chat('абракадабра кузявая')).mode, 'none');
});

test('модель ответила текстом вместо JSON: переспрашиваем, а сбой в кэш не попадает', async () => {
  process.env.OPENROUTER_API_KEY = 'test'; process.env.OPENROUTER_MODEL = 'x/y';
  const real = globalThis.fetch; let n = 0, good = true;
  globalThis.fetch = (async (_u: any, o: any) => {
    const ask = String(JSON.parse(o.body).messages.at(-1).content).includes('Фрагменты:');
    const text = !ask ? '{}' : ++n === 1 || !good ? 'Просто текст без ссылок' : JSON.stringify({ answer: 'E04: причина [1].', reply: '', citations: [1], grounded: true });
    return new Response(JSON.stringify({ choices: [{ message: { content: text } }], usage: { cost: 0.001 } }), { status: 200 });
  }) as any;
  try {
    const a = await chat('e04 ошибка чо делать'); assert.equal(a.mode, 'kb'); assert.equal(n, 2);
    good = false; const b = await chat('e05 ошибка чо делать');
    assert.equal(b.mode, 'kb', 'и со второго раза текст — отвечаем строками таблицы'); assert.match(b.answer, /Код E0?5/); assert.equal(b.ai, false);
    assert.equal((await pool.query(`SELECT count(*)::int n FROM ai_cache WHERE response LIKE 'Просто%'`)).rows[0].n, 0);
  } finally { globalThis.fetch = real; delete process.env.OPENROUTER_API_KEY; delete process.env.OPENROUTER_MODEL; }
});

test('ИИ получает строки таблиц и подсказку поиску; новый выпуск помощника сбрасывает готовый ответ', async () => {
  process.env.OPENROUTER_API_KEY = 'test'; process.env.OPENROUTER_MODEL = 'x/y';
  const real = globalThis.fetch, seen: string[] = [];
  globalThis.fetch = (async (_u: any, o: any) => {
    const b = JSON.parse(o.body), user = String(b.messages.at(-1).content); seen.push(user);
    const text = user.includes('Фрагменты:') ? JSON.stringify({ answer: 'Код E03: вода не сливается [1].', reply: '', citations: [1], grounded: true }) : '{}';
    return new Response(JSON.stringify({ choices: [{ message: { content: text } }], usage: { cost: 0.001 } }), { status: 200 });
  }) as any;
  try {
    const ask = () => chat('што за е03', 'стиральная машина ошибка E03');
    const asked = () => seen.filter((s) => s.includes('Фрагменты:')).length;
    assert.equal((await ask()).mode, 'kb');
    assert.match(seen.find((s) => s.includes('Фрагменты:'))!, /без опечаток[^\n]*стиральная машина ошибка E03[\s\S]*\[1\] \(E03/);
    await ask(); assert.equal(asked(), 1, 'второй раз — из кэша');
    await pool.query('UPDATE assist_releases SET active=false');
    await pool.query(`INSERT INTO assist_releases(note,snapshot,active) SELECT 'новый',replace(snapshot::text,'откручивайте фильтр','отвинчивайте фильтр')::jsonb,true FROM assist_releases ORDER BY id LIMIT 1`);
    await ask(); assert.equal(asked(), 2, 'после нового выпуска модель отвечает заново');
  } finally { globalThis.fetch = real; delete process.env.OPENROUTER_API_KEY; delete process.env.OPENROUTER_MODEL; }
});

test('отвечает на языке вопроса, каким бы ни был интерфейс', async () => {
  const say = async (text: string, before: any[] = []) => (await post('/api/search/chat/act', { text, before })).act?.text as string;
  for (const ui of ['ru', 'uz']) {
    await pool.query(`UPDATE users SET lang=$1 WHERE login='op1'`, [ui]);
    assert.match(await say('Sen kimsan?'), /^Men Dariana/, ui);
    assert.match(await say('Кто ты?'), /^Я Dariana/, ui); assert.match(await say('bugun nechanchi sana'), /^Bugun/, ui); assert.match(await say('какой сегодня день'), /^Сегодня/, ui);
    // «said» — исходная фраза: переписанный моделью вопрос язык ответа не меняет
    const ask = async (said: string, content: string) => (await post('/api/search/chat', { said, messages: [{ role: 'user', content }] })).kb.answer as string;
    assert.match(await ask('f99 xatosi nima', 'ошибка f99 что это'), /^Bilimlar bazasida/, ui); assert.match(await ask('чо за ошибка f99', 'f99 xatosi nima'), /^Точного ответа/, ui);
  }
  await pool.query(`UPDATE users SET lang='ru' WHERE login='op1'`);
});
