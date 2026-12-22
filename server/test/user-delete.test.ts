// «Удалить навсегда»: ссылки на сотрудника не мешают удалению, история найма остаётся. БД portal_test_user_delete пересоздаётся.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import pg from 'pg';
import { createDb } from './helpers.js';

const base = process.env.TEST_DATABASE_URL || 'postgres://portal:portal@localhost:5432';
process.env.DATABASE_URL = `${base}/portal_test_user_delete`;
process.env.ADMIN_PASSWORD = 'admin-test-1';

let app: Awaited<ReturnType<typeof import('../src/app.js').buildApp>>;
let pool: pg.Pool;
let seed: typeof import('../src/seed.js');

before(async () => {
  const admin = new pg.Client({ connectionString: `${base}/postgres` });
  await admin.connect();
  await admin.query('DROP DATABASE IF EXISTS portal_test_user_delete WITH (FORCE)');
  await createDb(admin, 'portal_test_user_delete');
  await admin.end();
  const { migrate } = await import('../src/migrate.js');
  seed = await import('../src/seed.js');
  await migrate(false);
  await seed.ensureBase();
  app = await (await import('../src/app.js')).buildApp();
  pool = (await import('../src/db.js')).pool;
});
after(async () => { await app.close(); await pool.end(); });

async function login(l: string, password = 'demo12345') {
  const r = await app.inject({ method: 'POST', url: '/api/login', payload: { login: l, password } });
  assert.equal(r.statusCode, 200, `вход ${l}`);
  return { cookies: { [r.cookies[0].name]: r.cookies[0].value } };
}
const post = (who: object, url: string, payload: object) => app.inject({ method: 'POST', url, ...who, payload });
const val = async (sql: string, p: unknown[] = []) => (await pool.query(sql, p)).rows[0];
const mk = (l: string, roles = ['employee']) => seed.createUser({ login: l, name: `Имя ${l}`, roles, dept: 'call', password: 'demo12345', position: 'Оператор' }) as unknown as Promise<number>;
const del = async (id: number, name: string) => { await pool.query(`UPDATE users SET active=false,employment='dismissed' WHERE id=$1`, [id]); return post(await login('admin', 'admin-test-1'), `/api/org/users/${id}/delete`, { confirm_name: name }); };

test('Ни одна ссылка на users не блокирует удаление (новые таблицы — тоже: ON DELETE CASCADE или SET NULL)', async () => {
  const bad = (await pool.query(`SELECT c.conrelid::regclass::text||'.'||a.attname AS ref FROM pg_constraint c JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=ANY(c.conkey)
    WHERE c.contype='f' AND c.confrelid='users'::regclass AND (c.confdeltype NOT IN ('c','n') OR (c.confdeltype='n' AND a.attnotnull))`)).rows.map((r) => r.ref);
  assert.deepEqual(bad, []);
});

test('HR с историей найма удаляется; решения, журнал, просьбы, заявки и чаты остаются', async () => {
  const hr = await mk('hrdel', ['employee', 'hr']), head = await mk('headkeep', ['employee', 'head']);
  const v = (await val(`INSERT INTO hire_vacancies(title,hiring_manager_id) VALUES('В',$1) RETURNING id`, [hr])).id, a = (await val(`INSERT INTO hire_applicants(first_name) VALUES('Канд') RETURNING id`)).id;
  const p = (await val(`INSERT INTO hire_pipeline(applicant_id,vacancy_id,status_id) VALUES($1,$2,(SELECT min(id) FROM hire_statuses)) RETURNING id`, [a, v])).id;
  await pool.query(`INSERT INTO hire_approvals(pipeline_id,submitted_by,reviewer_id,summary,snapshot,status) VALUES($1,$2,$3,'и','{}','approved')`, [p, hr, head]);
  await pool.query(`INSERT INTO hire_flow_log(pipeline_id,step,by_id) VALUES($1,'phone',$2)`, [p, hr]);
  await pool.query(`INSERT INTO hire_vacancy_asks(vacancy_id,by_id,done_by,kind,text) VALUES($1,$2,$2,'note','т')`, [v, hr]);
  const rq = (await val(`INSERT INTO hire_requests(requester_id,data) VALUES($1,'{"title":"З"}') RETURNING id`, [hr])).id;
  await pool.query(`INSERT INTO hire_request_approvals(request_id,reviewer_id,status) VALUES($1,$2,'pending')`, [rq, hr]);
  await pool.query(`INSERT INTO chats(channel,kind,name,creator_id) VALUES('g:del','group','Ч',$1)`, [hr]);
  await pool.query(`INSERT INTO chat_invites(code,channel,created_by) VALUES('codedel1','g:del',$1)`, [hr]);
  const r = await del(hr, 'Имя hrdel'); assert.equal(r.statusCode, 200, r.body);
  assert.deepEqual(await val(`SELECT submitted_by,reviewer_id FROM hire_approvals WHERE pipeline_id=$1`, [p]), { submitted_by: null, reviewer_id: head });
  for (const [t, c] of [['hire_flow_log', 'by_id'], ['hire_vacancy_asks', 'by_id'], ['chat_invites', 'created_by']]) assert.equal((await val(`SELECT count(*)::int n FROM ${t} WHERE ${c} IS NULL`)).n, 1, t);
  assert.deepEqual(await val('SELECT status,reviewer_id FROM hire_request_approvals WHERE request_id=$1', [rq]), { status: 'unassigned', reviewer_id: null });
  // удалённый автор не прячет строки из списков
  await mk('hr2', ['employee', 'hr']); const who = await login('hr2'), get = async (url: string) => (await app.inject({ method: 'GET', url, ...who })).json();
  assert.equal((await get(`/api/hire/approvals?pipeline_id=${p}`)).approvals[0]?.submitted_name, 'удалённый сотрудник');
  assert.equal((await get('/api/hire/requests')).requests.find((x: any) => x.id === rq)?.requester, 'удалённый сотрудник');
  const dec = await post(who, `/api/hire/requests/${rq}/decline`, { note: 'нет' }); assert.equal(dec.statusCode, 200, dec.body);
});

