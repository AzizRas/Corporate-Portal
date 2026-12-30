// Умный кэш ответов ИИ: повтор и похожий вопрос без дорогой модели, пересказ, устаревание, права отделов, лимит, отчёт о расходах.
// Запуск: npx tsx --test test/ai-answers.test.ts (БД portal_test_aianswers пересоздаётся)
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import pg from 'pg';
import { createDb } from './helpers.js';

const base = process.env.TEST_DATABASE_URL || 'postgres://portal:portal@localhost:5432';
process.env.DATABASE_URL = `${base}/portal_test_aianswers`;
process.env.ADMIN_PASSWORD = 'admin-test-1';
for (const k of ['ANTHROPIC_API_KEY', 'OPENROUTER_MODEL', 'TYPESAFE_API_KEY', 'EMBED_MODEL', 'KB_MODEL', 'AI_SMALL_MODEL']) delete process.env[k];
process.env.OPENROUTER_API_KEY = 'k';

let app: Awaited<ReturnType<typeof import('../src/app.js').buildApp>>, pool: pg.Pool;
let rag: typeof import('../src/kb-rag.js'), ans: typeof import('../src/ai-answers.js'), ai: typeof import('../src/ai.js');
const realFetch = globalThis.fetch;
const calls: { kind: 'answer' | 'match' | 'variants'; body: any }[] = [];
let reply = 'Здравствуйте! Вернуть товар можно в течение 14 дней.', same = 1, variants = ['Срок возврата — 14 дней, возьмите чек [1].', 'Вернуть можно: на это есть 14 дней и нужен чек [1].', 'Возврат за 30 дней [1].'];
const kinds = () => calls.map((c) => c.kind);

let intent: any = { action: 'none' };
before(async () => {
  const admin = new pg.Client({ connectionString: `${base}/postgres` });
  await admin.connect();
  await admin.query('DROP DATABASE IF EXISTS portal_test_aianswers WITH (FORCE)');
  await createDb(admin, 'portal_test_aianswers');
  await admin.end();
  const { migrate } = await import('../src/migrate.js'), seed = await import('../src/seed.js');
  await migrate(false); await seed.ensureBase(); await seed.seedDemo();
  rag = await import('../src/kb-rag.js'); ans = await import('../src/ai-answers.js'); ai = await import('../src/ai.js');
  app = await (await import('../src/app.js')).buildApp();
  pool = (await import('../src/db.js')).pool;
  const sec = (await pool.query('SELECT id FROM kb_sections ORDER BY id LIMIT 1')).rows[0].id;
  await pool.query(`INSERT INTO kb_articles(section_id,title_ru,title_uz,body_ru,body_uz,status) VALUES($1,'Возврат товара','','Возврат товара оформляется в течение 14 дней по чеку.','','published')`, [sec]);
  await rag.reindexStale();
  globalThis.fetch = (async (url: any, init: any) => {
    if (!String(url).includes('openrouter.ai')) return realFetch(url, init);
    const body = JSON.parse(init.body), sys = JSON.stringify(body.messages[0]);
    const kind = sys.includes('Ты определяешь') ? 'intent' : sys.includes('сравниваешь вопросы') ? 'match' : sys.includes('Перескажи ответ') ? 'variants' : 'answer';
    calls.push({ kind, body });
    const content = kind === 'intent' ? intent : kind === 'match' ? { same } : kind === 'variants' ? { variants } : { answer: 'Возврат оформляется 14 дней по чеку [1].', reply, citations: [1], grounded: true };
    return { ok: true, json: async () => ({ choices: [{ message: { content: JSON.stringify(content) } }], usage: { prompt_tokens: 100, completion_tokens: 50, cost: kind === 'answer' ? 0.01 : 0.0001 } }) } as any;
  }) as any;
});
after(async () => { globalThis.fetch = realFetch; delete process.env.OPENROUTER_API_KEY; await app.close(); await pool.end(); });

