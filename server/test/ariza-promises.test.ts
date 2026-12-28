// Нарушенные обещания и повторные обращения: один запрос на заявку, счётчики, новая дата с причиной, сообщения в 9:00 и 14:00, старший менеджер.
import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import pg from 'pg';
import { createDb } from './helpers.js';

const base = process.env.TEST_DATABASE_URL || 'postgres://portal:portal@localhost:5432';
process.env.DATABASE_URL = `${base}/portal_test_ariza_promises`;
process.env.ADMIN_PASSWORD = 'admin-test-1';
process.env.UPLOAD_DIR = '/tmp/portal-test-uploads-ariza-promises';

let app: any, pool: pg.Pool, core: any, N: typeof import('../src/arizalar/notices.js'), setPush: any;
const id: Record<string, number> = {}, ck: Record<string, any> = {}, sent: any[] = [];
const PEOPLE: Record<string, any> = { rm1: { role: 'manager', regions: [1] }, rm2: { role: 'manager', regions: [2] }, oper: { role: 'operator' }, oper2: { role: 'operator' }, big: { role: 'senior' }, sup: { role: 'supervisor' } };
const plus = (n: number) => new Date(Date.parse(core.today()) + n * 864e5).toISOString().slice(0, 10);

before(async () => {
  const c = new pg.Client({ connectionString: `${base}/postgres` });
  await c.connect(); await c.query('DROP DATABASE IF EXISTS portal_test_ariza_promises WITH (FORCE)'); await createDb(c, 'portal_test_ariza_promises'); await c.end();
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
  await pool.query(`INSERT INTO user_push_subs(user_id,endpoint,keys) VALUES($1,'https://push.test/rm1','{"p256dh":"a","auth":"b"}')`, [id.rm1]);
  setPush(async (_s: any, p: string) => { sent.push(JSON.parse(p)); });
});
after(async () => { setPush(null); await app.close(); await pool.end(); });
beforeEach(async () => { await pool.query(`DELETE FROM arizalar.eta_requests; DELETE FROM notifications; DELETE FROM settings WHERE key='ariza_slot'`); sent.length = 0; });

async function login(l: string, p = 'demo12345') { const r = await app.inject({ method: 'POST', url: '/api/login', payload: { login: l, password: p } }); assert.equal(r.statusCode, 200, r.body); return { [r.cookies[0].name]: r.cookies[0].value }; }
const call = async (who: string, method: string, url: string, payload?: any) => { const r = await app.inject({ method, url, cookies: ck[who], payload }); return { status: r.statusCode, body: JSON.parse(r.body) }; };
const bell = async (who: string) => (await pool.query(`SELECT title,body FROM notifications WHERE user_id=$1 AND kind='ariza' ORDER BY id`, [id[who]])).rows as { title: string; body: string }[];
const ask = (who: string, rid: number, category = 'info', note = '') => call(who, 'POST', `/api/ariza/requests/${rid}/eta`, { category, note });
const lists = async (who: string) => (await call(who, 'GET', '/api/ariza/eta')).body;
const answer = (who: string, eid: number, date: string, note = '') => call(who, 'PUT', `/api/ariza/eta/${eid}`, { date, note });
/** Ответ, данный раньше: дата и время ответа задаются прямо. */
const promised = (eid: number, date: string, at: string) => pool.query(`UPDATE arizalar.eta_requests SET status='answered',answered_by=$4,user_id=$5,answered_at=$3,promised_date=$2 WHERE id=$1`, [eid, date, at, `#${id.rm1}`, id.rm1]);

