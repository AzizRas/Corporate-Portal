// Окно «Подробнее» и карточка заявки в чатах: кто что видит, кто может поделиться, данные всегда нынешние.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import pg from 'pg';
import { createDb } from './helpers.js';

const base = process.env.TEST_DATABASE_URL || 'postgres://portal:portal@localhost:5432';
process.env.DATABASE_URL = `${base}/portal_test_ariza_share`;
process.env.ADMIN_PASSWORD = 'admin-test-1';
process.env.UPLOAD_DIR = '/tmp/portal-test-uploads-ariza-share';

let app: any, pool: pg.Pool, core: any;
const id: Record<string, number> = {}, ck: Record<string, any> = {};
const PEOPLE: Record<string, any> = { rm1: { role: 'manager', regions: [1] }, rm2: { role: 'manager', regions: [2] }, oper: { role: 'operator' }, oper2: { role: 'operator' }, big: { role: 'senior' }, sup: { role: 'supervisor' }, bm: { role: 'brand', brands: [1] }, plain: null };
const plus = (n: number) => new Date(Date.parse(core.today()) + n * 864e5).toISOString().slice(0, 10);

before(async () => {
  const c = new pg.Client({ connectionString: `${base}/postgres` });
  await c.connect(); await c.query('DROP DATABASE IF EXISTS portal_test_ariza_share WITH (FORCE)'); await createDb(c, 'portal_test_ariza_share'); await c.end();
  await (await import('../src/migrate.js')).migrate(false);
  const seed = await import('../src/seed.js');
  await seed.ensureBase(); await seed.seedDemo();
  app = await (await import('../src/app.js')).buildApp();
  pool = (await import('../src/db.js')).pool; core = await import('../src/arizalar/data.js');
  for (const l of Object.keys(PEOPLE)) await seed.createUser({ login: l, name: `Имя ${l}`, roles: ['employee'], password: 'demo12345', position: 'Сотрудник', code: 'op', dept: 'call' } as any);
  await pool.query('UPDATE users SET must_change_password=false');
  ck.admin = await login('admin', 'admin-test-1');
  for (const [l, a] of Object.entries(PEOPLE)) {
    id[l] = (await pool.query('SELECT id FROM users WHERE login=$1', [l])).rows[0].id;
    if (a) assert.equal((await call('admin', 'PUT', `/api/admin/users/${id[l]}/arizalar`, a)).status, 200, l);
    ck[l] = await login(l);
  }
  await pool.query(`INSERT INTO arizalar.filials VALUES ('F1',1),('F2',2)`);
  for (const [rid, filial] of [[101, 'F1'], [102, 'F1'], [103, 'F1'], [201, 'F2']])
    await pool.query(`INSERT INTO arizalar.history(request_id,day,received,deadline,kind,status,filial,brand_id) VALUES($1,$2,$3,$4,'G1','Создано',$5,1)`, [rid, plus(0), plus(-60), plus(-57), filial]);
  await pool.query(`INSERT INTO arizalar.imports(day,user_login,total,incoming,closed,open) VALUES($1,'x',4,0,0,4)`, [plus(0)]);
});
after(async () => { await app.close(); await pool.end(); });

async function login(l: string, p = 'demo12345') { const r = await app.inject({ method: 'POST', url: '/api/login', payload: { login: l, password: p } }); assert.equal(r.statusCode, 200, r.body); return { [r.cookies[0].name]: r.cookies[0].value }; }
const call = async (who: string, method: string, url: string, payload?: any) => { const r = await app.inject({ method, url, cookies: ck[who], payload }); return { status: r.statusCode, body: JSON.parse(r.body) }; };
const ask = (who: string, rid: number, category = 'info', note = '') => call(who, 'POST', `/api/ariza/requests/${rid}/eta`, { category, note });
const answer = (who: string, eid: number, date: string, note = '') => call(who, 'PUT', `/api/ariza/eta/${eid}`, { date, note });

const details = async (who: string, rid = 101) => await call(who, 'GET', `/api/ariza/requests/${rid}/details`);
const dm = async (who: string, to: string) => (await call(who, 'POST', '/api/chat/dm', { user_id: id[to] })).body.channel as string;
const post = (who: string, ch: string, b: any) => call(who, 'POST', `/api/chat/${encodeURIComponent(ch)}`, b);
const card = (who: string, msg: number) => call(who, 'GET', `/api/chat/message/${msg}/ariza`);

