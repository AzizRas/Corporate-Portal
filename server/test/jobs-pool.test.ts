// Периодические задачи, совпавшие по времени, не должны занимать весь пул: 02.01.2027 портал из-за этого завис через час после старта.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import pg from 'pg';
import { createDb } from './helpers.js';

const base = process.env.TEST_DATABASE_URL || 'postgres://portal:portal@localhost:5432';
process.env.DATABASE_URL = `${base}/portal_test_jobs_pool`;
process.env.DB_POOL_MAX = '5';
let db: typeof import('../src/db.js');
let jobs: typeof import('../src/jobs.js');

before(async () => {
  const c = new pg.Client({ connectionString: `${base}/postgres` });
  await c.connect(); await c.query('DROP DATABASE IF EXISTS portal_test_jobs_pool WITH (FORCE)'); await createDb(c, 'portal_test_jobs_pool'); await c.end();
  db = await import('../src/db.js');
  jobs = await import('../src/jobs.js');
});
after(async () => { await db.pool.end(); });

const within = <T>(p: Promise<T>, ms: number, what: string) => {
  let t: NodeJS.Timeout;
  return Promise.race([p, new Promise<never>((_, no) => { t = setTimeout(() => no(new Error(what)), ms); })]).finally(() => clearTimeout(t));
};

test('задач больше, чем соединений: все выполняются, портал в это время отвечает', async () => {
  let done = 0;
  const all = Promise.all(Array.from({ length: 25 }, (_, i) => jobs.runExclusive(`job${i}`, async () => {
    await new Promise((r) => setTimeout(r, 50));
    await db.q('SELECT 1'); done++;
  })));
  await new Promise((r) => setTimeout(r, 20));
  await within(db.q('SELECT 1'), 5000, 'запрос портала завис');
  assert.deepEqual(await within(all, 10_000, 'задачи заблокировали друг друга'), Array(25).fill(true));
  assert.equal(done, 25);
});

test('блокировку держит другой экземпляр: задача не выполняется, после освобождения выполняется; ошибка блокировку снимает', async () => {
  const other = new pg.Client({ connectionString: process.env.DATABASE_URL });
  await other.connect();
  const held = await new Promise<number>((ok, no) => {
    jobs.runExclusive('shared', async () => ok((await db.q(`SELECT (objid::bigint)::text AS k FROM pg_locks WHERE locktype='advisory' AND granted`)).rows[0].k)).catch(no);
  });
  const key = Number(held) | 0;
  while (!(await other.query('SELECT pg_try_advisory_lock($1) AS ok', [key])).rows[0].ok) await new Promise((r) => setTimeout(r, 20));
  assert.equal(await jobs.runExclusive('shared', async () => assert.fail('не должна выполняться')), false);
  await other.query('SELECT pg_advisory_unlock($1)', [key]); await other.end();
  await assert.rejects(jobs.runExclusive('shared', async () => { throw new Error('сбой'); }), /сбой/);
  assert.equal(await jobs.runExclusive('shared', async () => {}), true);
});
