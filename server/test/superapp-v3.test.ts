// Superapp v3 E2E & Unit tests:
// Telegram Stickers, 5-point BARS & Qualitative feedback, Psychological tests (Big Five, DISC, EQ),
// 1-Click Hiring Onboarding, JEV AI System 1, RAG + Karpathy LLM Wiki, and Admin Team visibility.
// Запуск: npx tsx --test test/superapp-v3.test.ts
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import pg from 'pg';
import { createDb } from './helpers.js';

const base = process.env.TEST_DATABASE_URL || 'postgres://portal:portal@localhost:5432';
process.env.DATABASE_URL = `${base}/portal_test_superapp_v3`;
process.env.ADMIN_PASSWORD = 'admin-test-1';
let app: Awaited<ReturnType<typeof import('../src/app.js').buildApp>>;
let pool: pg.Pool;

before(async () => {
  const admin = new pg.Client({ connectionString: `${base}/postgres` });
  await admin.connect();
  await admin.query('DROP DATABASE IF EXISTS portal_test_superapp_v3 WITH (FORCE)');
  await createDb(admin, 'portal_test_superapp_v3');
  await admin.end();

  const { migrate } = await import('../src/migrate.js');
  const seed = await import('../src/seed.js');
  await migrate(false);
  await seed.ensureBase();
  await seed.seedDemo();
  pool = (await import('../src/db.js')).pool;

  // Обеспечим пользователю admin роль сотрудника и руководителя для тестов супервайзерской панели
  await pool.query(`
    UPDATE users SET name = 'Рашитов Азизбек', position = 'Генеральный директор', node_id = 1 WHERE login = 'admin';
    INSERT INTO user_roles (user_id, role)
    SELECT id, 'employee' FROM users WHERE login = 'admin' ON CONFLICT DO NOTHING;
    INSERT INTO user_roles (user_id, role)
    SELECT id, 'manager' FROM users WHERE login = 'admin' ON CONFLICT DO NOTHING;
    INSERT INTO user_roles (user_id, role)
    SELECT id, 'head' FROM users WHERE login = 'admin' ON CONFLICT DO NOTHING;
  `);

  app = await (await import('../src/app.js')).buildApp();
});

after(async () => {
  await app.close();
  await pool.end();
});

async function login(l: string, p = 'demo12345') {
  const r = await app.inject({ method: 'POST', url: '/api/login', payload: { login: l, password: p } });
  assert.equal(r.statusCode, 200);
  const c = r.cookies[0];
  return { cookies: { [c.name]: c.value } };
}

test('1. Стикеры Telegram: получение паков и отправка стикеров в чат', async () => {
  const emp = await login('dilnoza');
  
  // Получение паков
  const rPacks = await app.inject({ method: 'GET', url: '/api/chat/stickers/packs', ...emp });
  assert.equal(rPacks.statusCode, 200);
  const packs = rPacks.json().packs;
  assert.ok(Array.isArray(packs) && packs.length >= 2, 'Есть встроенные стикерпаки');
  assert.ok(packs.some((p: any) => p.name === 'darian_corp'));
  assert.ok(packs.some((p: any) => p.name === 'office_memes'));
  assert.ok(packs[0].stickers.length > 0, 'В паках есть стикеры');

  // Отправка стикера в публичный канал
  const chan = (await app.inject({ method: 'GET', url: '/api/chat/channels', ...emp })).json().channels[0];
  assert.ok(chan, 'Есть канал для сообщений');

  const stickerPayload = {
    pack_name: 'darian_corp',
    emoji: '🚀',
    file_path: 'https://cdn.jsdelivr.net/gh/twitter/twemoji@14.0.2/assets/72x72/1f680.png',
  };

  const rMsg = await app.inject({
    method: 'POST',
    url: `/api/chat/${chan.id}`,
    payload: {
      body: '',
      sticker: stickerPayload,
    },
    ...emp,
  });
  assert.equal(rMsg.statusCode, 200);
  assert.equal(rMsg.json().ok, true);

  const rHistory = await app.inject({ method: 'GET', url: `/api/chat/${chan.id}`, ...emp });
  assert.equal(rHistory.statusCode, 200);
  const lastMsg = rHistory.json().messages.slice(-1)[0];
  assert.deepEqual(lastMsg.sticker, stickerPayload, 'Стикер сохранен в сообщении');
});