async function login(l: string, p = 'demo12345') {
  const r = await app.inject({ method: 'POST', url: '/api/login', payload: { login: l, password: p } });
  assert.equal(r.statusCode, 200, `вход ${l}`);
  return { cookies: { [r.cookies[0].name]: r.cookies[0].value } };
}
const ask = async (who: any, question: string) => { calls.length = 0; const r = await app.inject({ method: 'POST', url: '/api/kb/ask', payload: { question }, ...who }); assert.equal(r.statusCode, 200, r.body); return r.json(); };
const Q = 'За сколько дней можно вернуть товар?';

test('чистые функции: запись вопроса, проверка фактов пересказа, личные данные', () => {
  assert.equal(ans.normQuestion('Скажите, пожалуйста: КАК вернуть товар?!'), ans.normQuestion('как вернуть товар'));
  assert.notEqual(ans.normQuestion('можно вернуть'), ans.normQuestion('не можно вернуть'));
  assert.equal(ans.normQuestion('Qaytarish bo‘ladimi'), ans.normQuestion("qaytarish bo'ladimi?"));
  assert.ok(ans.sameFacts('1. Срок 14 дней [1].\n2. Нужен чек [2].', 'Есть 14 дней [1], возьмите чек [2].'), 'номера списка — не факты');
  assert.ok(!ans.sameFacts('Срок 14 дней [1].', 'Срок 15 дней [1].')); assert.ok(!ans.sameFacts('Срок 14 дней [1].', 'Срок 14 дней.'));
  assert.ok(ans.isPersonal('клиент +998 90 123-45-67')); assert.ok(!ans.isPersonal('возврат за 14 дней'));
});

test('Sonnet 5.5 и Haiku 5.5: усилие рассуждения задано явно, чужим моделям ничего не шлём', () => {
  assert.deepEqual(ai.quietReasoning('anthropic/claude-sonnet-5.5'), { effort: 'low', extra: 1500 });
  assert.deepEqual(ai.quietReasoning('anthropic/claude-haiku-5.5'), { effort: 'none', extra: 0 });
  assert.equal(ai.quietReasoning('anthropic/claude-sonnet-4.5'), null); assert.equal(ai.quietReasoning('google/gemini-3.5-flash'), null);
});

test('повтор: дорогая модель вызывается один раз, дальше ответ из БД каждый раз другими словами', async () => {
  const op1 = await login('op1'), op2 = await login('op3');
  const a = await ask(op1, Q);
  assert.deepEqual(kinds(), ['answer']); assert.equal(a.grounded, true);
  const b = await ask(op2, 'за сколько дней можно вернуть товар');
  assert.deepEqual(kinds(), ['variants'], 'первый повтор готовит пересказы одним дешёвым запросом');
  assert.equal(calls[0].body.model, 'anthropic/claude-haiku-5.5');
  assert.notEqual(b.answer, a.answer, 'op3, как и op1, работает на русском'); assert.deepEqual(b.citations, a.citations);
  const c = await ask(op1, Q);
  assert.deepEqual(kinds(), [], 'дальше — бесплатно'); assert.notEqual(c.answer, b.answer);
  const row = (await pool.query('SELECT * FROM ai_answers')).rows;
  assert.equal(row.length, 1); assert.equal(row[0].hits, 2);
  assert.deepEqual(row[0].variants, variants.slice(0, 2), 'вариант с чужой цифрой отброшен');
});

test('похожий вопрос сверяет дешёвая модель и запоминает формулировку; другое число и отказ модели — новый ответ', async () => {
  const op = await login('op1'), s = 'За сколько дней товар можно вернуть обратно?';
  same = 1; await ask(op, s); assert.deepEqual(kinds(), ['match']);
  await ask(op, s); assert.deepEqual(kinds(), [], 'формулировка запомнена');
  await ask(op, 'За 5 сколько дней можно вернуть товар?'); assert.deepEqual(kinds(), ['answer'], 'числа разные — даже не сверяем');
  same = 0; await ask(op, 'За сколько дней нельзя вернуть товар?'); assert.deepEqual(kinds(), ['match', 'answer']);
  await ask(op, 'Можно вернуть товар клиенту 998901234567?');
  assert.equal((await pool.query(`SELECT count(*)::int n FROM ai_answer_phrases WHERE question LIKE '%998901234567%'`)).rows[0].n, 0, 'номер клиента в кэш не попал');
});

