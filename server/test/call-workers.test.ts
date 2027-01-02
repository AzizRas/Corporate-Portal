// Распознавание звонков на офисных компьютерах: ключи, выдача звонка, аренда, повтор после сбоя, приём текста, доступ.
import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { createHash, generateKeyPairSync, sign } from 'node:crypto';
import pg from 'pg';
import { createDb } from './helpers.js';

const base = process.env.TEST_DATABASE_URL || 'postgres://portal:portal@localhost:5432';
process.env.DATABASE_URL = `${base}/portal_test_call_workers`;
process.env.ADMIN_PASSWORD = 'admin-test-1';
process.env.UPLOAD_DIR = '/tmp/portal-test-uploads-call-workers';
const signer = generateKeyPairSync('ed25519');
process.env.CALL_WORKER_PUBKEY = signer.publicKey.export({ type: 'spki', format: 'der' }).subarray(-32).toString('hex');
for (const k of Object.keys(process.env)) if (k.startsWith('ONPBX_')) delete process.env[k];
Object.assign(process.env, { ONPBX_AAA_KEY: 'secret-a', ONPBX_AAA_DOMAIN: 'a.test', ONPBX_BBB_KEY: 'secret-b', ONPBX_BBB_DOMAIN: 'b.test' });

let app: any, pool: pg.Pool, T: any, adm: any, emp: any;
/** Ответ АТС на поиск записи: по умолчанию ссылка есть. */
let ats: (domain: string, uuid: string) => any;
const realFetch = globalThis.fetch;
const login = async (l: string, p: string) => { const r = await app.inject({ method: 'POST', url: '/api/login', payload: { login: l, password: p } }); assert.equal(r.statusCode, 200); return Object.fromEntries(r.cookies.map((c: any) => [c.name, c.value])); };
const admin = async (method: string, path = '', payload?: any, cookies = adm) => { const r = await app.inject({ method, url: `/api/admin/call-workers${path}`, cookies, ...(payload ? { payload } : {}) }); return { code: r.statusCode, body: r.json() }; };
const pc = async (key: string, path: string, payload: any = {}) => { const r = await app.inject({ method: 'POST', url: `/api/call-worker/${path}`, headers: { authorization: `Bearer ${key}` }, payload }); return { code: r.statusCode, body: r.json() }; };
const newPc = async (name: string) => (await admin('POST', '', { name })).body as { id: number; key: string };
const addCall = (uuid: string, minsAgo: number, talk = 60, brand = 'AAA') => pool.query(`INSERT INTO arizalar.calls VALUES($1,$2,'101',now() - make_interval(mins => $3),$4,false)`, [brand, uuid, minsAgo, talk]);
const row = async (uuid: string) => (await pool.query('SELECT * FROM call_texts WHERE uuid=$1', [uuid])).rows[0];
const done = (lease: string, words: any = [['salom', 0.5, 0.9]]) => ({ lease, words, lang: 'uz', audio_s: 60, work_s: 2.5 });
const due = () => pool.query(`UPDATE call_texts SET run_after=now()`);

before(async () => {
  const c = new pg.Client({ connectionString: `${base}/postgres` });
  await c.connect(); await c.query('DROP DATABASE IF EXISTS portal_test_call_workers WITH (FORCE)'); await createDb(c, 'portal_test_call_workers'); await c.end();
  await (await import('../src/migrate.js')).migrate(false);
  const seed = await import('../src/seed.js');
  await seed.ensureBase();
  app = await (await import('../src/app.js')).buildApp();
  pool = (await import('../src/db.js')).pool;
  T = await import('../src/call-texts.js');
  await seed.createUser({ login: 'oper', name: 'Оператор', roles: ['employee'], password: 'demo12345', position: 'Оператор', code: 'op', dept: 'call' } as any);
  await pool.query('UPDATE users SET must_change_password=false');
  adm = await login('admin', 'admin-test-1'); emp = await login('oper', 'demo12345');
  globalThis.fetch = (async (url: string, o: any) => {
    const [, domain, path] = /onlinepbx\.ru\/([^/]+)\/(.+)$/.exec(String(url))!;
    if (path === 'auth.json') return Response.json({ status: '1', data: { key: 'k', key_id: 'i' } });
    const r = ats(domain, new URLSearchParams(o.body).get('uuid')!);
    return r instanceof Response ? r : Response.json(r);
  }) as any;
});
after(async () => { globalThis.fetch = realFetch; await app.close(); await pool.end(); });
beforeEach(async () => {
  ats = (_d, uuid) => ({ status: '1', data: `https://rec.test/${uuid}.mp3` });
  await pool.query('TRUNCATE call_texts, call_workers, arizalar.calls');
  await pool.query(`INSERT INTO settings(key,value) VALUES('call_texts',jsonb_build_object('on',true,'since',now() - interval '1 day')) ON CONFLICT (key) DO UPDATE SET value=EXCLUDED.value`);
});