test('2. Оценка 360°: шкала BARS 1-5 и качественная обратная связь (сильные стороны и зоны роста)', async () => {
  const emp = await login('dilnoza');
  const targetUser = (await pool.query(`SELECT id FROM users WHERE login = 'dilnoza'`)).rows[0].id;

  const res = await app.inject({
    method: 'POST',
    url: '/api/growth/survey',
    payload: {
      target_id: targetUser,
      round: 1,
      answers: {
        comm: 5, // BARS уровень 5
        empathy: 4,
      },
      feedback_continue: 'Всегда быстро отвечает и помогает новичкам',
      feedback_improve: 'Делегировать больше задач команде',
    },
    ...emp,
  });

  assert.equal(res.statusCode, 200);
  assert.equal(res.json().ok, true);

  // Проверим запись в БД
  const dbRatings = (await pool.query('SELECT level, feedback_continue, feedback_improve FROM ratings WHERE target_id=$1', [targetUser])).rows;
  assert.ok(dbRatings.some((r) => r.level === 5), 'BARS уровень 5 корректно сохранен в базе');
  assert.ok(dbRatings.some((r) => r.feedback_continue === 'Всегда быстро отвечает и помогает новичкам'));
  assert.ok(dbRatings.some((r) => r.feedback_improve === 'Делегировать больше задач команде'));
});

test('3. Психологические тесты: Big Five, DISC и эмоциональный интеллект (EQ)', async () => {
  const tests = (await pool.query(`SELECT slug, title_ru, config, scoring FROM tests WHERE slug IN ('bigfive', 'disc', 'eq')`)).rows;
  assert.equal(tests.length, 3, 'Все 3 психологических теста присутствуют в базе данных');
  
  const b5 = tests.find((t) => t.slug === 'bigfive');
  assert.ok(b5.config.questions.length >= 5, 'Big Five содержит вопросы');
  assert.ok(b5.config.cats.some((c: any) => c.id === 'O'), 'Big Five содержит шкалы');

  const disc = tests.find((t) => t.slug === 'disc');
  assert.ok(disc.config.cats.some((c: any) => c.id === 'D'), 'DISC содержит шкалу D (Dominance)');

  const eq = tests.find((t) => t.slug === 'eq');
  assert.ok(eq.config.cats.some((c: any) => c.id === 'SA'), 'EQ содержит шкалу SA (Self-awareness)');
});

test('4. Найм и онбординг 1-клик: прием в штат с генерацией логина, пароля и привязкой к структуре', async () => {
  const hr = await login('hr');

  // Создадим кандидата и вакансию
  const vacRes = await app.inject({
    method: 'POST',
    url: '/api/hire/vacancies',
    payload: {
      title: 'Старший аналитик данных',
      position_code: 'sr',
      requirements: 'SQL, Python, BI',
      quota: 1,
    },
    ...hr,
  });
  const vacId = vacRes.json().vacancy.id;

  const appRes = await app.inject({
    method: 'POST',
    url: '/api/hire/applicants',
    payload: {
      first_name: 'Тимур',
      last_name: 'Каримов',
      phone: '+998901234599',
      email: 'timur.karimov@example.com',
      position: 'Аналитик',
    },
    ...hr,
  });
  const appId = appRes.json().applicant.id;

  const pipeRes = await app.inject({
    method: 'POST',
    url: `/api/hire/vacancies/${vacId}/applicants`,
    payload: { applicant_id: appId },
    ...hr,
  });
  const pipeId = pipeRes.json().pipeline.id;

  // Найм в 1 клик
  const rootNode = (await pool.query(`SELECT id FROM org_nodes LIMIT 1`)).rows[0].id;
  const onboardRes = await app.inject({
    method: 'POST',
    url: `/api/hire/pipeline/${pipeId}/onboard`,
    payload: {
      position: 'Младший аналитик (стажер)',
      employment: 'intern',
      salary: 5000000,
      node_id: rootNode,
    },
    ...hr,
  });

  assert.equal(onboardRes.statusCode, 200);
  const data = onboardRes.json();
  assert.equal(data.ok, true);
  assert.ok(data.login.length > 0, 'Логин сгенерирован');
  assert.ok(data.temporary_password.length >= 8, 'Временный пароль сгенерирован');
  assert.equal(data.employment, 'intern');
  assert.equal(data.position, 'Младший аналитик (стажер)');

  // Проверим, что пользователь появился в таблице users и имеет роли
  const newUser = (await pool.query(`SELECT * FROM users WHERE id = $1`, [data.user_id])).rows[0];
  assert.ok(newUser, 'Пользователь успешно создан в users');
  assert.equal(newUser.employment, 'intern');
  assert.equal(newUser.position, 'Младший аналитик (стажер)');
  // стажёр не остаётся в корне: встаёт в группу супервайзера, супервайзер — его наставник по курсу
  const grp = (await pool.query(`SELECT n.kind, n.head_user_id FROM org_nodes n WHERE n.id=$1`, [newUser.node_id])).rows[0];
  assert.equal(grp.kind, 'group', 'стажёр — в группе супервайзера');
  assert.equal(newUser.manager_id, grp.head_user_id);
  const en = (await pool.query(`SELECT mentor_id FROM enrollments WHERE user_id=$1`, [data.user_id])).rows;
  assert.equal(en.length, 1, 'записан на курс сразу'); assert.equal(en[0].mentor_id, grp.head_user_id);
});