test('лимит исчерпан: готовый ответ отдаётся, новый вопрос к модели не идёт; роль выключена — кэш молчит', async () => {
  const op = await login('op1'), adm = await login('admin', 'admin-test-1');
  const cfg = (p: unknown) => app.inject({ method: 'PUT', url: '/api/admin/ai/config', payload: p as any, ...adm });
  assert.equal((await cfg({ budget_month: 0.001 })).statusCode, 200);
  assert.equal((await ask(op, Q)).mode, 'ai'); assert.deepEqual(kinds(), []);
  assert.equal((await ask(op, 'Какой чек нужен для возврата?')).mode, 'extract'); assert.deepEqual(kinds(), []);
  await cfg({ budget_month: null, roles: { search: false } });
  assert.equal((await ask(op, Q)).mode, 'extract');
  await cfg({ budget_month: null, roles: {} });
});

test('предупреждение о лимите приходит администратору и руководителю отдела один раз', async () => {
  const adm = await login('admin', 'admin-test-1');
  const spent = Number((await pool.query('SELECT sum(cost) s FROM ai_usage')).rows[0].s);
  await app.inject({ method: 'PUT', url: '/api/admin/ai/config', payload: { budget_month: (spent + 0.01) / 0.9 }, ...adm });
  for (const t of ['a', 'b']) await ai.aiCall({ role: 'mentor', model: 'x/y', system: 'S', messages: [{ role: 'user', content: t }], helper: t === 'b' });
  const n = (await pool.query(`SELECT u.login, count(*)::int n FROM notifications n JOIN users u ON u.id=n.user_id WHERE n.kind='ai' AND n.title LIKE '%80%' GROUP BY 1`)).rows;
  assert.ok(n.some((x) => x.login === 'admin') && n.every((x) => x.n === 1), JSON.stringify(n));
  await app.inject({ method: 'PUT', url: '/api/admin/ai/config', payload: { budget_month: null }, ...adm });
});

test('«не помогло» убирает ответ у всех, чужую оценку сервер не принимает; изменённая статья обновляет ответ', async () => {
  const op1 = await login('op1'), op2 = await login('op3');
  const vote = (who: any, id: number) => app.inject({ method: 'POST', url: '/api/ai/feedback', payload: { role: 'search', ref: `kb:${id}`, helpful: false }, ...who });
  const a = await ask(op1, Q); assert.deepEqual(kinds(), []);
  await vote(op2, a.id); await ask(op2, Q); assert.deepEqual(kinds(), [], 'чужой ответ забраковать нельзя');
  await vote(op1, a.id); await ask(op2, Q); assert.deepEqual(kinds().filter((k) => k === 'answer'), ['answer'], 'модель спрошена заново, а не взят прежний текст');
  await ask(op2, Q); assert.ok(!kinds().includes('answer'));
  await pool.query(`UPDATE kb_articles SET body_ru=body_ru||' Исключение: техника.', updated_at=now() WHERE title_ru='Возврат товара'`);
  await rag.reindexStale();
  await ask(op2, Q); assert.ok(kinds().includes('answer'), 'статья изменилась — ответ новый');
});

