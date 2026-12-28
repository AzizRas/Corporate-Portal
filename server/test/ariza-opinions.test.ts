// Мнение клиента о закрытой заявке: кто и когда записывает, недовольство — менеджеру региона, его ответ — оператору.
import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import pg from 'pg';
import { createDb } from './helpers.js';

const base = process.env.TEST_DATABASE_URL || 'postgres://portal:portal@localhost:5432';
process.env.DATABASE_URL = `${base}/portal_test_ariza_opinions`;
process.env.ADMIN_PASSWORD = 'admin-test-1';
process.env.UPLOAD_DIR = '/tmp/portal-test-uploads-ariza-opinions';

let app: any, pool: pg.Pool, core: any, N: typeof import('../src/arizalar/notices.js'), setPush: any;
const id: Record<string, number> = {}, ck: Record<string, any> = {}, sent: any[] = [];
const PEOPLE: Record<string, any> = { rm1: { role: 'manager', regions: [1] }, rm2: { role: 'manager', regions: [2] }, oper: { role: 'operator' }, oper2: { role: 'operator' }, big: { role: 'senior' }, sup: { role: 'supervisor' } };
const plus = (n: number) => new Date(Date.parse(core.today()) + n * 864e5).toISOString().slice(0, 10);

before(async () => {
  const c = new pg.Client({ connectionString: `${base}/postgres` });
  await c.connect(); await c.query('DROP DATABASE IF EXISTS portal_test_ariza_opinions WITH (FORCE)'); await createDb(c, 'portal_test_ariza_opinions'); await c.end();
  await (await import('../src/migrate.js')).migrate(false);
  const seed = await import('../src/seed.js');
  await seed.ensureBase(); await seed.seedDemo();
  app = await (await import('../src/app.js')).buildApp();
  pool = (await import('../src/db.js')).pool; core = await import('../src/arizalar/data.js'); N = await import('../src/arizalar/notices.js');
  setPush = (await import('../src/push.js')).setPushSender;
  for (const l of Object.keys(PEOPLE)) await seed.createUser({ login: l, name: `Имя ${l}`, roles: ['employee'], password: 'demo12345', position: 'Сотрудник', code: 'op', dept: 'call' } as any);
  await pool.query('UPDATE users SET must_change_password=false');
  ck.admin = await login('admin', 'admin-test-1');
  for (const [l, a] of Object.entries(PEOPLE)) {
    id[l] = (await pool.query('SELECT id FROM users WHERE login=$1', [l])).rows[0].id;
    assert.equal((await call('admin', 'PUT', `/api/admin/users/${id[l]}/arizalar`, a)).status, 200, l);
    ck[l] = await login(l);
  }
  await pool.query(`INSERT INTO arizalar.filials VALUES ('F1',1),('F2',2)`);
  for (const [rid, filial] of [[101, 'F1'], [102, 'F1'], [103, 'F1'], [201, 'F2']])
    await pool.query(`INSERT INTO arizalar.history(request_id,day,received,deadline,kind,status,filial,brand_id) VALUES($1,$2,$3,$4,'G1','Создано',$5,1)`, [rid, plus(0), plus(-60), plus(-57), filial]);
  await pool.query(`INSERT INTO arizalar.imports(day,user_login,total,incoming,closed,open) VALUES($1,'t',4,0,0,4)`, [plus(0)]);
  await pool.query(`INSERT INTO user_push_subs(user_id,endpoint,keys) VALUES($1,'https://push.test/rm1','{"p256dh":"a","auth":"b"}')`, [id.rm1]);
  setPush(async (_s: any, p: string) => { sent.push(JSON.parse(p)); });
});
after(async () => { setPush(null); await app.close(); await pool.end(); });
beforeEach(async () => { await pool.query(`DELETE FROM arizalar.opinions; DELETE FROM arizalar.eta_requests; DELETE FROM notifications; DELETE FROM settings WHERE key='ariza_slot'`); sent.length = 0; });

async function login(l: string, p = 'demo12345') { const r = await app.inject({ method: 'POST', url: '/api/login', payload: { login: l, password: p } }); assert.equal(r.statusCode, 200, r.body); return { [r.cookies[0].name]: r.cookies[0].value }; }
const call = async (who: string, method: string, url: string, payload?: any) => { const r = await app.inject({ method, url, cookies: ck[who], payload }); return { status: r.statusCode, body: JSON.parse(r.body) }; };
const bell = async (who: string) => (await pool.query(`SELECT title,body FROM notifications WHERE user_id=$1 AND kind='ariza' ORDER BY id`, [id[who]])).rows as { title: string; body: string }[];
const rate = (who: string, rid: number, happy: unknown, note = '') => call(who, 'POST', `/api/ariza/requests/${rid}/opinion`, { happy, note });
const status = (rid: number, s: string) => pool.query('UPDATE arizalar.history SET status=$2 WHERE request_id=$1', [rid, s]);
const waiting = async (who: string, qs = '') => (await call(who, 'GET', `/api/ariza/opinions${qs}`)).body.rows as any[];
const old = () => pool.query(`UPDATE arizalar.opinions SET at=at-interval '5 minutes'`);