test('подробнее: история сроков, все комментарии, менеджер; запчасти — только руководству и менеджеру своего региона', async () => {
  const eid = (await ask('oper', 101, 'info', 'первый')).body.id;
  await call('oper', 'POST', `/api/ariza/eta/${eid}/comments`, { text: 'клиент ждёт' });
  await pool.query(`UPDATE arizalar.eta_requests SET status='answered',answered_by=$2,user_id=$3,answered_at=now()-interval '3 days',promised_date=$4 WHERE id=$1`, [eid, `#${id.rm1}`, id.rm1, plus(-1)]);
  await answer('rm1', eid, plus(1), 'ждём деталь');
  assert.equal((await call('rm1', 'PUT', '/api/ariza/requests/101/parts', { items: [{ kind: 'part', name: 'Экран', qty: 1, note: '', url: '', status: 'notfound', reason: 'нет на складе' }] })).status, 200);
  const d = (await details('oper')).body;
  assert.deepEqual(d.promises.map((p: any) => [p.date, p.note, p.broken, p.by]), [[plus(-1), '', true, 'Имя rm1'], [plus(1), 'ждём деталь', false, 'Имя rm1']]);
  assert.deepEqual([d.manager, d.asks.length, d.comments.map((c: any) => c.text), d.eta.promisedDate], ['Имя rm1', 1, ['клиент ждёт'], plus(1)]);
  // по нажатию на имя открывается профиль
  assert.deepEqual([d.managerId, d.eta.requesterId, d.asks[0].userId, d.promises[0].userId, d.comments[0].userId], [id.rm1, id.oper, id.oper, id.rm1, id.oper]);
  for (const [who, sees] of [['oper', false], ['sup', false], ['rm2', false], ['rm1', true], ['big', true]] as const) assert.equal(Array.isArray((await details(who)).body.parts), sees, who);
  for (const who of ['bm', 'plain', 'admin']) assert.equal((await details(who)).status, 403, who);
  assert.deepEqual([d.eta.lastAsk.userId, d.eta.managerId, d.eta.comments[0].userId], [id.oper, id.rm1, id.oper], 'имена в карточке открывают карточку сотрудника');
  assert.equal((await answer('rm2', eid, plus(2), 'чужой')).status, 400, 'срок даёт только менеджер региона');
});

test('поделиться: карточка уходит с комментарием, без роли видны только короткие сведения, и они всегда нынешние', async () => {
  const ch = await dm('oper', 'plain');
  const sent = await post('oper', ch, { ariza: '102', body: 'посмотри' });
  assert.equal(sent.status, 200);
  const [m] = (await call('plain', 'GET', `/api/chat/${encodeURIComponent(ch)}`)).body.messages;
  assert.deepEqual([m.ariza, m.body], ['102', 'посмотри']);
  assert.deepEqual((await call('plain', 'GET', `/api/chat/${encodeURIComponent(ch)}/search?q=102`)).body.messages.map((x: any) => x.id), [m.id], 'карточка с комментарием находится по номеру');
  const short = (await card('plain', sent.body.id)).body;
  assert.deepEqual(Object.keys(short).sort(), ['brand', 'broken', 'closed', 'date', 'days', 'filial', 'full', 'open', 'product', 'received', 'request', 'state', 'status'], 'ни комментариев, ни имён, ни телефонов');
  assert.deepEqual([short.state, short.full], ['none', false]); assert.equal((await card('oper', sent.body.id)).body.full, true);
  const eid = (await ask('oper', 102)).body.id;
  assert.equal((await card('plain', sent.body.id)).body.state, 'wait');
  await answer('rm1', eid, plus(1));
  assert.deepEqual([(await card('plain', sent.body.id)).body.state, (await card('plain', sent.body.id)).body.date], ['promised', plus(1)]);
  await pool.query(`UPDATE arizalar.eta_requests SET promised_date=$2 WHERE id=$1`, [eid, plus(-2)]);
  const late = (await card('plain', sent.body.id)).body; assert.deepEqual([late.state, late.days, late.broken], ['broken', 2, 1]);
  await pool.query(`UPDATE arizalar.history SET status='Готов',closed=$1 WHERE request_id=102`, [plus(0)]);
  assert.deepEqual([(await card('plain', sent.body.id)).body.state, (await card('plain', sent.body.id)).body.open], ['closed', false]);
});

test('права: делятся только те, кто работает с запросами; чужая переписка закрыта; пересылка сохраняет карточку', async () => {
  const ch = await dm('oper', 'plain');
  for (const who of ['plain']) assert.equal((await post(who, ch, { ariza: '101' })).status, 403, who);
  assert.equal((await post('bm', await dm('bm', 'plain'), { ariza: '101' })).status, 403);
  assert.equal((await post('oper', ch, { ariza: '999' })).status, 404); assert.equal((await post('oper', ch, { ariza: '1; DROP' })).status, 404);
  assert.equal((await post('sup', ch, { ariza: '101' })).status, 403, 'не участник');
  const mid = (await post('oper', ch, { ariza: '101' })).body.id;
  assert.equal((await pool.query('SELECT body FROM chat_messages WHERE id=$1', [mid])).rows[0].body, 'Заявка 101');
  assert.equal((await card('sup', mid)).status, 404, 'карточку видят только участники чата');
  const other = await dm('plain', 'bm'), f = await call('plain', 'POST', `/api/chat/message/${mid}/forward`, { to: other });
  assert.equal(f.status, 200); assert.deepEqual([(await card('bm', f.body.ids[0])).body.request, (await card('bm', f.body.ids[0])).body.full], ['101', false]);
  const text = (await post('oper', ch, { body: 'просто текст' })).body.id; assert.equal((await card('oper', text)).status, 404);
});
