// Мост «дашборд ↔ портал»: одинаковые данные при работе в обоих, без потерь, дублей и эха.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import pg from 'pg';
import { createDb } from './helpers.js';

const base = process.env.TEST_DATABASE_URL || 'postgres://portal:portal@localhost:5432';
process.env.DATABASE_URL = `${base}/portal_test_ariza_bridge`;
process.env.UPLOAD_DIR = '/tmp/portal-test-uploads-ariza-bridge';
process.env.ARIZALAR_BRIDGE = '1';
const SOURCE = `${base}/portal_test_ariza_bridge_src`;

let d: pg.Client, p: pg.Pool, main: pg.Pool, B: typeof import('../src/arizalar/bridge.js'), N: typeof import('../src/arizalar/notices.js'), photos: any, bridge: any, eta: any, parts: any;
let events: any[] = [], files: Record<string, Buffer> = {};
const JPEG = Buffer.from([0xff, 0xd8, 0xff, 1, 2, 3]), file = (c: string) => `${c.repeat(32)}.jpg`;
const get: any = async (u: URL) => { const b = files[u.pathname.slice(6)]; return new Response(b ? new Uint8Array(b) : null, { status: b ? 200 : 404 }); };
const make = () => new B.Bridge({ source: SOURCE, site: 'https://dash.test', get, notify: async (e) => { events.push(...e); } });
const U: Record<string, number> = {};
before(async () => {
  const c = new pg.Client({ connectionString: `${base}/postgres` });
  await c.connect();
  for (const n of ['portal_test_ariza_bridge', 'portal_test_ariza_bridge_src']) { await c.query(`DROP DATABASE IF EXISTS ${n} WITH (FORCE)`); await createDb(c, n); }
  await c.end();
  await (await import('../src/migrate.js')).migrate(false);
  main = (await import('../src/db.js')).pool;
  p = (await import('../src/arizalar/pool.js')).arizaPool();
  B = await import('../src/arizalar/bridge.js'); N = await import('../src/arizalar/notices.js'); eta = await import('../src/arizalar/eta.js'); parts = await import('../src/arizalar/parts.js');
  photos = (await import('../src/arizalar/photos.js')).photos;
  d = new pg.Client({ connectionString: SOURCE }); await d.connect();
  await d.query(readFileSync(new URL('./fixtures/arizalar-source.sql', import.meta.url), 'utf8'));
  await d.query(`DELETE FROM regions; DELETE FROM brands;
    INSERT INTO managers(id,name) VALUES (5,'Алиев А.'),(6,'Без Портала');
    INSERT INTO regions(id,name,manager_id) VALUES (70,'Buxoro',5),(71,'Andijon',6);
    INSERT INTO brands(id,name) VALUES (90,'Ziffler');
    INSERT INTO filials VALUES ('Buxoro 1',70),('Andijon 1',71);
    INSERT INTO users(id,login,pass_hash,role,manager_id) VALUES (3,'aliev','x','manager',5),(4,'op1','x','operator',NULL),(5,'andijon','x','manager',6);
    INSERT INTO history(request_id,day,received,deadline,kind,status,filial,brand_id) SELECT n,current_date-1,current_date-10,current_date-7,'G1','Создано',CASE WHEN n<15 THEN 'Buxoro 1' ELSE 'Andijon 1' END,90 FROM generate_series(11,20) n;
    INSERT INTO imports(id,day,user_login,total,incoming,closed,open) VALUES (40,current_date-1,'DCRM',10,0,0,10);
    INSERT INTO eta_requests(id,request_id,requested_by) VALUES (1,11,'op1');
    INSERT INTO request_parts(id,request_id,name,qty,manager_id,created_by,status,reason) VALUES (7,12,'плата',1,5,'aliev','notfound','нет');
    INSERT INTO audit(id,user_login,action,details) VALUES (1,'op1','Muddat so‘rovi','a');
    SELECT setval('eta_requests_id_seq',1),setval('request_parts_id_seq',7),setval('audit_id_seq',1)`);
  for (const [login, role] of [['p_aliev', 'manager'], ['p_op', 'operator'], ['p_admin', 'admin'], ['p_new', 'operator']]) {
    U[login] = (await main.query(`INSERT INTO users(login,name,pass_hash) VALUES($1,$2,'x') RETURNING id`, [login, `Имя ${login}`])).rows[0].id;
    await p.query('INSERT INTO access(user_id,role) VALUES($1,$2)', [U[login], role]);
  }
  bridge = make();
});
after(async () => { await bridge?.close(); await d?.end(); await (await import('../src/arizalar/pool.js')).closeArizaPool(); await main.end(); });