test('закрытая статья: ответ отдела не уходит в другой отдел', async () => {
  const u = (await pool.query(`SELECT id, dept_id FROM users WHERE login='op1'`)).rows[0], none = async () => null;
  const sec = (await pool.query('SELECT id FROM kb_sections ORDER BY id LIMIT 1')).rows[0].id;
  const art = (await pool.query(`INSERT INTO kb_articles(section_id,title_ru,title_uz,body_ru,body_uz,status,dept_ids) VALUES($1,'Скидка','','Секрет','','published',$2) RETURNING id`, [sec, [u.dept_id]])).rows[0].id;
  await rag.reindexStale();
  const l = await ans.findAnswer(u, 'ru', 'какая секретная скидка', none);
  await ans.saveAnswer(l, 'ru', 'какая секретная скидка', 'Секрет [1]', [{ n: 1, article_id: art, title: 'Скидка' }], 0.01, none);
  assert.ok((await ans.findAnswer(u, 'ru', 'какая секретная скидка', none)).hit);
  assert.equal((await ans.findAnswer({ id: u.id, dept_id: null }, 'ru', 'какая секретная скидка', none)).hit, null);
});

test('расходы: руководитель отдела видит всю компанию, оператор и супервайзер — нет; настройки только у администратора', async () => {
  await pool.query(`INSERT INTO user_roles(user_id,role) SELECT id,'head' FROM users WHERE login='op3' ON CONFLICT DO NOTHING`);
  const get = async (l: string, url: string) => app.inject({ method: 'GET', url, ...(await login(l, l === 'admin' ? 'admin-test-1' : undefined)) });
  assert.equal((await get('op1', '/api/ai/spend')).statusCode, 403);
  const r = await get('op3', '/api/ai/spend'); assert.equal(r.statusCode, 200, r.body);
  const d = r.json(), sum = Number((await pool.query('SELECT sum(cost) s FROM ai_usage')).rows[0].s);
  assert.ok(Math.abs(d.total.cost - sum) < 1e-9); assert.ok(d.total.saved > 0 && d.total.cached > 0);
  for (const k of ['by_role', 'by_unit', 'by_day']) assert.ok(Math.abs(d[k].reduce((n: number, x: any) => n + x.cost, 0) - sum) < 1e-9, k);
  assert.equal((await get('op3', '/api/ai/spend?month=2026-13')).statusCode, 400);
  assert.equal((await get('op3', '/api/ai/spend?month=2020-01')).json().total.cost, 0);
  for (const u of ['/api/admin/ai/config', '/api/admin/ai/answers']) assert.equal((await get('op3', u)).statusCode, 403);
  const items = (await get('admin', '/api/admin/ai/answers')).json().items; assert.ok(items.length);
  const off = async () => app.inject({ method: 'POST', url: `/api/admin/ai/answers/${items[0].id}/off`, ...(await login('admin', 'admin-test-1')) });
  assert.equal((await off()).statusCode, 200); assert.equal((await off()).statusCode, 404);
});

test('текст клиенту: хранится вместе с ответом, повтор его не заказывает; лишнее число — текст не показываем', async () => {
  assert.equal(ans.safeReply('Срок 14 дней [1].', 'Вернём за 14 дней [1].'), 'Вернём за 14 дней.');
  assert.equal(ans.safeReply('Срок 14 дней [1].', 'Вернём за 3 дня'), ''); assert.equal(ans.safeReply('По чеку [1].', 'Это 1 день'), '', 'номер ссылки — не факт');
  const chat = async (l: string, content: string) => { calls.length = 0; const r = await app.inject({ method: 'POST', url: '/api/search/chat', payload: { messages: [{ role: 'user', content }] }, ...(await login(l)) }); assert.equal(r.statusCode, 200, r.body); return r.json(); };
  same = 0;
  const a = await chat('op1', 'Клиент хочет вернуть товар, что ему ответить?'); assert.equal(a.mode, 'kb', JSON.stringify(a)); assert.equal(a.reply, reply); assert.ok(kinds().includes('answer'));
  const b = await chat('op3', 'клиент хочет вернуть товар что ему ответить'); assert.equal(b.reply, reply); assert.ok(!kinds().includes('answer'));
});