test('Кандидат ждёт решения этого человека — 409, ничего не стёрто; после решения удаляется', async () => {
  const boss = await mk('headdel', ['employee', 'head']);
  const p = (await val('SELECT min(id) AS id FROM hire_pipeline')).id;
  const h = (await val(`INSERT INTO hire_approvals(pipeline_id,reviewer_id,summary,snapshot) VALUES($1,$2,'и','{}') RETURNING id`, [p, boss])).id;
  const r = await del(boss, 'Имя headdel'); assert.deepEqual([r.statusCode, r.json()], [409, { error: 'pending_approvals', count: 1 }]);
  assert.ok(await val('SELECT 1 FROM users WHERE id=$1', [boss]));
  await pool.query(`UPDATE hire_approvals SET status='rejected',reason='нет',decided_at=now() WHERE id=$1`, [h]); assert.equal((await del(boss, 'Имя headdel')).statusCode, 200);
});

test('Чаты: сообщения удалённого остаются под именем «Удалённый аккаунт», личное и ничьё стирается', async () => {
  const gone = await mk('chatgone'), keep = await mk('chatkeep'), G = 'Удалённый аккаунт';
  const a = await login('chatgone'), b = await login('chatkeep');
  const say = async (who: object, ch: string, body: string, extra = {}) => { const r = await post(who, `/api/chat/${encodeURIComponent(ch)}`, { body, ...extra }); assert.equal(r.statusCode, 200, r.body); return r.json().id as number; };
  const get = async (url: string) => { const r = await app.inject({ method: 'GET', url, ...b }); assert.equal(r.statusCode, 200, r.body); return r.json(); };
  const dm = (await post(a, '/api/chat/dm', { user_id: keep })).json().channel as string;
  await pool.query(`INSERT INTO chats(channel,kind,name) VALUES('g:gone','group','Группа')`);
  await pool.query(`INSERT INTO chat_members(channel,user_id) VALUES('g:gone',$1),('g:gone',$2)`, [gone, keep]);
  const first = await say(a, dm, 'привет из прошлого'), inGroup = await say(a, 'g:gone', 'сообщение в группе');
  const reply = await say(b, 'g:gone', 'ответ', { reply_to: inGroup });
  await say(a, `saved:${gone}`, 'личная заметка');
  assert.equal((await post(b, `/api/chat/message/${first}/forward`, { to: 'g:gone' })).statusCode, 200);
  const r = await del(gone, 'Имя chatgone'); assert.equal(r.statusCode, 200, r.body);

  const c = (await get('/api/chat/channels')).channels.find((x: any) => x.id === dm);
  assert.deepEqual([c.name_ru, c.name_uz, c.peer.id, c.peer.active, c.peer.online, c.last_body], [G, 'O‘chirilgan hisob', null, false, false, 'привет из прошлого']);
  const m = (await get(`/api/chat/${encodeURIComponent(dm)}`)).messages.find((x: any) => x.id === String(first) || x.id === first);
  assert.deepEqual([m.author, m.user_id, m.former, m.body], [G, null, true, 'привет из прошлого']);
  const g = (await get('/api/chat/g%3Agone')).messages;
  assert.equal(g.find((x: any) => Number(x.id) === Number(reply)).reply_author, G);
  assert.equal(g.find((x: any) => x.fwd_from)?.fwd_from, G);
  assert.deepEqual(g.find((x: any) => x.system?.type === 'left')?.system, { type: 'left', actor: G, names: [G] });
  assert.equal((await get(`/api/chat/search?q=${encodeURIComponent('прошлого')}`)).messages.some((x: any) => x.author === G), true);
  assert.equal((await post(b, `/api/chat/${encodeURIComponent(dm)}`, { body: 'ау' })).statusCode, 409);
  assert.equal((await val('SELECT count(*)::int n FROM chat_messages WHERE channel=$1', [`saved:${gone}`])).n, 0);

  // непрочитанное от удалённого продолжает считаться
  await pool.query('UPDATE chat_reads SET last_id=0 WHERE user_id=$1 AND channel=$2', [keep, dm]);
  assert.equal((await get('/api/notify')).chat[dm]?.n, 1);

  // удалили и второго — переписку больше некому открыть
  assert.equal((await del(keep, 'Имя chatkeep')).statusCode, 200);
  assert.equal((await val('SELECT count(*)::int n FROM chat_messages WHERE channel=$1', [dm])).n, 0);
  assert.equal((await val(`SELECT count(*)::int n FROM chat_messages WHERE channel='g:gone' AND system IS NULL`)).n, 3);
});