test('5. JEV AI System 1: статус, быстрая маршрутизация обращений и экспресс-скрининг', async () => {
  const emp = await login('dilnoza');

  // Статус JEV AI
  const rStat = await app.inject({ method: 'GET', url: '/api/jev/status', ...emp });
  assert.equal(rStat.statusCode, 200);
  assert.equal(rStat.json().name, 'JEV AI Fast Decision Engine');

  // Маршрутизация обращений
  const rPayroll = await app.inject({
    method: 'POST',
    url: '/api/jev/route',
    payload: { query: 'Когда будет начислена зарплата и расчетный лист?' },
    ...emp,
  });
  assert.equal(rPayroll.json().target, 'payroll');

  const rIT = await app.inject({
    method: 'POST',
    url: '/api/jev/route',
    payload: { query: 'Забыл пароль от портала и не работает компьютер' },
    ...emp,
  });
  assert.equal(rIT.json().target, 'it_support');

  const rHR = await app.inject({
    method: 'POST',
    url: '/api/jev/route',
    payload: { query: 'Хочу оформить заявление на отпуск со следующего понедельника' },
    ...emp,
  });
  assert.equal(rHR.json().target, 'hr');
});

test('6. RAG + Karpathy LLM Wiki: компиляция концептов и гибридный поиск', async () => {
  const emp = await login('dilnoza');

  // Запуск компиляции вики-страниц
  const rCompile = await app.inject({ method: 'POST', url: '/api/kb/wiki/recompile', ...emp });
  assert.equal(rCompile.statusCode, 200);
  assert.ok(rCompile.json().pages_compiled > 0, 'Вики-страницы скомпилированы');

  // Проверка каталога
  const rCatalog = await app.inject({ method: 'GET', url: '/api/kb/wiki/catalog', ...emp });
  assert.equal(rCatalog.statusCode, 200);
  const catalog = rCatalog.json();
  assert.ok(catalog.pages.length > 0, 'Каталог содержит концепты');

  // Вопрос через RAG + Karpathy Wiki
  const rAsk = await app.inject({
    method: 'POST',
    url: '/api/kb/wiki/ask',
    payload: { question: 'Как рассчитывается зарплата и премия оператора?' },
    ...emp,
  });
  assert.equal(rAsk.statusCode, 200);
  const askRes = rAsk.json();
  assert.ok(askRes.answer && askRes.answer.length > 0, 'Получен ответ от вики-системы');
  assert.ok(Array.isArray(askRes.wiki_concepts), 'Ответ содержит концепты');
});

test('7. Панель руководителя и график для Генерального директора (Рашитов Азизбек)', async () => {
  const admin = await login('admin', 'admin-test-1');

  // Доступ к графику
  const rSched = await app.inject({ method: 'GET', url: '/api/schedule/p/2026-01', ...admin });
  assert.notEqual(rSched.statusCode, 403, 'Администратор имеет доступ к графику смен');

  // Доступ к команде
  const rTeam = await app.inject({ method: 'GET', url: '/api/schedule/team', ...admin });
  assert.equal(rTeam.statusCode, 200);
  const team = rTeam.json();
  assert.ok(Array.isArray(team.rows) && team.rows.length > 0, 'Администратор видит сотрудников организации');
});