test('повторное обращение: второго запроса нет, причина и история обновились, менеджеру — не чаще раза в 3 часа', async () => {
  const eid = (await ask('oper', 101, 'info', 'первый звонок')).body.id;
  assert.equal((await bell('rm1')).length, 1);
  const again = await ask('oper2', 101, 'urgent', 'кричит');
  assert.deepEqual([again.status, again.body], [200, { id: eid, again: true, notified: false, asks: 2 }]);
  assert.equal((await bell('rm1')).length, 1, 'только что спрашивали: лишнего сообщения нет');
  await pool.query(`UPDATE arizalar.eta_requests SET requested_at=now()-interval '4 hours'`);
  assert.deepEqual((await ask('sup', 101, 'repeat')).body, { id: eid, again: true, notified: true, asks: 3 });
  assert.match((await bell('rm1')).at(-1)!.title, /Клиент спрашивает снова: заявка 101/);
  assert.equal((await ask('oper', 101, 'repeat')).body.notified, false);
  const [r] = (await lists('rm1')).pending;
  assert.deepEqual([r.asks, r.category, r.note, r.requestedBy, r.lastAsk.by], [4, 'repeat', 'кричит', 'Имя oper', 'Имя oper']);
  assert.equal((await pool.query('SELECT count(*)::int AS n FROM arizalar.eta_requests')).rows[0].n, 1);
  assert.deepEqual((await pool.query('SELECT category,note FROM arizalar.eta_asks ORDER BY id')).rows.map((x) => [x.category, x.note]), [['info', 'первый звонок'], ['urgent', 'кричит'], ['repeat', ''], ['repeat', '']]);
  assert.match((await pool.query(`SELECT details FROM arizalar.audit WHERE user_login=$1 ORDER BY id DESC LIMIT 1`, [`#${id.oper2}`])).rows[0].details, /yana so‘radi, 2-marta \[urgent\] \(кричит\)/);
  // спросивший повторно видит запрос у себя и получает ответ
  assert.equal((await lists('oper2')).pending.length, 1); assert.equal((await call('oper2', 'POST', `/api/ariza/eta/${eid}/comments`, { text: 'ждём' })).status, 200);
  await answer('rm1', eid, plus(1));
  for (const who of ['oper', 'oper2']) assert.match((await bell(who)).at(-1)!.title, /Заявка 101: срок/, who);
  assert.equal((await lists('oper2')).fresh.length, 1);
});

test('двойное нажатие — одно обращение; чаще спрашивают — выше в очереди, срочное — первым', async () => {
  await ask('oper', 101); await ask('oper', 102, 'overdue'); await ask('oper', 103, 'urgent');
  await ask('oper', 101, 'repeat');
  assert.equal((await lists('rm1')).pending.find((r: any) => r.request === '101').asks, 1, 'исправил причину в ту же минуту');
  await ask('oper2', 101, 'info');
  assert.deepEqual((await lists('rm1')).pending.map((r: any) => [r.request, r.asks]), [['103', 1], ['101', 2], ['102', 1]]);
});

test('обещание нарушено: новая дата в том же запросе, причина обязательна, счётчик растёт', async () => {
  const eid = (await ask('oper', 101)).body.id;
  await answer('rm1', eid, plus(2));
  assert.equal((await answer('rm1', eid, plus(1), 'раньше')).status, 400, 'срок ещё не прошёл');
  await promised(eid, plus(-1), `${plus(-3)}T10:00:00+05:00`);
  const [r] = (await lists('rm1')).answered;
  assert.deepEqual([r.turn, r.broken], ['reply', 1]); assert.equal((await lists('sup')).answered[0].turn, 'wait');
  assert.equal((await call('rm1', 'GET', '/api/ariza/count')).body.eta, 1);
  assert.match((await call('rm1', 'POST', `/api/ariza/eta/${eid}/no-reply`)).body.message, /выберите дату/);
  assert.deepEqual((await ask('oper2', 101, 'repeat')).body.id, eid, 'клиент звонит снова: запрос тот же');
  assert.match((await answer('rm1', eid, plus(0))).body.message, /причину/); assert.equal((await answer('rm2', eid, plus(1), 'x')).status, 400);
  assert.equal((await answer('rm1', eid, plus(1), 'ждём деталь')).status, 200);
  const now = (await lists('sup')).answered[0];
  assert.deepEqual([now.id, now.promisedDate, now.replyNote, now.broken, now.moved, now.turn], [eid, plus(1), 'ждём деталь', 1, 1, 'done']);
  await promised(eid, plus(-1), `${plus(-2)}T10:00:00+05:00`);
  assert.deepEqual((await pool.query('SELECT count(*)::int AS n FROM arizalar.eta_requests')).rows[0].n, 1);
});

