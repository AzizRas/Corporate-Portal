// Ядро заявок: загрузка файла и правила подсчёта на базе портала, перенос данных дашборда.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import pg from 'pg';
import { strToU8, zipSync } from 'fflate';
import { createDb } from './helpers.js';

const base = process.env.TEST_DATABASE_URL || 'postgres://portal:portal@localhost:5432';
process.env.DATABASE_URL = `${base}/portal_test_ariza_core`;
process.env.PHONE_KEY = 'test-key';
const SOURCE = `${base}/portal_test_ariza_src`;

let spaceNeeded: typeof import('../src/arizalar/copy.js').spaceNeeded, pool: pg.Pool, src: pg.Client, main: pg.Pool, core: any, copy: typeof import('../src/arizalar/copy.js').copyFromDashboard;
before(async () => {
  const c = new pg.Client({ connectionString: `${base}/postgres` });
  await c.connect();
  for (const n of ['portal_test_ariza_core', 'portal_test_ariza_src']) { await c.query(`DROP DATABASE IF EXISTS ${n} WITH (FORCE)`); await createDb(c, n); }
  await c.end();
  await (await import('../src/migrate.js')).migrate(false);
  main = (await import('../src/db.js')).pool;
  pool = (await import('../src/arizalar/pool.js')).createArizaPool();
  core = await import('../src/arizalar/data.js');
  ({ copyFromDashboard: copy, spaceNeeded } = await import('../src/arizalar/copy.js'));
  src = new pg.Client({ connectionString: SOURCE });
  await src.connect();
  await src.query(readFileSync(new URL('./fixtures/arizalar-source.sql', import.meta.url), 'utf8'));
});
after(async () => { await src.end(); await pool.end(); await main.end(); });

const day = (back: number) => new Date(Date.parse(`${core.today()}T00:00:00Z`) - back * 864e5).toISOString().slice(0, 10);
const dmy = (d: string) => d.split('-').reverse().join('.');
const HEAD = ['ID', 'Дата приема', 'Дедлайн', 'Тип', 'Статус', 'Филиал', 'Товар', 'Бренд', 'Модель', 'Клиент', 'Создатель', 'Номер телефона клиента'];
const row = (id: number, status: string) => [id, dmy(day(1)), dmy(day(-2)), 'G1', status, 'Termiz', 'x', 'ZIFFLER', 'm', 'Секретный Клиент', 'c', '+998901112233'];
const ods = (rows: unknown[][]) => Buffer.from(zipSync({ 'content.xml': strToU8(`<office:document-content xmlns:office="o" xmlns:table="t" xmlns:text="x"><table:table>${[HEAD, ...rows].map((r) => `<table:table-row>${r.map((v) => `<table:table-cell><text:p>${v}</text:p></table:table-cell>`).join('')}</table:table-row>`).join('')}</table:table></office:document-content>`) }));
const load = (back: number, rows: unknown[][], apply = true) => core.importFile(pool, 'admin', ods(rows), { apply, day: day(back) });

test('загрузка: открыто вчера + поступило − закрыто − списано = открыто сейчас; проба ничего не пишет', async () => {
  assert.equal((await load(1, [row(1, 'Создано')], false)).open, 1);
  assert.equal((await pool.query('SELECT 1 FROM history')).rowCount, 0);
  assert.equal((await load(1, [row(1, 'Создано'), row(2, 'В Ремонте'), row(3, 'Готов'), row(7, 'Создано')])).baseline, true);
  const r = await load(0, [row(1, 'Готов'), row(2, 'В Ремонте'), row(4, 'Создано'), row(7, 'Списание')]);
  assert.deepEqual([r.incoming, r.closed, r.written, r.open, r.added], [1, 1, 1, 2, 1]);
  const sum = (await core.dashboard(pool, core.today())).cells.reduce((a: any, c: any) => { for (const k of ['carried', 'incoming', 'closed', 'written', 'open']) a[k] += c[k]; return a; }, { carried: 0, incoming: 0, closed: 0, written: 0, open: 0 });
  assert.deepEqual(sum, { carried: 3, incoming: 1, closed: 1, written: 1, open: 2 });
});

