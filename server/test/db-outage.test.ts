// Сбой базы: портал не падает от оборванного соединения и дожидается базы при запуске.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { createDb } from './helpers.js';

const base = process.env.TEST_DATABASE_URL || 'postgres://portal:portal@localhost:5432';
process.env.DATABASE_URL = `${base}/portal_test_outage`;
let db: typeof import('../src/db.js'), killer: pg.Client;
before(async () => {
  killer = new pg.Client({ connectionString: `${base}/postgres` });
  await killer.connect();
  await killer.query('DROP DATABASE IF EXISTS portal_test_outage WITH (FORCE)');
  await createDb(killer, 'portal_test_outage');
  db = await import('../src/db.js');
});
after(async () => { await db.pool.end(); await killer.end(); });
const kill = async () => { await killer.query(`SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname='portal_test_outage'`); await new Promise((r) => setTimeout(r, 150)); };

test('оборванные соединения: свободное и занятое — процесс жив, следующий запрос проходит', async () => {
  const { createArizaPool } = await import('../src/arizalar/pool.js');
  const ariza = createArizaPool();
  await Promise.all([db.q('SELECT 1'), ariza.query('SELECT 1')]);
  await kill();   // оба соединения свободны
  assert.equal((await db.q('SELECT 1 AS x')).rows[0].x, 1);
  assert.equal((await ariza.query('SELECT 1 AS x')).rows[0].x, 1);
  // соединение внутри транзакции: наружу выходит ошибка запроса, а не ошибка отката
  await assert.rejects(db.tx(async (c) => { await c.query('SELECT 1'); await kill(); await c.query('SELECT 2'); }), /terminat|not queryable|closed/i);
  assert.equal((await db.q('SELECT 1 AS x')).rows[0].x, 1);
  await ariza.end();
});

test('запуск ждёт поднимающуюся базу, но не ждёт при неверном пароле и не ждёт вечно', async () => {
  const fail = (code: string) => Object.assign(new Error(code), { code });
  let n = 0;
  await db.waitForDb({ pause: 5, ping: async () => { if (++n < 4) throw fail(['57P03', 'ECONNREFUSED', 'ETIMEDOUT'][n - 1]); } });
  assert.equal(n, 4);
  n = 0;
  await assert.rejects(db.waitForDb({ pause: 5, ping: async () => { n++; throw fail('28P01'); } }), /28P01/);
  assert.equal(n, 1);
  await assert.rejects(db.waitForDb({ pause: 5, limit: 40, ping: async () => { throw fail('57P03'); } }), /57P03/);
});

test('команда копирования без места на диске ничего не начинает', async () => {
  const run = (...args: string[]) => new Promise<{ code: number; err: string }>((done) => execFile(process.execPath, ['--import', 'tsx', 'src/arizalar/copy.ts', ...args],
    { cwd: fileURLToPath(new URL('..', import.meta.url)), env: { ...process.env, ARIZALAR_SOURCE_URL: process.env.DATABASE_URL } }, (e, _o, err) => done({ code: Number(e?.code ?? 0), err })));
  const [none, small, enough] = await Promise.all([run('--apply'), run('--apply', '--free=10'), run('--apply', '--free=100000')]);
  assert.equal(none.code, 1); assert.match(none.err, /нужно около \d+ МБ/);
  assert.equal(small.code, 1); assert.match(small.err, /указано 10/);
  assert.match(enough.err, /Копирование отменено/, 'проверку места прошла, дальше остановилась на пустой базе');
});