const me = (l: string, role: string) => ({ id: U[l], login: `#${U[l]}`, name: `Имя ${l}`, role });
const one = async (c: pg.Client | pg.Pool, sql: string, a: unknown[] = []) => (await c.query(sql, a)).rows[0];
const settle = async () => { for (let i = 0; i < 6; i++) if (!(await bridge.run())) return; assert.fail('обмен не успокаивается: эхо между сторонами'); };
/** Обе стороны совпадают (люди сравниваются по логину дашборда). */
const same = async () => {
  for (const [t, cols] of [['eta_requests', 'id,request_id,status,promised_date,reply_note,category,note'], ['eta_comments', 'id,eta_id,body'], ['request_parts', 'id,request_id,name,qty,status,reason,akt_status,akt_reason'], ['part_photos', 'id,part_id,file']] as const) {
    const read = async (c: any) => JSON.stringify((await c.query(`SELECT ${cols.split(',').map((x) => `${x}::text`).join(',')} FROM ${t} ORDER BY id`)).rows);
    assert.equal(await read(p), await read(d), t);
  }
};

test('старый дашборд без миграции 046: мост не включается, портал остаётся для просмотра', async () => {
  await d.query('ALTER TABLE sync_inbox RENAME TO x');
  await p.query(`INSERT INTO copy_runs(rows,final) VALUES('{}',false)`);
  await assert.rejects(bridge.run(), /046/);
  assert.equal(await N.dataMode(), 'copy');
  await d.query('ALTER TABLE x RENAME TO sync_inbox');
});

test('включение: портал приводится к дашборду, лишнее уходит, запись открывается, номера чётные', async () => {
  // остаток старой копии: в дашборде этой запчасти уже нет — вернуться туда она не должна
  await p.query(`INSERT INTO request_parts(id,request_id,name,qty,created_by) VALUES (3,12,'старая',1,'aliev')`);
  await bridge.run();
  assert.equal(await N.dataMode(), 'bridge'); assert.equal(await N.readOnly(), false);
  await same();
  assert.deepEqual([(await one(p, 'SELECT count(*)::int AS n FROM history')).n, (await one(d, 'SELECT count(*)::int AS n FROM request_parts')).n, events.length], [10, 1, 0]);
  await p.query('UPDATE source_users SET user_id=$1 WHERE login=$2', [U.p_op, 'op1']);
  await p.query('UPDATE source_users SET user_id=$1 WHERE login=$2', [U.p_aliev, 'aliev']);
  await p.query('UPDATE source_managers SET user_id=$1 WHERE name=$2', [U.p_aliev, 'Алиев А.']);
  await p.query(`UPDATE regions SET user_id=$1 WHERE name='Buxoro'`, [U.p_aliev]);
  await settle();
  assert.equal((await one(p, 'SELECT user_id FROM request_parts WHERE id=7')).user_id, U.p_aliev, 'менеджера сопоставили позже — записи обновились');
  assert.equal(await bridge.run(), false, 'без изменений обмен ничего не пишет');
  events = [];
});

test('портал → дашборд: запрос, ответ, комментарий и запчасть; человек — под своим логином дашборда', async () => {
  const made = await eta.requestEta(p, me('p_op', 'operator'), '13', 'urgent', 'срочно');
  assert.equal(made.id % 2, 0);
  await eta.answerEta(p, me('p_aliev', 'manager'), 1, (await import('../src/arizalar/data.js')).today(), 'сегодня');
  await eta.commentEta(p, me('p_aliev', 'manager'), 1, 'едет мастер');
  await parts.setAktStatus(p, me('p_admin', 'admin'), [7], 'cancelled', 'найдена на складе');
  await settle(); await same();
  assert.deepEqual(await one(d, 'SELECT requested_by,category FROM eta_requests WHERE id=$1', [made.id]), { requested_by: 'op1', category: 'urgent' });
  assert.deepEqual(await one(d, 'SELECT status,answered_by,manager_id FROM eta_requests WHERE id=1'), { status: 'answered', answered_by: 'aliev', manager_id: 5 });
  assert.equal((await one(d, 'SELECT akt_by FROM request_parts WHERE id=7')).akt_by, 'Имя p_admin', 'кого в дашборде нет, виден по имени');
  assert.equal((await one(p, 'SELECT akt_by FROM request_parts WHERE id=7')).akt_by, `#${U.p_admin}`, 'у себя запись не портится');
  assert.deepEqual((await d.query('SELECT kind FROM sync_inbox ORDER BY kind')).rows.map((r) => r.kind), ['akt', 'answered', 'asked', 'comment']);
  assert.ok((await one(d, `SELECT 1 AS ok FROM eta_seen WHERE login='aliev' AND eta_id=1`)).ok);
  assert.ok((await one(d, `SELECT 1 AS ok FROM audit WHERE user_login='op1' AND details LIKE 'Ariza 13:%'`)).ok);
  assert.equal(events.length, 0, 'свои действия портал второй раз не объявляет');
  await d.query('DELETE FROM sync_inbox');
});