test('записать можно только по закрытой заявке, недовольство — только с причиной и без телефона', async () => {
  assert.equal((await rate('oper', 101, true)).status, 400, 'открытая');
  await status(101, 'Перезвон'); assert.equal((await rate('oper', 101, true)).status, 400, 'работа ещё не сделана');
  await status(101, 'Готов');
  assert.equal((await rate('oper', 101, false)).status, 400, 'без причины');
  assert.equal((await rate('oper', 101, false, 'звонить 998901234567')).status, 400, 'телефон клиента не храним');
  assert.equal((await rate('oper', 101, 'да')).status, 400);
  assert.equal((await rate('rm1', 101, true)).status, 403, 'менеджер сам себя не оценивает');
  assert.equal((await rate('oper', 101, true)).status, 200);
  assert.deepEqual([(await bell('rm1')).length, (await waiting('rm1')).length], [0, 0], 'довольный клиент менеджера не отвлекает');
  const r = (await call('oper', 'GET', '/api/ariza/requests/101')).body;
  assert.deepEqual([r.canRate, r.opinions.length, r.opinions[0].happy], [true, 1, true]);
  assert.equal((await call('oper', 'GET', '/api/ariza/requests/102')).body.canRate, false);
});

test('недоволен: карточка и сообщение менеджеру своего региона, ответ возвращается оператору', async () => {
  await status(101, 'Ожидает Happy Call');
  const oid = (await rate('oper', 101, false, 'снова шумит')).body.id;
  const [b] = await bell('rm1');
  assert.match(b.title, /Клиент недоволен: заявка 101/); assert.match(b.body, /снова шумит/);
  assert.equal((await bell('rm2')).length, 0);
  await rate('oper', 101, false, 'снова шумит и течёт');
  assert.equal((await bell('rm1')).length, 1, 'исправление в течение минуты не сообщает второй раз');
  assert.deepEqual([(await waiting('rm1')).map((x) => x.note), (await waiting('rm2')).length, (await waiting('big', '?region=1')).length, (await waiting('big', '?region=2')).length], [['снова шумит и течёт'], 0, 1, 0]);
  assert.equal((await waiting('rm2', '?region=1')).length, 0, 'чужой регион');
  const chats = (await call('rm1', 'GET', '/api/ariza/eta/chats')).body.regions;
  assert.deepEqual([chats[0].id, chats[0].wait, chats[0].last.status], [1, 1, 'unhappy']);
  assert.equal((await call('rm1', 'GET', '/api/ariza/count')).body.eta, 1);
  const reply = (who: string, text: string) => call(who, 'PUT', `/api/ariza/opinions/${oid}`, { text });
  assert.deepEqual([(await reply('rm2', 'ок')).status, (await reply('oper', 'ок')).status, (await reply('rm1', ' ')).status], [400, 403, 400]);
  assert.equal((await reply('rm1', 'мастер выезжает завтра')).status, 200);
  assert.equal((await reply('rm1', 'ещё раз')).status, 400);
  assert.match((await bell('oper'))[0].title, /Заявка 101: менеджер ответил/);
  assert.equal((await waiting('rm1')).length, 0);
  const mine = await waiting('oper', '?mine=1');
  assert.deepEqual([mine.length, mine[0].reply, mine[0].repliedBy], [1, 'мастер выезжает завтра', 'Имя rm1']);
});

test('новый звонок: прежнее недовольство снимается, история остаётся', async () => {
  await status(101, 'Готов');
  const first = (await rate('oper', 101, false, 'долго')).body.id;
  await old();
  assert.equal((await rate('oper2', 101, true, 'всё исправили')).status, 200);
  assert.equal((await waiting('rm1')).length, 0);
  assert.equal((await call('rm1', 'PUT', `/api/ariza/opinions/${first}`, { text: 'поздно' })).status, 400);
  assert.deepEqual((await call('sup', 'GET', '/api/ariza/requests/101/details')).body.opinions.map((o: any) => [o.happy, o.by]), [[true, 'Имя oper2'], [false, 'Имя oper']]);
});

test('нет менеджера региона: недовольство приходит администратору заявок', async () => {
  await status(201, 'Готов');
  await pool.query('UPDATE arizalar.regions SET user_id=NULL WHERE id=2');
  await pool.query(`INSERT INTO arizalar.access(user_id,role) VALUES((SELECT id FROM users WHERE login='admin'),'admin') ON CONFLICT (user_id) DO UPDATE SET role='admin'`);
  id.admin = (await pool.query(`SELECT id FROM users WHERE login='admin'`)).rows[0].id;
  assert.equal((await rate('oper', 201, false, 'не работает')).status, 200);
  assert.match((await bell('admin'))[0].title, /Клиент недоволен: заявка 201/);
});