test('с чего начать: сначала темы базы, вопрос одного человека коллегам не показан, вопрос двоих — показан только своему отделу', async () => {
  const get = async (l: string) => { const r = await app.inject({ method: 'GET', url: '/api/search/chat/start', ...(await login(l)) }); assert.equal(r.statusCode, 200, r.body); return r.json(); };
  await pool.query('DELETE FROM kb_answers'); await pool.query('DELETE FROM ai_answers');
  const t = await get('op1'); assert.equal(t.kind, 'topics'); assert.ok(t.items.length > 0 && t.items.length <= 4);
  const [u, w] = (await pool.query(`SELECT id, dept_id FROM users WHERE login IN ('op1','op3') ORDER BY login`)).rows, none = async () => null;
  await pool.query('UPDATE users SET dept_id=$2 WHERE id=$1', [w.id, u.dept_id]);
  const add = async (text: string, by: number[]) => {
    const id = await ans.saveAnswer(await ans.findAnswer(u, 'ru', text, none), 'ru', text, 'Ответ', [], 0.01, none);
    for (const x of by) await pool.query(`INSERT INTO kb_answers(user_id,question,answer,grounded,mode,ai_answer_id) VALUES($1,$2,'Ответ',true,'ai',$3)`, [x, text, id]);
  };
  await add('Первый общий вопрос', [u.id, w.id]); await add('Личный вопрос одного', [u.id, u.id, u.id]); await add('Второй общий вопрос', [w.id, u.id, u.id]);
  assert.deepEqual(await get('op1'), { kind: 'asked', items: ['Второй общий вопрос', 'Первый общий вопрос'] });
  assert.deepEqual(await ans.popularQuestions(null, 'ru'), []); assert.deepEqual(await ans.popularQuestions(u.dept_id, 'uz'), []);
});

test('команды: карточка без ИИ, имя в ИИ не уходит, вопрос руководителю не создаётся, право и тест проверяет сервер', async () => {
  const op = await login('op1'), post = (url: string, payload: any, who: any = op) => app.inject({ method: 'POST', url, payload, ...who });
  const me = (await pool.query(`SELECT id FROM users WHERE login='op1'`)).rows[0].id, mate = (await pool.query(`INSERT INTO users(login,name,pass_hash,node_id,dept_id) SELECT 'bakir1','TOSHEV BAKIR',pass_hash,node_id,dept_id FROM users WHERE id=$1 RETURNING id`, [me])).rows[0].id;
  const open = async () => Number((await pool.query('SELECT count(*) n FROM open_questions')).rows[0].n), was = await open();
  calls.length = 0;
  let r = (await post('/api/search/chat/act', { text: 'bakirga yoz' })).json().act;
  assert.deepEqual([r.kind, r.people.map((p: any) => p.id), r.body, r.guess], ['write', [mate], '', false]); assert.equal(calls.length, 0, 'модель не нужна'); assert.equal(await open(), was);
  r = (await post('/api/search/chat/act', { text: 'Bakirga ertaga kelmasligimni ayt' })).json().act;
  assert.equal(calls.length, 1); assert.ok(!/bakir/i.test(JSON.stringify(calls[0].body)), 'имя в ИИ не уходит'); assert.equal(r.body, 'Ertaga kelmasligimni', 'ИИ не дал текст — остаются слова сотрудника');
  assert.equal((await post('/api/search/chat/act', { text: 'Как оформить возврат товара?' })).json().act, null);
  assert.deepEqual((await post('/api/search/chat/act', { text: 'choyga chiqaman' })).json().act, { kind: 'break', pick: 'tea' });
  assert.equal((await pool.query('SELECT count(*)::int n FROM breaks WHERE user_id=$1', [me])).rows[0].n, 0, 'карточка сама ничего не делает');
  assert.equal((await post('/api/search/chat/rewrite', { text: 'Позвоните +998 90 123-45-67', style: 'polite' })).json().error, 'has_number');
  assert.equal((await post('/api/search/chat/rewrite', { text: 'x', style: 'drop' })).statusCode, 400);
  const ch = (await post('/api/chat/dm', { user_id: mate })).json().channel;
  for (let i = 0; i < 2; i++) assert.equal((await post(`/api/chat/${encodeURIComponent(ch)}`, { body: 'Salom', client_id: 'ai-test-1', via: 'ai' })).statusCode, 200);
  assert.equal((await pool.query('SELECT count(*)::int n FROM chat_messages WHERE channel=$1 AND system IS NULL', [ch])).rows[0].n, 1, 'двойное нажатие — одно сообщение');
  assert.ok((await pool.query(`SELECT 1 FROM audit_log WHERE user_id=$1 AND action='ai_action' AND target='message'`, [me])).rowCount);
  const { asksAi } = await import('../src/exam-guard.js'); assert.ok(asksAi('POST', '/api/search/chat/act') && asksAi('POST', '/api/search/chat/rewrite'));
});