test('дашборд → портал: ответ, новый запрос и загрузка заявок; уведомления по одному', async () => {
  const id = (await one(d, `SELECT id FROM eta_requests WHERE request_id=13`)).id;
  await d.query(`UPDATE eta_requests SET status='answered',answered_by='aliev',manager_id=5,answered_at=now(),promised_date=current_date,reply_note='ok' WHERE id=$1`, [id]);
  const asked = (await one(d, `INSERT INTO eta_requests(request_id,requested_by,category) VALUES (14,'op1','info') RETURNING id`)).id;
  assert.equal(asked % 2, 1);
  await d.query(`INSERT INTO eta_comments(eta_id,login,author,body) VALUES ($1,'aliev','Алиев А.','ok')`, [id]);
  await d.query(`INSERT INTO history(request_id,day,received,deadline,kind,status,filial,brand_id) VALUES (11,current_date,current_date-10,current_date-7,'G1','Готов','Buxoro 1',90);
    DELETE FROM imports; INSERT INTO imports(day,user_login,total,incoming,closed,open) VALUES (current_date,'DCRM',10,0,1,9)`);
  await settle(); await same();
  assert.deepEqual(events.map((e) => e.kind).sort(), ['answered', 'asked', 'comment']);
  assert.deepEqual(await one(p, 'SELECT user_id,who(answered_by) AS who FROM eta_requests WHERE id=$1', [id]), { user_id: U.p_aliev, who: U.p_aliev });
  assert.equal((await one(p, 'SELECT status FROM history WHERE request_id=11 ORDER BY day DESC LIMIT 1')).status, 'Готов');
  assert.equal((await d.query('SELECT 1 FROM sync_inbox')).rowCount, 0, 'в дашборд ничего не вернулось');
  events = [];
});

test('нарушенное обещание: повторное обращение и новая дата доходят до дашборда в том же запросе, с уведомлениями; история полная', async () => {
  const today = (await import('../src/arizalar/data.js')).today();
  const id = (await one(d, `INSERT INTO eta_requests(request_id,requested_by,requested_at,category,status,answered_by,manager_id,answered_at,promised_date) VALUES (12,'op1',now()-interval '5 days','info','answered','aliev',5,now()-interval '4 days',current_date-2) RETURNING id`)).id;
  await settle(); await same(); events = []; await d.query('DELETE FROM sync_inbox');
  const again = await eta.requestEta(p, me('p_new', 'operator'), '12', 'urgent', 'клиент ждёт');
  assert.deepEqual([again.id, again.again, again.notified, again.asks], [id, true, true, 2]);
  await settle(); await same();
  assert.deepEqual((await d.query('SELECT kind,refs FROM sync_inbox')).rows, [{ kind: 'remind', refs: [id] }]);
  await d.query('DELETE FROM sync_inbox');
  await eta.answerEta(p, me('p_aliev', 'manager'), id, today, 'деталь пришла');
  await settle(); await same();
  assert.deepEqual(await one(d, 'SELECT promised_date=$2::date AS date,reply_note,status,category,answered_at>now()-interval \'1 minute\' AS fresh FROM eta_requests WHERE id=$1', [id, today]), { date: true, reply_note: 'деталь пришла', status: 'answered', category: 'urgent', fresh: true });
  assert.deepEqual((await d.query('SELECT kind,refs FROM sync_inbox')).rows, [{ kind: 'answered', refs: [id] }], 'операторы дашборда узнают новую дату');
  assert.equal((await d.query('SELECT 1 FROM eta_requests WHERE request_id=12')).rowCount, 1, 'второго запроса нет');
  assert.deepEqual((await p.query('SELECT note FROM eta_promises WHERE eta_id=$1 ORDER BY at', [id])).rows.map((r) => r.note), ['', 'деталь пришла']);
  assert.deepEqual((await p.query('SELECT login FROM eta_asks WHERE eta_id=$1 ORDER BY id', [id])).rows.map((r) => r.login), ['op1', `#${U.p_new}`]);
  assert.equal(events.length, 0); await d.query('DELETE FROM sync_inbox');
});