test('управление — только администратору; ключ показывается один раз и в базе не хранится', async () => {
  for (const [m, p, b] of [['GET', ''], ['POST', '', { name: 'x' }], ['DELETE', '/1'], ['PUT', '/1/seat', { seat_id: 1 }], ['PUT', '/settings', { on: true }], ['POST', '/retry'], ['GET', '/release'], ['POST', '/release', {}]] as any[]) assert.equal((await admin(m, p, b, emp)).code, 403, `${m} ${p}`);
  assert.equal((await admin('POST', '', { name: '  ' })).code, 400);
  const w = await newPc('Офис 1');
  assert.match(w.key, /^vw_[\w-]{43}$/);
  assert.ok(!JSON.stringify((await admin('GET')).body).includes(w.key));
  assert.ok(!JSON.stringify((await pool.query('SELECT * FROM call_workers')).rows).includes(w.key));
  assert.ok(!JSON.stringify((await pool.query('SELECT * FROM audit_log')).rows).includes(w.key));
});

test('компьютер на столе: имя по месту, занятый стол, перестановка, обмен местами, освобождение после отключения', async () => {
  const seats = (await admin('GET')).body.seats, id = (room: number, no: number) => seats.find((s: any) => s.room === room && s.no === no).id;
  assert.equal(seats.length, 32);
  const at = async () => Object.fromEntries((await admin('GET')).body.workers.map((w: any) => [w.id, [w.seat_id, w.name]]));
  const a = (await admin('POST', '', { seat_id: id(1, 2) })).body, b = (await admin('POST', '', { seat_id: id(2, 5) })).body, c = await newPc('Склад');
  assert.deepEqual(await at(), { [a.id]: [id(1, 2), 'Зал 1, место 2'], [b.id]: [id(2, 5), 'Зал 2, место 5'], [c.id]: [null, 'Склад'] });
  assert.equal((await admin('POST', '', { seat_id: id(1, 2) })).code, 409);
  assert.equal((await admin('POST', '', { seat_id: 99999 })).code, 404);
  assert.equal((await admin('POST', '', { seat_id: '1' })).code, 400);
  assert.equal((await admin('PUT', `/${a.id}/seat`, { seat_id: id(2, 5) })).code, 200);   // занято — меняются
  assert.deepEqual(await at(), { [a.id]: [id(2, 5), 'Зал 2, место 5'], [b.id]: [id(1, 2), 'Зал 1, место 2'], [c.id]: [null, 'Склад'] });
  await admin('PUT', `/${c.id}/seat`, { seat_id: id(1, 2) });   // у «Склада» стола не было — прежний остаётся без места
  assert.deepEqual(await at(), { [a.id]: [id(2, 5), 'Зал 2, место 5'], [b.id]: [null, 'Зал 1, место 2'], [c.id]: [id(1, 2), 'Зал 1, место 2'] });
  assert.equal((await admin('PUT', `/${a.id}/seat`, {})).code, 400);
  assert.equal((await admin('PUT', '/99999/seat', { seat_id: id(1, 1) })).code, 404);
  await admin('DELETE', `/${c.id}`);
  assert.equal((await admin('PUT', `/${c.id}/seat`, { seat_id: id(1, 1) })).code, 404);
  assert.equal((await admin('POST', '', { seat_id: id(1, 2) })).code, 200);
  assert.equal((await pc(b.key, 'heartbeat')).code, 200);
});