test('команды 3–4: выходной, задача, вопрос руководству, группа, свободная просьба', async () => {
  const op = await login('op1'), boss = await login('rustam'), post = (url: string, payload: any, who: any = op) => app.inject({ method: 'POST', url, payload, ...who });
  const act = async (text: string, who: any = op) => { const r = await post('/api/search/chat/act', { text }, who); assert.equal(r.statusCode, 200, r.body); return r.json().act; };
  const count = async (sql: string) => Number((await pool.query(sql)).rows[0].n);
  calls.length = 0;
  let c = await act('5.02.2030 dam olmoqchiman'); assert.deepEqual([c.kind, c.mode, c.from, c.to_day], ['off', 'day', '2030-02-05', '2030-02-05']);
  c = await act('хочу отпуск с 05.02.2030 по 10.02.2030'); assert.deepEqual([c.mode, c.from, c.to_day], ['vacation', '2030-02-05', '2030-02-10']);
  assert.equal((await act('Madinaga vazifa ber: hisobot')).why, 'lead', 'не руководитель');
  const lead = (await pool.query(`SELECT id FROM users WHERE login='rustam'`)).rows[0].id;
  const { teamIds } = await import('../src/auth.js'), nodes = (await pool.query('SELECT id FROM users WHERE login=$1', ['op1'])).rows[0].id;
  await pool.query(`UPDATE users SET name='SOBIROV ELDOR' WHERE id=$1`, [nodes]);
  c = await act('Eldorga vazifa ber: hisobot tayyorla, 5.02.2030 gacha', boss); assert.equal(c.kind, 'task'); assert.equal(typeof teamIds, 'function');
  assert.deepEqual([c.people.map((p: any) => p.id), c.title, c.due], [[nodes], 'Hisobot tayyorla', '2030-02-05']);
  const was = await count('SELECT count(*) n FROM tasks');
  for (let i = 0; i < 2; i++) assert.equal((await post('/api/tasks', { user_ids: [nodes], title: c.title, due: c.due, via: 'ai', client_id: 'ai-t1' }, boss)).statusCode, 200);
  assert.equal(await count('SELECT count(*) n FROM tasks'), was + 1, 'повторное нажатие не создаёт вторую задачу');
  assert.equal((await pool.query(`SELECT body FROM notifications WHERE kind='task' ORDER BY id DESC LIMIT 1`)).rows[0].body, 'до 05.02.2030');
  c = await act('hisobot vazifasini bajardim'); assert.deepEqual(c.tasks.map((t: any) => t.title), ['Hisobot tayyorla']);
  c = await act('Rahbariyatga taklif: choyxona ochaylik'); assert.deepEqual([c.kind, c.ask, c.body], ['ask', 'suggestion', 'Choyxona ochaylik']);
  await post('/api/questions', { body: c.body, kind: c.ask, anonymous: true, via: 'ai' }); assert.equal(await count(`SELECT count(*) n FROM audit_log WHERE action='ai_action' AND target='question'`), 0, 'аноним не выдан журналом');
  c = await act('Umumiy guruhga yoz: yig‘ilish 10 da'); assert.equal(c.kind, 'group'); assert.deepEqual([c.groups.map((g: any) => g.id), c.body], [['general'], 'Yig‘ilish 10 da']); assert.ok(c.groups[0].n > 1);
  assert.equal(calls.length, 0, 'всё это без модели');
  intent = { action: 'write', to: '[X1]', body: 'Ertaga kela olmayman' };
  const other = (await pool.query(`UPDATE users SET name='NAZAROV DILSHOD' WHERE login='op2' RETURNING id`)).rows[0].id;
  c = await act('Ertaga kela olmayman, iltimos Dilshodni ogohlantirib qo‘y'); assert.deepEqual([c.kind, c.people.map((p: any) => p.id), c.body], ['write', [other], 'Ertaga kela olmayman']);
  assert.equal(calls.length, 1); assert.ok(!/dilshod/i.test(JSON.stringify(calls[0].body)), 'имя скрыто');
  intent = { action: 'delete_user', to: '[X1]' }; assert.equal(await act('iltimos Dilshodni ishdan ketkazib qo‘y'), null, 'неизвестное действие отброшено');
  intent = { action: 'task', to: '[X1]', title: 'x' }; assert.equal((await act('iltimos Dilshodga ishni topshirib qo‘y')).why, 'lead', 'право проверяет сервер, а не модель');
  intent = { action: 'off', from: '2020-01-01' }; assert.equal((await act('iltimos menga keyingi haftaga ruxsat kerak')).from, '', 'прошедшая дата не подставляется');
  void lead;
});