test('просьба ускорить до срока: новый запрос и ответ на него доходят до дашборда, оба запроса на месте', async () => {
  const day = (n: number) => new Date(Date.now() + 5 * 36e5 + n * 864e5).toISOString().slice(0, 10);
  const old = (await one(d, `INSERT INTO eta_requests(request_id,requested_by,requested_at,category,status,answered_by,manager_id,answered_at,promised_date) VALUES (13,'op1',now()-interval '1 day','info','answered','aliev',5,now()-interval '5 hours',$1) RETURNING id`, [day(5)])).id;
  await settle(); await same(); await d.query('DELETE FROM sync_inbox');
  const made = await eta.requestEta(p, me('p_new', 'operator'), '13', 'repeat', '');
  assert.deepEqual([made.id > old, made.prior], [true, day(5)]);
  await settle(); await same();
  assert.deepEqual((await d.query('SELECT kind,refs FROM sync_inbox')).rows, [{ kind: 'asked', refs: [made.id] }]);
  await eta.answerEta(p, me('p_aliev', 'manager'), made.id, day(5));
  await settle(); await same();
  assert.deepEqual((await d.query('SELECT status,promised_date=$1::date AS kept FROM eta_requests WHERE id=ANY($2::int[]) ORDER BY id', [day(5), [old, made.id]])).rows, [{ status: 'answered', kept: true }, { status: 'answered', kept: true }]);
  await d.query('DELETE FROM eta_requests WHERE id=ANY($1::int[])', [[old, made.id]]); await settle(); await same(); await d.query('DELETE FROM sync_inbox'); events = [];
});

test('фото идут в обе стороны вместе с файлами, удаление — тоже', async () => {
  files[file('a')] = JPEG;
  await d.query(`INSERT INTO part_photos(part_id,file,created_by) VALUES (7,$1,'aliev')`, [file('a')]);
  await photos.restore(file('b'), JPEG);
  await p.query(`INSERT INTO part_photos(part_id,file,created_by) VALUES (7,$1,$2)`, [file('b'), `#${U.p_aliev}`]);
  await settle(); await same(); await bridge.photosDone(); await bridge.photosDone();
  assert.deepEqual(await photos.read(file('a')), JPEG);
  assert.deepEqual((await one(d, `SELECT body FROM sync_inbox WHERE kind='photo' AND file=$1`, [file('b')])).body, JPEG);
  await d.query('DELETE FROM part_photos WHERE file=$1', [file('a')]);
  await settle(); await same();
  assert.equal(await photos.read(file('a')), null);
  await d.query('DELETE FROM sync_inbox');
});

test('одновременно: разные поля объединяются, одно и то же — по дашборду, двойной запрос становится одним', async () => {
  await d.query('UPDATE request_parts SET akt_new=false WHERE id=7');
  await p.query(`UPDATE request_parts SET note='из портала' WHERE id=7`);
  await settle(); await same();
  assert.deepEqual(await one(d, 'SELECT akt_new,note FROM request_parts WHERE id=7'), { akt_new: false, note: 'из портала' });
  await d.query(`UPDATE request_parts SET name='дашборд',qty=2,updated_at=now() WHERE id=7`);
  await p.query(`UPDATE request_parts SET name='портал',reason='другая',updated_at=now()+interval '1 second' WHERE id=7`);
  await settle(); await same();
  assert.deepEqual(await one(p, 'SELECT name,qty,reason FROM request_parts WHERE id=7'), { name: 'дашборд', qty: 2, reason: 'нет' });

  const mine = (await eta.requestEta(p, me('p_op', 'operator'), '16', 'info', '')).id;
  await eta.commentEta(p, me('p_op', 'operator'), mine, 'мой вопрос');
  const theirs = (await one(d, `INSERT INTO eta_requests(request_id,requested_by) VALUES (16,'op1') RETURNING id`)).id;
  await settle(); await same();
  assert.deepEqual((await d.query('SELECT id FROM eta_requests WHERE request_id=16')).rows, [{ id: theirs }]);
  assert.equal((await one(d, 'SELECT body FROM eta_comments WHERE eta_id=$1', [theirs])).body, 'мой вопрос');
});

test('удалили на одной стороне, на другой успели добавить фото: удаление важнее, обмен не застревает', async () => {
  const id = (await one(d, `INSERT INTO request_parts(request_id,name,qty,created_by) VALUES (15,'насос',1,'andijon') RETURNING id`)).id;
  await settle();
  await d.query('DELETE FROM request_parts WHERE id=$1', [id]);
  await p.query(`INSERT INTO part_photos(part_id,file,created_by) VALUES ($1,$2,'andijon')`, [id, file('c')]);
  await settle(); await same();
});