test('без ключа, с чужим и с отозванным ключом работы нет; вход сотрудника ключ не заменяет', async () => {
  const w = await newPc('Офис 1');
  assert.equal((await pc('vw_' + 'x'.repeat(43), 'claim')).code, 401);
  assert.equal((await app.inject({ method: 'POST', url: '/api/call-worker/claim', cookies: adm, payload: {} })).statusCode, 401);
  assert.deepEqual((await pc(w.key, 'heartbeat', { version: '0.2.0' })).body, { ok: true, name: 'Офис 1' });
  assert.equal((await admin('GET')).body.workers[0].online, true);
  assert.equal((await admin('DELETE', `/${w.id}`)).code, 200);
  assert.equal((await pc(w.key, 'heartbeat')).code, 401);
  assert.equal((await admin('DELETE', `/${w.id}`)).code, 404);
});

test('в очередь идут только звонки с разговором, после включения и по подключённым АТС; повтор не дублирует', async () => {
  await addCall('ok', 5); await addCall('missed', 5, 0); await addCall('old', 60 * 48); await addCall('alien', 5, 60, 'ZZZ');
  assert.equal(await T.enqueueCalls(['AAA', 'BBB']), 1);
  assert.equal(await T.enqueueCalls(['AAA', 'BBB']), 0);
  assert.equal((await row('ok')).status, 'queued');
});

test('выключено: новые звонки не ставятся и не выдаются, включение возвращает работу', async () => {
  const w = await newPc('Офис 1');
  await addCall('a', 5); await T.enqueueCalls(['AAA']);
  await admin('PUT', '/settings', { on: false });
  await addCall('b', 4);
  assert.equal(await T.enqueueCalls(['AAA']), 0);
  assert.equal((await pc(w.key, 'claim')).body.job, null);
  assert.equal((await admin('PUT', '/settings', { on: true })).code, 200);
  assert.equal((await admin('GET')).body.queue.queued, 2);
  assert.equal((await pc(w.key, 'claim')).body.job.uuid, 'a');
});

test('путь звонка: выдача со ссылкой, текст сохранён, повтор ответа безвреден; ключа АТС в ответе нет', async () => {
  const w = await newPc('Офис 1');
  await addCall('second', 5); await addCall('first', 9); await T.enqueueCalls(['AAA']);
  const r = await pc(w.key, 'claim', { version: '0.2.0' }), job = r.body.job;
  assert.equal(job.uuid, 'first'); assert.equal(job.audio, 'https://rec.test/first.mp3');
  assert.ok(!JSON.stringify(r.body).includes('secret'));
  assert.equal((await admin('GET')).body.workers[0].working, true);
  for (let i = 0; i < 2; i++) assert.equal((await pc(w.key, 'complete', done(job.lease))).code, 200);
  const t = await row('first');
  assert.equal(t.status, 'done'); assert.deepEqual(t.words, [['salom', 0.5, 0.9]]);
  const o = (await admin('GET')).body;
  assert.equal(o.workers[0].done_today, 1); assert.equal(o.today.n, 1); assert.equal(o.queue.queued, 1); assert.equal(o.workers[0].version, '0.2.0');
});

test('неверный ответ не принимается', async () => {
  const w = await newPc('Офис 1');
  await addCall('a', 5); await T.enqueueCalls(['AAA']);
  const { lease } = (await pc(w.key, 'claim')).body.job;
  for (const words of ['x', [['a', 1]], [['a', 2, 1]], [['a', -1, 1]], [['', 0, 1]], [['a\0', 0, 1]], [[1, 0, 1]]]) assert.equal((await pc(w.key, 'complete', done(lease, words))).code, 400, JSON.stringify(words));
  assert.equal((await pc(w.key, 'complete', { ...done(lease), lang: 'uzbek' })).code, 400);
  assert.equal((await pc(w.key, 'complete', done('нет'))).code, 400);
  assert.equal((await row('a')).status, 'running');
  assert.equal((await pc(w.key, 'complete', done(lease, []))).code, 200, 'тишина — тоже результат');
});

