// Доступ к заявкам в карточке сотрудника: роли, регионы, передача, увольнение, меню регионального менеджера.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import pg from 'pg';
import { createDb } from './helpers.js';

const base = process.env.TEST_DATABASE_URL || 'postgres://portal:portal@localhost:5432';
process.env.DATABASE_URL = `${base}/portal_test_arizalar`;
process.env.ADMIN_PASSWORD = 'admin-test-1';
process.env.UPLOAD_DIR = '/tmp/portal-test-uploads-arizalar';

let app: Awaited<ReturnType<typeof import('../src/app.js').buildApp>>, pool: pg.Pool, admin: any;
const id: Record<string, number> = {};

before(async () => {
  const c = new pg.Client({ connectionString: `${base}/postgres` });
  await c.connect();
  await c.query('DROP DATABASE IF EXISTS portal_test_arizalar WITH (FORCE)');
  await createDb(c, 'portal_test_arizalar');
  await c.end();
  await (await import('../src/migrate.js')).migrate(false);
  const seed = await import('../src/seed.js');
  await seed.ensureBase(); await seed.seedDemo();
  app = await (await import('../src/app.js')).buildApp();
  pool = (await import('../src/db.js')).pool;
  for (const l of ['rm1', 'rm2', 'oper']) id[l] = await seed.createUser({ login: l, name: l.toUpperCase(), roles: ['employee'], password: 'demo12345', position: 'Региональный менеджер', code: 'rm', dept: 'call' } as any) as any;
  for (const l of ['rm1', 'rm2', 'oper']) id[l] = (await pool.query('SELECT id FROM users WHERE login=$1', [l])).rows[0].id;
  await pool.query('UPDATE users SET must_change_password=false');
  admin = await login('admin', 'admin-test-1');
});
after(async () => { await app.close(); await pool.end(); });

async function login(l: string, p = 'demo12345') {
  const r = await app.inject({ method: 'POST', url: '/api/login', payload: { login: l, password: p } });
  assert.equal(r.statusCode, 200, `вход ${l}: ${r.body}`);
  return { [r.cookies[0].name]: r.cookies[0].value };
}
const call = async (cookies: any, method: string, url: string, payload?: any) => { const r = await app.inject({ method: method as any, url, cookies, payload }); return { status: r.statusCode, body: r.body ? JSON.parse(r.body) : null }; };
const put = (who: string, payload: any) => call(admin, 'PUT', `/api/admin/users/${id[who]}/arizalar`, payload);
const get = async (who: string) => (await call(admin, 'GET', `/api/admin/users/${id[who]}/arizalar`)).body.access;
const holder = async (r: number) => (await pool.query('SELECT user_id FROM arizalar.regions WHERE id=$1', [r])).rows[0].user_id;

test('справочники: 14 регионов и бренды из дашборда', async () => {
  const { body } = await call(admin, 'GET', '/api/admin/arizalar/options');
  assert.equal(body.regions.length, 14); assert.equal(body.brands.length, 8);
});

test('региональный менеджер: несколько регионов; занятый переходит только после подтверждения', async () => {
  assert.equal((await put('rm1', { role: 'manager', regions: [1, 2] })).status, 200);
  const clash = await put('rm2', { role: 'manager', regions: [2, 3] });
  assert.equal(clash.status, 409); assert.equal(clash.body.error, 'region_taken');
  assert.deepEqual(clash.body.taken.map((x: any) => [x.id, x.user_id]), [[2, id.rm1]]);
  assert.equal((await get('rm2')).role, null, 'отказ ничего не записал');
  assert.equal((await put('rm2', { role: 'manager', regions: [2, 3], takeover: true })).status, 200);
  assert.deepEqual((await get('rm1')).regions, [1]); assert.deepEqual((await get('rm2')).regions, [2, 3]);
});

test('неверные данные отклоняются, лишнее для роли отбрасывается', async () => {
  for (const bad of [{ role: 'root' }, { role: 'manager', regions: [999] }, { role: 'manager', regions: ['1'] }, { role: 'operator', lines: [{ brand_id: 1, ext: 'abc' }] }, { role: 'brand', brands: [999] }])
    assert.equal((await put('oper', bad)).status, 400, JSON.stringify(bad));
  assert.equal((await put('oper', { role: 'operator', regions: [5], lines: [{ brand_id: 1, ext: '101' }] })).status, 200);
  assert.deepEqual(await get('oper'), { role: 'operator', regions: [], brands: [], lines: [{ brand_id: 1, ext: '101' }] });
  assert.equal(await holder(5), null);
});