test('данные портала пропали: в дашборде они не удаляются', async () => {
  await d.query(`INSERT INTO request_parts(request_id,name,qty,created_by) SELECT 17,'п'||n,1,'andijon' FROM generate_series(1,120) n`);
  await settle();
  const kept = (await p.query('SELECT * FROM request_parts')).rows.length;
  await p.query('ALTER TABLE part_photos RENAME TO pp; ALTER TABLE request_parts RENAME TO rp; CREATE TABLE request_parts (LIKE rp INCLUDING ALL); CREATE TABLE part_photos (LIKE pp INCLUDING ALL)');
  await assert.rejects(bridge.run(), /пропало строк/);
  assert.equal((await one(d, 'SELECT count(*)::int AS n FROM request_parts')).n, kept);
  await p.query('DROP TABLE part_photos, request_parts; ALTER TABLE pp RENAME TO part_photos; ALTER TABLE rp RENAME TO request_parts');
  await settle(); await same();
});

test('мнения клиентов: пока в дашборде нет таблицы, остальной обмен идёт; потом строки ходят в обе стороны', async () => {
  const O = await import('../src/arizalar/opinions.js'), migration = `CREATE TABLE opinions (id serial PRIMARY KEY, request_id bigint NOT NULL, happy boolean NOT NULL, note text NOT NULL DEFAULT '', login text NOT NULL, at timestamptz NOT NULL DEFAULT now(), reply text, replied_by text, replied_at timestamptz);
    ALTER SEQUENCE opinions_id_seq INCREMENT BY 2 RESTART WITH 1`;
  await p.query(`UPDATE history SET status='Готов' WHERE request_id=13`);
  const mine = await O.saveOpinion(p, me('p_op', 'operator'), '13', false, 'шумит');
  assert.equal(mine.id % 2, 0);
  await settle();   // таблицы в дашборде ещё нет
  await d.query(migration); await d.query('DELETE FROM sync_inbox'); events = [];
  await settle();
  assert.deepEqual(await one(d, 'SELECT happy,note,login FROM opinions WHERE id=$1', [mine.id]), { happy: false, note: 'шумит', login: 'op1' }, 'записанное раньше не потерялось');
  assert.deepEqual((await d.query('SELECT kind,refs FROM sync_inbox')).rows, [{ kind: 'unhappy', refs: [mine.id] }]);
  assert.equal(events.length, 0, 'своё действие портал второй раз не объявляет');
  // ответил менеджер в дашборде, а ещё один звонок записали там же
  await d.query(`UPDATE opinions SET reply='едет мастер',replied_by='aliev',replied_at=now() WHERE id=$1`, [mine.id]);
  const theirs = (await one(d, `INSERT INTO opinions(request_id,happy,note,login) VALUES (13,false,'опять шумит','op1') RETURNING id`)).id;
  assert.equal(theirs % 2, 1);
  await settle();
  assert.deepEqual(events.map((e) => [e.kind, e.refs[0]]).sort(), [['unhappy', theirs], ['unhappy_reply', mine.id]].sort());
  const seen = await O.opinionsOf(p, ['13']);
  assert.deepEqual(seen.map((o) => [o.id, o.userId, o.replierId, o.waiting]), [[theirs, U.p_op, null, true], [mine.id, U.p_op, U.p_aliev, false]], 'люди узнаны с обеих сторон');
  assert.equal(await bridge.run(), false);
  events = []; await d.query('DELETE FROM sync_inbox');
});

test('перезапуск продолжает с того же места; выключенный мост закрывает запись; копия при мосте запрещена', async () => {
  await bridge.close(); bridge = make(); events = [];
  await p.query(`UPDATE request_parts SET note='после перезапуска' WHERE id=7`);
  await settle(); await same();
  assert.equal(events.length, 0);
  process.env.ARIZALAR_BRIDGE = ''; assert.equal(await N.dataMode(), 'copy'); process.env.ARIZALAR_BRIDGE = '1';
  const { copyFromDashboard } = await import('../src/arizalar/copy.js');
  await assert.rejects(copyFromDashboard({ source: SOURCE, apply: true }), /Включён мост/);
});

test('final: последнее изменение дашборда доходит, портал становится основным, повторно мост не работает', async () => {
  await d.query(`UPDATE request_parts SET note='последнее' WHERE id=7`);
  await bridge.finish(); await same();
  assert.equal((await one(p, 'SELECT note FROM request_parts WHERE id=7')).note, 'последнее');
  assert.equal(await N.dataMode(), 'own');
  assert.equal(await (await import('../src/arizalar/dcrm.js')).canImport(), true);
  await assert.rejects(bridge.run(), /уже сделан/);
});