test('повторная загрузка того же файла узнаёт заявки: номера сравниваются как строки', async () => {
  const r = await load(0, [row(1, 'Готов'), row(2, 'В Ремонте'), row(4, 'Создано'), row(7, 'Списание')]);
  assert.deepEqual([r.added, r.changed, r.open], [0, 0, 2]);
});

test('клиент не хранится; по телефону заявка находится, без ключа поиск выключен', async () => {
  const dump = JSON.stringify((await pool.query('SELECT * FROM history')).rows);
  assert.ok(!dump.includes('Секретный') && !dump.includes('901112233'));
  assert.equal((await core.estimateByPhone(pool, '90 111-22-33')).total, 5);
  delete process.env.PHONE_KEY;
  try { await assert.rejects(core.estimateByPhone(pool, '901112233'), /PHONE_KEY/); } finally { process.env.PHONE_KEY = 'test-key'; }
});

test('перенос поверх загруженного в портал вручную запрещён', async () => {
  await assert.rejects(copy({ source: SOURCE, apply: true }), /не копированием/);
  await pool.query('TRUNCATE history, imports, filials, request_phones CASCADE');
});

test('перенос: бренды и регионы сходятся по названию, люди — по подтверждению, источник не меняется', async () => {
  // номера брендов и регионов в дашборде другие, чем в портале; бренда Novy в портале нет
  await src.query(`DELETE FROM regions; DELETE FROM brands;
    INSERT INTO managers(id,name) VALUES (5,'Алиев А.');
    INSERT INTO regions(id,name,manager_id) VALUES (70,'Buxoro',5),(71,'Andijon',NULL);
    INSERT INTO brands(id,name) VALUES (90,'ziffler'),(91,'Novy');
    INSERT INTO filials VALUES ('Buxoro 1',70),('Andijon 1',71),('Без региона',NULL);
    INSERT INTO users(id,login,pass_hash,role,manager_id) VALUES (3,'aliev','secret-hash','manager',5);
    INSERT INTO history(request_id,day,received,deadline,kind,status,filial,brand_id) VALUES (9007199254740993,'2026-12-01','2026-11-30','2026-12-03','P0','Создано','Buxoro 1',90),(12,'2026-12-01','2026-11-30','2026-12-03','G1','Готов','Без региона',91);
    INSERT INTO imports(id,day,user_login,total,incoming,closed,open) VALUES (40,'2026-12-01','x',2,0,0,1);
    INSERT INTO request_phones VALUES (12,'\\x00ff');
    INSERT INTO request_parts(id,request_id,name,qty,manager_id,created_by) VALUES (8,12,'плата',1,5,'aliev');
    INSERT INTO leader(token) VALUES ('секретная ссылка')`);
  const dry = await copy({ source: SOURCE });
  assert.equal(dry.applied, false); assert.equal((await pool.query('SELECT 1 FROM history')).rowCount, 0);

  const r = await copy({ source: SOURCE, apply: true });
  assert.deepEqual([r.rows.history, r.day, r.unmatched], [2, '2026-12-01', { managers: ['Алиев А.'], users: ['aliev'] }]);
  const big = (await pool.query(`SELECT h.request_id,b.name AS brand,r.name AS region FROM history h JOIN brands b ON b.id=h.brand_id JOIN filials f ON f.name=h.filial JOIN regions r ON r.id=f.region_id`)).rows;
  assert.deepEqual(big, [{ request_id: '9007199254740993', brand: 'ziffler', region: 'Buxoro' }]);
  assert.equal((await pool.query('SELECT token FROM leader')).rows[0].token, null, 'секретная ссылка не переносится');
  assert.ok(!JSON.stringify((await pool.query('SELECT * FROM source_users')).rows).includes('secret-hash'), 'пароли не переносятся');
  assert.equal((await pool.query('SELECT user_id FROM request_parts')).rows[0].user_id, null);
  assert.ok((await pool.query(`INSERT INTO imports(day,user_login,total,incoming,closed,open) VALUES ('2026-12-01','x',0,0,0,0) RETURNING id`)).rows[0].id > 40, 'счётчик продолжается');

  // администратор подтвердил, кто это: следующая копия привязывает запчасти к сотруднику
  const me = (await main.query(`INSERT INTO users(login,pass_hash,name) VALUES('a.aliev','x','Алиев') RETURNING id`)).rows[0].id;
  await pool.query('UPDATE source_managers SET user_id=$1', [me]);
  await pool.query(`UPDATE leader SET token='ссылка портала'`);
  await copy({ source: SOURCE, apply: true });
  assert.equal((await pool.query('SELECT token FROM leader')).rows[0].token, 'ссылка портала', 'повторная копия не отключает ссылку руководителя');
  assert.equal((await pool.query('SELECT user_id FROM request_parts')).rows[0].user_id, me);
  assert.deepEqual((await src.query('SELECT (SELECT count(*)::int FROM history) AS h,(SELECT count(*)::int FROM users) AS u')).rows[0], { h: 2, u: 1 });
});