test('архивный бренд остаётся в карточке сотрудника, и его номер сохраняется', async () => {
  await pool.query("UPDATE arizalar.brands SET active=false WHERE name='7Tech'");
  try {
    const { brands } = (await call(admin, 'GET', '/api/admin/arizalar/options')).body;
    const tech = brands.find((b: any) => b.name === '7Tech');
    assert.ok(tech); assert.equal(brands.length, 8);
    const lines = [{ brand_id: tech.id, ext: '101' }];
    assert.equal((await put('oper', { role: 'operator', lines })).status, 200);
    assert.deepEqual((await get('oper')).lines, lines);
  } finally { await pool.query("UPDATE arizalar.brands SET active=true WHERE name='7Tech'"); }
});

test('меню и API: у регионального менеджера закрыты курсы, «Рост» и помощник; чаты, зарплата, библиотека открыты', async () => {
  const rm = await login('rm1');
  const { user } = (await call(rm, 'GET', '/api/me')).body;
  assert.equal(user.arizalar_role, 'manager'); assert.equal(user.in_review, false);
  assert.deepEqual(user.roles, ['employee'], 'роль портала не выдана');
  for (const s of ['plan', 'trainer', 'ready', 'growth', 'path', 'assist']) assert.ok(!user.sections.includes(s), s);
  for (const s of ['home', 'chat', 'schedule', 'pay', 'tests', 'library', 'news', 'kb']) assert.ok(user.sections.includes(s), s);
  assert.equal((await call(rm, 'GET', '/api/assist/data')).status, 403);
  assert.equal((await call(rm, 'GET', '/api/reviews/my')).status, 200, 'анкету 360° заполнить можно');
  assert.equal((await call(rm, 'GET', '/api/admin/arizalar/options')).status, 403);
  assert.equal((await call(rm, 'PUT', `/api/admin/users/${id.rm1}/arizalar`, { role: 'admin' })).status, 403);
});

test('стажёр с ролью регионального менеджера до перевода в штат учится как обычно', async () => {
  await pool.query(`UPDATE users SET employment='intern' WHERE id=$1`, [id.rm1]);
  try { assert.ok((await call(await login('rm1'), 'GET', '/api/me')).body.user.sections.includes('plan')); }
  finally { await pool.query(`UPDATE users SET employment='staff' WHERE id=$1`, [id.rm1]); }
});

test('оператор в заявках сохраняет меню своего подразделения', async () => {
  assert.ok((await call(await login('oper'), 'GET', '/api/me')).body.user.sections.includes('assist'));
});

test('новый сотрудник сразу с регионами; при занятом регионе не создаётся', async () => {
  const node = (await pool.query(`SELECT id FROM org_nodes WHERE kind<>'root' AND NOT archived LIMIT 1`)).rows[0].id;
  const body = (takeover: boolean) => ({ name: 'Новый Менеджер', login: 'rm.new', position: 'Региональный менеджер', position_code: 'rm', node_id: node, employment: 'staff', arizalar: { role: 'manager', regions: [3, 4], takeover } });
  assert.equal((await call(admin, 'POST', '/api/admin/onboard', body(false))).body.error, 'region_taken');
  assert.equal((await pool.query(`SELECT 1 FROM users WHERE login='rm.new'`)).rowCount, 0);
  const ok = await call(admin, 'POST', '/api/admin/onboard', body(true));
  assert.equal(ok.status, 200, JSON.stringify(ok.body));
  assert.equal(await holder(3), ok.body.user_id); assert.equal(await holder(4), ok.body.user_id);
});