test('два компьютера не получают один звонок', async () => {
  const ws = [await newPc('1'), await newPc('2'), await newPc('3')];
  await addCall('a', 5); await addCall('b', 4); await T.enqueueCalls(['AAA']);
  const got = (await Promise.all(ws.map((w) => pc(w.key, 'claim')))).map((r) => r.body.job?.uuid ?? null);
  assert.deepEqual(got.filter(Boolean).sort(), ['a', 'b']);
});

test('компьютер пропал: звонок достаётся другому, опоздавший ответ не перезаписывает; после трёх раз — ошибка и ручной повтор', async () => {
  const [w1, w2] = [await newPc('1'), await newPc('2')];
  const expire = () => pool.query(`UPDATE call_texts SET lease_until=now() - interval '1 second' WHERE status='running'`);
  await addCall('a', 5); await T.enqueueCalls(['AAA']);
  const j1 = (await pc(w1.key, 'claim')).body.job;
  assert.equal((await pc(w2.key, 'claim')).body.job, null);
  await expire();
  const j2 = (await pc(w2.key, 'claim')).body.job;
  assert.equal(j2.uuid, 'a');
  assert.equal((await pc(w1.key, 'complete', done(j1.lease))).code, 409);
  assert.equal((await pc(w1.key, 'heartbeat', { lease: j1.lease })).code, 409);
  assert.equal((await pc(w1.key, 'complete', done(j2.lease))).code, 409, 'чужая аренда');
  await expire();
  assert.equal((await pc(w1.key, 'claim')).body.job.uuid, 'a');
  await expire();
  assert.equal((await pc(w1.key, 'claim')).body.job, null, 'четвёртой попытки нет');
  await T.enqueueCalls(['AAA']);
  assert.equal((await row('a')).status, 'failed');
  assert.equal((await admin('GET')).body.failed.total, 1);
  assert.equal((await admin('POST', '/retry')).body.n, 1);
  assert.equal((await pc(w1.key, 'claim')).body.job.uuid, 'a');
});

test('аренда истекла, но звонок ещё ничей: поздний ответ (не было интернета) принимается; heartbeat продлевает аренду', async () => {
  const w = await newPc('1');
  await addCall('a', 5); await T.enqueueCalls(['AAA']);
  const { lease } = (await pc(w.key, 'claim')).body.job;
  await pool.query(`UPDATE call_texts SET lease_until=now() + interval '5 seconds'`);
  assert.equal((await pc(w.key, 'heartbeat', { lease })).code, 200);
  assert.ok((await row('a')).lease_until.getTime() > Date.now() + 30_000);   // программа с сигналами: срок 40 секунд
  await pool.query(`UPDATE call_texts SET lease_until=now() - interval '1 hour'`);
  assert.equal((await pc(w.key, 'complete', done(lease))).code, 200);
});

test('ошибка на компьютере: повтор с паузой, на третий раз — в ошибки', async () => {
  const w = await newPc('1');
  await addCall('a', 5); await T.enqueueCalls(['AAA']);
  for (let i = 1; i <= 3; i++) {
    const { lease } = (await pc(w.key, 'claim')).body.job;
    assert.equal((await pc(w.key, 'failed', { lease, error: 'mp3 buzilgan' })).code, 200);
    assert.equal((await pc(w.key, 'claim')).body.job, null, 'сразу не выдаётся');
    assert.equal((await row('a')).status, i < 3 ? 'queued' : 'failed');
    await due();
  }
  assert.equal((await row('a')).error, 'mp3 buzilgan');
});