test('новый запрос из дашборда поверх нарушенного: старая карточка закрыта, счёт обещаний продолжается', async () => {
  const eid = (await ask('oper', 101)).body.id;
  await promised(eid, plus(-1), `${plus(-3)}T10:00:00+05:00`);
  await pool.query(`INSERT INTO arizalar.eta_requests(request_id,requested_by,category) VALUES(101,$1,'overdue')`, [`#${id.oper}`]);
  const l = await lists('rm1');
  assert.deepEqual([l.pending[0].broken, l.pending[0].asks, l.answered[0].turn], [1, 2, 'done']);
  assert.equal((await answer('rm1', eid, plus(1), 'x')).status, 400, 'ответ — в новом запросе');
  assert.match((await answer('rm1', l.pending[0].id, plus(1))).body.message, /причину/);
});

const at = (s: string) => N.remind(new Date(`${s}+05:00`));
const pushes = () => sent.filter((p) => p.url.endsWith('/broken')).map((p) => p.title);
test('сообщения: в 9:00 следующего рабочего дня одним сообщением, в 14:00 повтор, в воскресенье тишина', async () => {
  // 2026-06-06 — суббота, 2026-06-08 — понедельник
  for (const rid of [101, 102]) await promised((await ask('oper', rid)).body.id, '2026-06-06', '2026-06-04T10:00:00+05:00');
  await pool.query('DELETE FROM notifications'); sent.length = 0;
  await at('2026-06-06T15:00:00'); await at('2026-06-07T10:00:00'); await at('2026-06-08T08:59:00');
  assert.deepEqual([pushes(), await bell('oper')], [[], []]);
  await at('2026-06-08T09:00:10'); await at('2026-06-08T09:30:00');
  assert.deepEqual((await bell('rm1')).map((x) => x.title), ['Обещанный срок прошёл, заявок: 2']); assert.match((await bell('rm1'))[0].body, /101, 102|102, 101/);
  assert.deepEqual((await bell('oper')).map((x) => x.title), ['Срок прошёл, заявка открыта: 2']);
  assert.deepEqual([(await bell('oper2')).length, (await bell('big')).length, (await bell('rm2')).length], [0, 0, 0]);
  await at('2026-06-08T14:00:10'); await at('2026-06-08T14:01:00');
  assert.equal(pushes().length, 2, 'в 9:00 и в 14:00'); assert.equal((await bell('rm1')).length, 1, 'повтор — только push'); assert.equal((await bell('oper')).length, 1);
  // рабочий день без новой даты — старшему, один раз
  await at('2026-06-09T09:00:05'); await at('2026-06-09T14:00:05');
  assert.equal((await bell('big')).length, 1); assert.match((await bell('big'))[0].body, /Нет ответа рабочий день: 10/);
});

test('старшему менеджеру: второе нарушение сразу, молчание на запрос — через рабочий день; новый ответ начинает отсчёт заново', async () => {
  const eid = (await ask('oper', 101)).body.id;
  await promised(eid, '2026-06-02', '2026-06-01T10:00:00+05:00'); await promised(eid, '2026-06-04', '2026-06-03T10:00:00+05:00');
  await pool.query('DELETE FROM notifications');
  await at('2026-06-05T09:00:05');
  assert.equal((await bell('big')).length, 1); assert.match((await bell('big'))[0].body, /Нарушено повторно: 101/);
  await at('2026-06-05T14:00:05'); assert.equal((await bell('big')).length, 1);
  await promised(eid, '2026-06-05', '2026-06-05T15:00:00+05:00'); await at('2026-06-06T09:00:05');
  assert.equal((await bell('big')).length, 2, 'третье нарушение — снова');
  await pool.query('DELETE FROM arizalar.eta_requests; DELETE FROM notifications');
  await ask('oper', 201); await pool.query(`UPDATE arizalar.eta_requests SET requested_at='2026-06-08T12:00:00+05:00'`);
  await at('2026-06-09T09:00:05'); assert.equal((await bell('big')).length, 0); await at('2026-06-09T14:00:05'); assert.equal((await bell('big')).length, 1);
});

test('рабочий день считается без выходных и ночей', () => {
  const f = (s: string) => new Date(N.afterWorkday(new Date(`${s}+05:00`)).getTime() + 5 * 36e5).toISOString().slice(0, 16);
  assert.deepEqual([f('2026-06-08T12:00:00'), f('2026-06-06T12:00:00'), f('2026-06-07T12:00:00'), f('2026-06-08T20:00:00'), f('2026-06-08T07:00:00')],
    ['2026-06-09T12:00', '2026-06-08T12:00', '2026-06-09T09:00', '2026-06-10T09:00', '2026-06-09T09:00']);
});