test('чаты заявок: состав из карточек, упоминание — только участнику, при передаче региона доступ уходит', async () => {
  await put('rm1', { role: 'manager', regions: [1] }); await put('rm2', { role: 'manager', regions: [2] }); await put('oper', { role: 'operator' });
  const chats = async (c: any) => (await call(c, 'GET', '/api/chat/channels')).body.channels.filter((x: any) => x.kind === 'region');
  const rm1 = await login('rm1'), rm2 = await login('rm2'), oper = await login('oper'), other = await login('op3');
  assert.deepEqual((await chats(rm1)).map((x: any) => [x.id, x.own]), [['rm:all', true], ['reg:1', true]]);
  assert.deepEqual(await chats(oper), [], 'оператор спрашивает в окне «Заявки», чатов регионов у него нет');
  await put('oper', { role: 'supervisor' });
  const sup = await chats(oper);
  assert.equal(sup.length, 14); assert.ok(sup.every((x: any) => x.id !== 'rm:all' && !x.own));
  assert.deepEqual(await chats(other), [], 'без роли в заявках чатов нет');
  for (const c of [rm2, other]) assert.equal((await call(c, 'GET', '/api/chat/reg:1')).status, 403);
  assert.equal((await call(oper, 'POST', '/api/chat/rm:all', { body: 'привет' })).status, 403);

  assert.equal((await call(oper, 'POST', '/api/chat/reg:1', { body: 'клиент ждёт', mentions: [id.rm1, id.rm2] })).status, 200);
  const told = (await pool.query(`SELECT user_id FROM notifications WHERE kind='mention' AND body LIKE '%клиент ждёт%'`)).rows.map((r) => r.user_id);
  assert.deepEqual(told, [id.rm1]);
  assert.equal((await call(rm1, 'GET', '/api/chat/reg:1/members')).body.count, 2);
  const list = (await call(rm1, 'GET', '/api/chat/reg:1/members')).body.members;
  assert.deepEqual(list.map((m: any) => [m.id, m.ariza]), [[id.rm1, 'manager'], [id.oper, 'supervisor']], 'первым — менеджер региона');
  assert.ok(list.every((m: any) => !('phone' in m)));
  assert.equal((await call(other, 'GET', '/api/chat/reg:1/members')).status, 403, 'состав видят только участники');
  // общие чаты и отделы: числа — всегда, список — по запросу окна сведений, без телефонов
  const gen = (await call(rm1, 'GET', '/api/chat/general/members')).body, full = (await call(rm1, 'GET', '/api/chat/general/members?list=1')).body;
  assert.deepEqual(gen.members, []); assert.ok(gen.count > 1); assert.equal(full.members.length, gen.count); assert.ok(full.members.every((m: any) => m.name && !('phone' in m)));
  const own = (await call(other, 'GET', '/api/chat/channels')).body.channels.find((c: any) => c.kind === 'dept'), dept = (await call(other, 'GET', `/api/chat/${own.id}/members?list=1`)).body;
  assert.ok(dept.members.some((m: any) => m.id === id.op3 || m.name) && dept.members.length === dept.count);
  const foreign = (await pool.query(`SELECT 'dept:'||code AS ch FROM departments WHERE 'dept:'||code<>$1 LIMIT 1`, [own.id])).rows[0].ch;
  assert.equal((await call(other, 'GET', `/api/chat/${foreign}/members?list=1`)).status, 403, 'чужой отдел закрыт');

  await put('rm2', { role: 'manager', regions: [1, 2], takeover: true });
  assert.equal((await call(rm1, 'GET', '/api/chat/reg:1')).status, 403); assert.equal((await call(rm2, 'GET', '/api/chat/reg:1')).status, 200);
  // бывшему менеджеру не уходит и ответ на его старое сообщение
  const old = (await pool.query(`INSERT INTO chat_messages(channel,user_id,body) VALUES('reg:1',$1,'старое') RETURNING id`, [id.rm1])).rows[0].id;
  assert.equal((await call(rm2, 'POST', '/api/chat/reg:1', { body: 'секрет', reply_to: Number(old) })).status, 200);
  assert.equal((await pool.query(`SELECT 1 FROM notifications WHERE body LIKE '%секрет%'`)).rowCount, 0);
  await put('rm1', { role: 'manager', regions: [1], takeover: true });
});

test('увольнение: регионы преемнику или никому, доступ закрыт', async () => {
  const fire = (who: string, regions_to?: number) => call(admin, 'POST', `/api/org/users/${id[who]}/dismiss`, { reason: 'тест', regions_to });
  assert.equal((await fire('rm1', id.oper)).status, 400, 'преемник должен быть региональным менеджером');
  assert.equal((await fire('rm1', id.rm2)).status, 200);
  assert.equal(await holder(1), id.rm2);
  assert.equal((await fire('rm2')).status, 200);
  assert.equal(await holder(1), null);
  assert.equal((await pool.query('SELECT 1 FROM arizalar.access WHERE user_id=ANY($1)', [[id.rm1, id.rm2]])).rowCount, 0);
});