test('нет записи в АТС — берётся следующий звонок; АТС не отвечает — попытки не тратятся, другой бренд работает', async () => {
  const w = await newPc('1');
  await addCall('norec', 9); await addCall('good', 5); await T.enqueueCalls(['AAA']);
  ats = (_d, u) => (u === 'norec' ? { status: '0' } : { status: '1', data: `https://rec.test/${u}.mp3` });
  assert.equal((await pc(w.key, 'claim')).body.job.uuid, 'good');
  assert.deepEqual([(await row('norec')).error, (await row('norec')).attempts], ['no_recording', 1]);

  await pool.query('TRUNCATE call_texts, arizalar.calls');
  await addCall('a1', 9); await addCall('b1', 5, 60, 'BBB'); await T.enqueueCalls(['AAA', 'BBB']);
  ats = (d, u) => (d === 'a.test' ? new Response('', { status: 502 }) : { status: '1', data: `https://rec.test/${u}.mp3` });
  assert.equal((await pc(w.key, 'claim')).body.job.uuid, 'b1');
  assert.deepEqual([(await row('a1')).status, (await row('a1')).attempts, (await row('a1')).error], ['queued', 0, 'ats']);
});

test('ключ отозвали посреди работы: звонок сразу свободен, попытка не засчитана', async () => {
  const [w1, w2] = [await newPc('1'), await newPc('2')];
  await addCall('a', 5); await T.enqueueCalls(['AAA']);
  await pc(w1.key, 'claim');
  await admin('DELETE', `/${w1.id}`);
  assert.equal((await row('a')).attempts, 0);
  assert.equal((await pc(w2.key, 'claim')).body.job.uuid, 'a');
});

test('открытый контролёром звонок выдаётся первым; звонок до включения ставится в очередь; готовый текст приходит сразу', async () => {
  const w = await newPc('Офис 1');
  const want = async (uuid: string, cookies = adm, brand = 'AAA') => { const r = await app.inject({ method: 'POST', url: `/api/quality/calls/${brand}/${uuid}/text`, cookies, payload: {} }); return { code: r.statusCode, text: r.json().text }; };
  await addCall('first', 30); await addCall('second', 20); await addCall('third', 10); await addCall('old', 60 * 48); await addCall('missed', 5, 0);
  await T.enqueueCalls(['AAA']);
  assert.equal((await want('third', emp)).code, 403);
  assert.equal((await want('third')).text.status, 'queued');
  const mark = (await row('third')).wanted_at;
  await want('third'); assert.deepEqual((await row('third')).wanted_at, mark, 'частый опрос базу не переписывает');
  assert.equal((await want('old')).text.status, 'queued');
  assert.equal((await want('missed')).text, null); assert.equal((await want('nope')).text, null);
  const order: string[] = [];
  for (let i = 0; i < 4; i++) { const j = (await pc(w.key, 'claim')).body.job; order.push(j.uuid); await pc(w.key, 'complete', done(j.lease)); }
  assert.deepEqual(order, ['old', 'third', 'first', 'second'], 'последний открытый — первым, остальные по времени');
  const t = (await want('third')).text;
  assert.equal(t.status, 'done'); assert.deepEqual(t.words, [['salom', 0.5, 0.9]]);
  await admin('PUT', '/settings', { on: false }); await addCall('late', 60 * 50);
  assert.equal((await want('late')).text, null, 'распознавание выключено — в очередь не ставим');
});