test('один срок нескольким: чужая и уже отвеченная не мешают остальным, оператору — одно сообщение, без роли нельзя', async () => {
  const many = (who: string, ids: unknown, date: string, note = '') => call(who, 'POST', '/api/ariza/eta/answers', { ids, date, note });
  const a = (await ask('oper', 101)).body.id, b = (await ask('oper', 102)).body.id, other = (await ask('oper2', 201)).body.id;
  await pool.query('DELETE FROM notifications');
  for (const who of ['oper', 'big', 'sup']) assert.equal((await many(who, [a], plus(1))).status, 403, who);
  for (const bad of [[], 'x', [1.5], Array.from({ length: 51 }, (_, i) => i + 1)]) assert.equal((await many('rm1', bad, plus(1))).status, 400);
  const far = (await many('rm1', [a, b], plus(5))).body; assert.deepEqual([far.done, far.failed.length], [[], 2], 'дольше 3 дней — с причиной');
  const r = (await many('rm1', [a, b, b, other], plus(1), 'деталь едет')).body;
  assert.deepEqual([r.done, r.failed.map((f: any) => f.id)], [[a, b], [other]]);
  const rows = (await pool.query('SELECT id,status,promised_date AS d,reply_note AS n,user_id AS u FROM arizalar.eta_requests ORDER BY id')).rows;
  assert.deepEqual(rows.map((x) => [x.id, x.status, x.d, x.u]), [[a, 'answered', plus(1), id.rm1], [b, 'answered', plus(1), id.rm1], [other, 'pending', null, null]]);
  const got = await bell('oper'); assert.equal(got.length, 1); assert.match(got[0].title, /заявок: 2$/); assert.match(got[0].body, /101, 102 · деталь едет/);
  assert.equal((await bell('oper2')).length, 0);
  // нарушенное обещание: без причины отказ только по нему
  const c = (await ask('oper', 201)).body.id; assert.equal(c, other);
  await pool.query(`UPDATE arizalar.eta_requests SET promised_date=$2 WHERE id=$1`, [a, plus(-1)]);
  assert.deepEqual((await many('rm1', [a], plus(1))).body.done, []); assert.deepEqual((await many('rm1', [a], plus(1), 'ждём склад')).body.done, [a]);
});

test('напомнить о нескольких: менеджеру одно сообщение, недавние и отвеченные пропускаются, чужой запрос оператору не виден', async () => {
  const many = (who: string, ids: unknown) => call(who, 'POST', '/api/ariza/eta/reminders', { ids });
  const a = (await ask('oper', 101)).body.id, b = (await ask('oper', 102)).body.id, c = (await ask('oper2', 201)).body.id;
  await pool.query('DELETE FROM notifications');
  assert.equal((await many('rm1', [a])).status, 403, 'менеджер сам себе не напоминает');
  for (const bad of [[], 'x', [0], [1.5]]) assert.equal((await many('sup', bad)).status, 400);
  const one = (await many('oper', [a, c])).body; assert.deepEqual([one.done, one.failed.map((f: any) => f.id)], [[a], [c]]);
  assert.match((await bell('rm1'))[0].title, /заявка 101$/);
  await pool.query(`DELETE FROM notifications; UPDATE arizalar.eta_requests SET reminded_at=NULL`);
  const r = (await many('sup', [a, b, c])).body; assert.deepEqual([r.done, r.failed], [[a, b, c], []]);
  const got = await bell('rm1'); assert.equal(got.length, 1); assert.match(got[0].title, /заявок: 2$/); assert.match(got[0].body, /101, 102/);
  assert.equal((await bell('rm2')).length, 1);
  assert.deepEqual((await many('sup', [a, b])).body.done, [], 'не чаще раза в 3 часа'); assert.equal((await bell('rm1')).length, 1);
});

/** Ответ дан h часов назад, обещанный день ещё впереди. */
const kept = async (rid: number, date: string, h = 4) => { const eid = (await ask('oper', rid)).body.id; await pool.query(`UPDATE arizalar.eta_requests SET requested_at=now()-interval '9 hours' WHERE id=$1`, [eid]); await pool.query(`UPDATE arizalar.eta_asks SET at=now()-interval '9 hours' WHERE eta_id=$1`, [eid]); await promised(eid, date, new Date(Date.now() - h * 36e5).toISOString()); await pool.query('DELETE FROM notifications'); return eid; };