test('перенос звонков: повтор пишет только разницу, проба ничего не меняет, место считается по источнику', async () => {
  const calls = async () => (await pool.query(`SELECT uuid,talk,xmin::text AS x FROM calls ORDER BY uuid`)).rows;
  await src.query(`INSERT INTO calls(brand,uuid,ext,started,talk,outbound) SELECT 'ziffler','u'||g,'10',timestamptz '2026-12-01 10:00+05',g,false FROM generate_series(1,3) g`);
  await copy({ source: SOURCE, apply: true });
  const first = await calls();
  assert.deepEqual(first.map((r) => [r.uuid, r.talk]), [['u1', 1], ['u2', 2], ['u3', 3]]);

  await src.query(`DELETE FROM calls WHERE uuid='u1'; UPDATE calls SET talk=20 WHERE uuid='u2'; INSERT INTO calls VALUES ('ziffler','u4','10',now(),4,true)`);
  assert.equal((await copy({ source: SOURCE })).rows.calls, 3);
  assert.deepEqual(await calls(), first, 'проба звонки не трогает');
  await copy({ source: SOURCE, apply: true });
  const second = await calls();
  assert.deepEqual(second.map((r) => [r.uuid, r.talk]), [['u2', 20], ['u3', 3], ['u4', 4]]);
  assert.equal(second[1].x, first[2].x, 'неизменённая строка не переписана');

  const before = await spaceNeeded(SOURCE);
  await src.query(`INSERT INTO calls SELECT 'ziffler','big'||g,'10',now(),1,false FROM generate_series(1,20000) g`);
  const after = await spaceNeeded(SOURCE);
  assert.ok(before >= 256 && after > before + 5, `${before} → ${after}`);
  await src.query(`DELETE FROM calls WHERE uuid LIKE 'big%'`);
});

test('перенос останавливается, если дашборд изменился, и после последней копии', async () => {
  await src.query('ALTER TABLE history ADD COLUMN extra text');
  await assert.rejects(copy({ source: SOURCE, apply: true }), /history изменилась: \+extra/);
  await src.query('ALTER TABLE history DROP COLUMN extra; CREATE TABLE novelty(id int)');
  await assert.rejects(copy({ source: SOURCE, apply: true }), /novelty/);
  await src.query('DROP TABLE novelty');
  await copy({ source: SOURCE, apply: true, final: true });
  await assert.rejects(copy({ source: SOURCE, apply: true }), /Последняя копия уже сделана/);
});