test('страница живая: подключение, работа, перестановка, пропажа связи приходят по SSE — и только администратору', async () => {
  const base = await app.listen({ port: 0, host: '127.0.0.1' });
  const listen = async (cookies: any) => {
    const ctl = new AbortController(), box = { n: 0, hello: false, close: () => ctl.abort() };
    const res = await realFetch(`${base}/api/live`, { headers: { cookie: Object.entries(cookies).map(([k, v]) => `${k}=${v}`).join('; ') }, signal: ctl.signal });
    void (async () => { try { for await (const c of res.body as any) { const s = Buffer.from(c).toString(); if (s.includes('"hello"')) box.hello = true; box.n += s.split('"call_workers"').length - 1; } } catch { /* закрыли */ } })();
    return box;
  };
  const until = async (fn: () => boolean, ms = 4000) => { const t = Date.now(); while (!fn() && Date.now() - t < ms) await new Promise((r) => setTimeout(r, 20)); return fn(); };
  const a = await listen(adm), e = await listen(emp);
  try {
    assert.ok(await until(() => a.hello && e.hello));
    const step = async (what: string, fn: () => Promise<unknown>) => { const n = a.n; await fn(); assert.ok(await until(() => a.n > n), what); await new Promise((r) => setTimeout(r, 60)); };
    let w: any, job: any;
    await step('добавлен', async () => { w = await newPc('A'); });
    await step('вышел на связь', () => pc(w.key, 'heartbeat'));
    const n = a.n; await pc(w.key, 'heartbeat'); await new Promise((r) => setTimeout(r, 150)); assert.equal(a.n, n, 'обычный сигнал страницу не дёргает');
    await addCall('a', 5);
    await step('звонок в очереди', () => T.enqueueCalls(['AAA']));
    await step('взял звонок', async () => { job = (await pc(w.key, 'claim')).body.job; });
    await step('закончил', () => pc(w.key, 'complete', done(job.lease)));
    await step('переставлен', () => admin('PUT', `/${w.id}/seat`, { seat_id: 1 }));
    await step('выключено', () => admin('PUT', '/settings', { on: false }));
    await step('отключён', () => admin('DELETE', `/${w.id}`));
    // сервер перезапускали, таймера нет: его заводит открытая страница, компьютер промолчал почти три минуты
    await step('ещё один', async () => { w = await newPc('B'); });
    await pool.query("UPDATE call_workers SET seen_at=now() - interval '179 seconds' WHERE id=$1", [w.id]);
    assert.equal((await admin('GET')).body.workers[0].online, true);
    await step('пропал со связи', async () => {});
    assert.equal((await admin('GET')).body.workers[0].online, false);
    assert.equal(e.n, 0);
    assert.equal((await pool.query("SELECT count(*)::int n FROM notifications WHERE created_at > now() - interval '1 minute' AND user_id IN (SELECT id FROM users WHERE login='admin')")).rows[0].n, 0);
  } finally { a.close(); e.close(); }
});

test('компьютер выключился посреди работы: срок по длине разговора, свободный заходит чаще и забирает звонок; после перезагрузки прежний звонок свободен сразу', async () => {
  const a = await newPc('A'), b = await newPc('B');
  const left = async (u: string) => Number((await pool.query('SELECT extract(epoch FROM lease_until - now()) s FROM call_texts WHERE uuid=$1', [u])).rows[0].s);
  await addCall('short', 9, 180); await T.enqueueCalls(['AAA']);
  assert.equal((await pc(a.key, 'claim')).body.job.uuid, 'short');
  assert.ok(Math.abs(await left('short') - 96) < 5);
  assert.deepEqual((await pc(b.key, 'claim')).body, { job: null, wait: 15 });
  await pool.query("UPDATE call_texts SET lease_until=now() - interval '1 second'");   // A молчит, срок вышел
  const j = (await pc(b.key, 'claim')).body.job;
  assert.equal(j.uuid, 'short');
  assert.equal((await pc(b.key, 'complete', done(j.lease))).code, 200);
  assert.deepEqual((await pc(b.key, 'claim')).body, { job: null, wait: 60 });
  await addCall('long', 5, 7200); await T.enqueueCalls(['AAA']);
  const old = (await pc(a.key, 'claim')).body.job;
  assert.ok(Math.abs(await left('long') - 600) < 5);
  const again = (await pc(a.key, 'claim')).body.job;   // A перезагрузили
  assert.equal(again.uuid, 'long'); assert.notEqual(again.lease, old.lease);
  assert.equal((await pc(a.key, 'complete', done(old.lease))).code, 409);
  await pc(a.key, 'claim'); assert.equal((await row('long')).attempts, 3);
  assert.equal((await pc(a.key, 'claim')).body.job, null);   // три раза бросил — в ошибки, а не по кругу
  assert.deepEqual([(await row('long')).status, (await row('long')).error], ['failed', 'lost']);
});