test('ускорить до срока: новый запрос, прежняя дата в силе, менеджер подтверждает её без причины', async () => {
  const first = await kept(101, plus(5)), r = await ask('oper2', 101, 'repeat', 'клиент уезжает');
  assert.equal(r.status, 200); assert.notEqual(r.body.id, first); assert.equal(r.body.again, false);
  const got = await bell('rm1'); assert.match(got[0].title, /Просят ускорить: заявка 101/); assert.match(got[0].body, new RegExp(plus(5).split('-').reverse().join('\\.')));
  const l = await lists('rm1');
  assert.deepEqual([l.pending[0].priorDate, l.pending[0].asks, l.pending[0].broken, l.answered[0].superseded, l.answered[0].turn], [plus(5), 2, 0, true, 'done']);
  assert.deepEqual((await ask('sup', 101, 'info')).body.id, r.body.id, 'пока ждут ответа, третьего запроса нет');
  assert.match((await answer('rm1', r.body.id, plus(6))).body.message, /Позже обещанного/);
  assert.equal((await answer('rm1', r.body.id, plus(5))).status, 200, 'срок в силе: причина не нужна, хотя это дольше 3 дней');
  const now = (await lists('sup')).answered[0];
  assert.deepEqual([now.promisedDate, now.moved, now.broken, now.priorDate], [plus(5), 0, 0, null]);
});

test('ускорить можно через 3 часа после ответа; срочно — сразу, но раз в день', async () => {
  await kept(101, plus(3), 1);
  assert.match((await ask('oper', 101, 'repeat')).body.message, /недавно ответил/);
  const r = await ask('oper', 101, 'urgent'); assert.equal(r.status, 200);
  assert.equal((await answer('rm1', r.body.id, plus(1))).status, 200, 'раньше обещанного — без причины');
  assert.match((await ask('oper2', 101, 'urgent')).body.message, /уже просили срочно/);
  await pool.query(`UPDATE arizalar.eta_requests SET answered_at=now()-interval '4 hours' WHERE id=$1`, [r.body.id]);
  assert.equal((await ask('oper2', 101, 'info')).status, 200);
});

test('перенос до срока: второй — старшему менеджеру, нарушением не считается', async () => {
  await kept(101, plus(1));
  let r = (await ask('oper', 101, 'repeat')).body.id;
  await answer('rm1', r, plus(2), 'ждём деталь'); assert.equal((await bell('big')).length, 0);
  await pool.query(`UPDATE arizalar.eta_requests SET answered_at=now()-interval '3 hours 5 minutes' WHERE id=$1`, [r]);
  r = (await ask('oper', 101, 'repeat')).body.id;
  assert.equal((await call('rm1', 'POST', '/api/ariza/eta/answers', { ids: [r], date: plus(3), note: 'деталь не пришла' })).body.done.length, 1);
  const got = await bell('big'); assert.equal(got.length, 1); assert.match(got[0].title, /Срок переносят снова: заявка 101/);
  const now = (await lists('sup')).answered[0]; assert.deepEqual([now.moved, now.broken], [2, 0]);
});

test('просьба ускорить: напоминания раз в 3 часа, а когда обещанный день прошёл — обычный порядок', async () => {
  const eid = (await ask('oper', 101)).body.id;
  await promised(eid, '2026-06-09', '2026-06-05T10:00:00+05:00');
  await pool.query(`INSERT INTO arizalar.eta_requests(request_id,requested_by,category,requested_at) VALUES(101,$1,'repeat','2026-06-08T10:00:00+05:00')`, [`#${id.oper}`]);
  await pool.query('DELETE FROM notifications'); sent.length = 0;
  const waits = () => sent.filter((p) => p.url.endsWith('/wait')).length;
  await at('2026-06-08T10:06:00'); await at('2026-06-08T12:50:00'); assert.equal(waits(), 0);
  await at('2026-06-08T13:00:00'); await at('2026-06-08T13:06:00'); assert.equal(waits(), 1);
  await at('2026-06-10T09:00:05');
  assert.match((await bell('rm1'))[0].title, /Обещанный срок прошёл, заявок: 1/); assert.match((await bell('oper'))[0].title, /Срок прошёл/);
  const n = waits(); await at('2026-06-10T09:06:00'); assert.equal(waits(), n + 1, 'снова каждые 5 минут');
});