test('понимание фраз: простое — без модели, остальное разбирает модель с предысторией', async () => {
  const op = await login('op1'), act = async (text: string, before: any[] = [], extra = {}) => { const r = await app.inject({ method: 'POST', url: '/api/search/chat/act', payload: { text, before, ...extra }, ...op }); assert.equal(r.statusCode, 200, r.body); return r.json(); };
  const sent = () => JSON.stringify(calls.at(-1)!.body);
  calls.length = 0;
  const day = await act('bugun sana nechi?'); assert.equal(day.act.kind, 'say'); assert.ok(day.act.text.includes(String(new Date().getFullYear())));
  for (const s of ['salom', 'soat nechi', 'nima qila olasan', 'rahbarim kim']) assert.equal((await act(s)).act.kind, 'say', s);
  assert.match((await act('ertaga ishlaymanmi')).act.text, /ish kuni|dam olish|рабочий|выходной/);
  assert.equal(calls.length, 0, 'без модели');
  const me = (await pool.query(`SELECT id FROM users WHERE login='op1'`)).rows[0].id;
  const mate = (await pool.query(`INSERT INTO users(login,name,pass_hash,node_id,dept_id) SELECT 'zafar1','QODIROV ZAFAR',pass_hash,node_id,dept_id FROM users WHERE id=$1 RETURNING id`, [me])).rows[0].id;
  // «unga» — человек из прошлой карточки; имя остаётся на сервере
  intent = { action: 'write', to: '[P1]', body: 'Ertaga yuboraman' };
  let r = await act('unga yana yoz ertaga yuboraman', [{ q: 'Zafarga yoz: hisobot tayyor', card: { kind: 'write', to: mate, state: 'done', body: 'Hisobot tayyor' } }]);
  assert.deepEqual([r.act.kind, r.act.people.map((p: any) => p.id), r.act.body, r.act.fix], ['write', [mate], 'Ertaga yuboraman', undefined]); assert.ok(!/zafar|qodirov/i.test(sent()), 'имя скрыто и в предыстории'); assert.ok(sent().includes('[P1]'));
  intent = { action: 'off', mode: 'day', from: '2020-01-01', fix: true };
  r = await act('yo‘q, 5.02.2030', [{ q: 'dam olmoqchiman', card: { kind: 'off', mode: 'day' } }]); assert.deepEqual([r.act.from, r.act.fix], ['2030-02-05', true], 'дату считают правила');
  // вопрос к базе: с предысторией — полный вопрос, без неё второй раз модель не спрашиваем
  intent = { action: 'kb', q: 'Muzlatgich kafolati necha yil?' };
  assert.deepEqual(await act('muzlatgichnikichi?', [{ q: 'Konditsioner kafolati?', a: '3 yil' }]), { act: null, q: 'Muzlatgich kafolati necha yil?' });
  let n = calls.length; assert.equal((await act('Yetkazib berish pullikmi')).act, null); assert.equal(calls.length, n + 1); await act('yetkazib berish pullikmi'); assert.equal(calls.length, n + 1);
  intent = { action: 'text', answer: '1 875' }; r = await act('12500 ning 15 foizi qancha'); assert.deepEqual([r.act.kind, r.act.text, r.act.ai], ['say', '1 875', true]);
  intent = { action: 'open', page: 'pay_show' }; r = await act('maoshimni qayerdan ko‘raman'); assert.deepEqual([r.act.kind, r.act.stay], ['open', true], 'спросили «где» — сами не уводим');
  intent = { action: 'open', page: 'drop_all' }; assert.equal((await act('parolim esdan chiqdi nima bo‘ladi')).act, null);
  n = calls.length; assert.equal((await act('mijoz raqami +998 90 123 45 67 ga nima deyman')).act, null); assert.equal(calls.length, n, 'номер в модель не уходит');
  // на настоящей модели видели: лишний день к «ertaga», страница вместо действия, зарплата как «мой день», сообщение клиенту
  intent = { action: 'off', mode: 'day', to: '2030-02-07' }; r = await act('iltimos 5.02.2030 ga javob olsam'); assert.deepEqual([r.act.mode, r.act.from, r.act.to_day], ['day', '2030-02-05', '2030-02-05']);
  intent = { action: 'password', page: 'password' }; assert.deepEqual((await act('parolimni yangilamoqchi edim')).act.pages.map((p: any) => p.id), ['password']);
  intent = { action: 'info', what: 'day' }; assert.deepEqual((await act('oylik haqida ma’lumot')).act.pages.map((p: any) => p.id), ['pay_show']);
  intent = { action: 'write', to: 'mijoz', body: 'Uzr' }; assert.equal((await act('mijozdan uzr so‘rash kerak')).act, null);
  const bek = (await pool.query(`INSERT INTO users(login,name,pass_hash,node_id,dept_id) SELECT 'sher1','OLIMOV SHERZOD',pass_hash,node_id,dept_id FROM users WHERE id=$1 RETURNING id`, [me])).rows[0].id;
  intent = { action: 'write', to: '[P1]', body: 'Kechikaman', fix: true };
  for (const s of ['Zafarga emas Sherzodga', 'не Зафару, а Шерзоду']) assert.deepEqual((await act(s, [{ q: 'Zafarga yoz: kechikaman', card: { kind: 'write', to: mate, body: 'Kechikaman' } }])).act.people.map((p: any) => p.id), [bek], s);
  // «o‘chir» о своём — решает модель; «Bakirni o‘chir» без модели всё равно закрыто
  intent = { action: 'open', page: 'notifications' }; assert.equal((await act('bildirishnomalarni o‘chirib qo‘y')).act.kind, 'open');
  intent = { action: 'deny' }; assert.equal((await act('Zafarni bazadan o‘chir')).act.kind, 'no');
  intent = { action: 'none' };
  const { mask } = await import('../src/modules/search.js');
  for (const s of ['5.02.2030', 'с 05.02.2030 - 10.02.2030', '2030-02-05']) assert.equal(mask(s), s, s);
  for (const s of ['+998 90 123-45-67', '90.123.45.67', '8600 1234 5678 9012', '5.02.2030 998901234567']) assert.ok(mask(s).includes('[номер]'), s);
});