test('программа с сигналами: срок 40 секунд, выключаясь возвращает звонок сразу и без потери попытки', async () => {
  const a = await newPc('A'), b = await newPc('B');
  await addCall('a', 5, 3600); await T.enqueueCalls(['AAA']);
  const j = (await pc(a.key, 'claim', { beat: true, version: '0.3.0' })).body.job;
  const s = Number((await pool.query('SELECT extract(epoch FROM lease_until - now()) s FROM call_texts')).rows[0].s);
  assert.ok(s > 30 && s <= 40, String(s));
  assert.equal((await pc(b.key, 'release', { lease: j.lease })).code, 409);   // чужой звонок не вернуть
  assert.equal((await pc(a.key, 'release', { lease: j.lease })).code, 200);
  assert.deepEqual([(await row('a')).status, (await row('a')).attempts], ['queued', 0]);
  assert.equal((await pc(b.key, 'claim', { beat: true, version: '0.3.0' })).body.job.uuid, 'a');
  assert.equal((await pc(a.key, 'heartbeat', { lease: j.lease })).code, 409);
  assert.equal((await pc(a.key, 'complete', done(j.lease))).code, 409);
});

test('обновление программы: только подписанный файл, не старее прежнего; старым версиям и отказавшимся не предлагается', async () => {
  const pack = (exe: string, v: string, key = signer.privateKey) => Buffer.concat([Buffer.from(exe), Buffer.from('VWSIGN1\0'), Buffer.from(v.padEnd(16, '\0')), sign(null, Buffer.from(`VoiceWorker\n${v}\n${createHash('sha256').update(exe).digest('hex')}`), key)]);
  const up = async (f: Buffer, cookies = adm) => { const b = 'XBOUNDX'; const r = await app.inject({ method: 'POST', url: '/api/admin/call-workers/release', cookies, headers: { 'content-type': `multipart/form-data; boundary=${b}` }, payload: Buffer.concat([Buffer.from(`--${b}\r\nContent-Disposition: form-data; name="file"; filename="x.exe"\r\nContent-Type: application/octet-stream\r\n\r\n`), f, Buffer.from(`\r\n--${b}--\r\n`)]) }); return [r.statusCode, r.json().error ?? r.json().version]; };
  const w = await newPc('A'), ask = async (o: any) => (await pc(w.key, 'claim', { beat: true, ...o })).body.update;
  const load = (key: string) => app.inject({ method: 'GET', url: '/api/call-worker/update', headers: { authorization: `Bearer ${key}` } });
  assert.equal((await load(w.key)).statusCode, 404);
  assert.equal(await ask({ version: '0.3.0' }), undefined);
  const broken = pack('MZ1', '0.4.0'); broken[0] ^= 1;
  for (const f of [Buffer.from('MZ'), broken, pack('MZ1', '0.4.0', generateKeyPairSync('ed25519').privateKey)]) assert.deepEqual(await up(f), [400, 'signature']);
  const good = pack('MZ1', '0.4.0');
  assert.equal((await up(good, emp))[0], 403);
  assert.deepEqual(await up(good), [200, '0.4.0']);
  assert.deepEqual(await up(pack('MZ0', '0.3.9')), [409, 'old']);
  assert.equal((await admin('GET')).body.release.version, '0.4.0');
  assert.equal(await ask({ version: '0.3.0' }), '0.4.0');
  assert.equal(await ask({ version: '0.4.0' }), undefined);
  assert.equal(await ask({ version: '0.10.0' }), undefined);
  assert.equal(await ask({ version: '0.3.0', skip: '0.4.0' }), undefined);
  assert.equal((await pc(w.key, 'claim', { version: '0.2.0' })).body.update, undefined);   // 0.2 обновляться не умеет
  assert.ok((await load(w.key)).rawPayload.equals(good));
  assert.equal((await load('vw_' + 'a'.repeat(43))).statusCode, 401);
});
