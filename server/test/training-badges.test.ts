// Значки стажёра (badgesOf в modules/training.ts): считаются из прогресса уроков, без своей таблицы.
// Запуск: npx tsx --test test/training-badges.test.ts (БД не нужна: функция чистая)
import { test } from 'node:test';
import assert from 'node:assert/strict';

process.env.DATABASE_URL ||= 'postgres://portal:portal@localhost:5432/unused';
const { badgesOf } = await import('../src/modules/training.js');

const L = (day: number, kind: string, area: string, status: string | null, score: number | null = null, done_at: string | null = null) => ({ day, kind, area, status, score, done_at });
const base = { behind: 0, cleared: false, ready: false, trainerBest: 0 };
const got = (b: { key: string; got: boolean }[]) => b.filter((x) => x.got).map((x) => x.key);

test('новый стажёр: ни одного значка, весь список с условиями', () => {
  const b = badgesOf([L(1, 'read', 'crm', null), L(1, 'quiz', 'crm', null)], base);
  assert.deepEqual(b.map((x) => x.key), ['welcome', 'area_crm', 'area_safety', 'area_product', 'on_plan', 'feedback', 'half', 'trainer', 'exam', 'ready', 'line']);
  assert.deepEqual(got(b), []);
});

test('первый день пройден, тесты CRM на 90%+ → «Добро пожаловать» и «Знаток CRM» с датой', () => {
  const rows = [L(1, 'read', 'crm', 'done', null, '2026-12-03T06:00:00Z'), L(1, 'quiz', 'crm', 'done', 95, '2026-12-03T08:00:00Z'), L(2, 'read', 'safety', null), L(3, 'quiz', 'safety', 'done', 80)];
  const b = badgesOf(rows, base);
  assert.deepEqual(got(b), ['welcome', 'area_crm', 'half']);
  assert.equal(b.find((x) => x.key === 'welcome')!.at, '2026-12-03T08:00:00Z', 'дата — последний урок дня');
  assert.equal(b.find((x) => x.key === 'area_safety')!.got, false, 'безопасность на 80% — значка нет');
});

test('«Без опозданий» — от 3 полных дней и только без отставания; «На линии» и «Готов» — по допуску и интервью', () => {
  const rows = [1, 2, 3].map((d) => L(d, 'read', 'crm', 'done'));
  assert.ok(got(badgesOf(rows, base)).includes('on_plan'));
  assert.ok(!got(badgesOf(rows, { ...base, behind: 1 })).includes('on_plan'));
  assert.ok(!got(badgesOf(rows.slice(0, 2), base)).includes('on_plan'));
  const all = got(badgesOf(rows, { behind: 0, cleared: true, ready: true, trainerBest: 5 }));
  for (const k of ['line', 'ready', 'trainer']) assert.ok(all.includes(k), k);
});

test('«Обратная связь» — после первого пульс-опроса, с его датой', () => {
  const b = badgesOf([L(1, 'read', 'crm', null)], { ...base, pulseAt: '2026-12-05T10:00:00Z' });
  assert.deepEqual(got(b), ['feedback']);
  assert.equal(b.find((x) => x.key === 'feedback')!.at, '2026-12-05T10:00:00Z');
});

const { drawQuestions, askOf, minReadSec } = await import('../src/modules/training.js');

test('новая попытка: вопрос с ошибкой заменяется не виденным, верные остаются', () => {
  const first = drawQuestions(10, 4, [], 1);
  assert.equal(first.length, 4); assert.equal(new Set(first).size, 4);
  const next = drawQuestions(10, 4, [{ qs: first, wrong: [first[0], first[2]] }], 2);
  assert.equal(next.length, 4);
  assert.ok(!next.includes(first[0]) && !next.includes(first[2]));
  assert.ok(next.includes(first[1]) && next.includes(first[3]));
  // без запаса — те же вопросы, в другом порядке
  assert.deepEqual([...drawQuestions(5, 5, [{ qs: [0, 1, 2, 3, 4], wrong: [0] }], 3)].sort(), [0, 1, 2, 3, 4]);
  // запас кончился — ошибочные возвращаются, но дубликатов нет
  const tight = drawQuestions(5, 4, [{ qs: [0, 1, 2, 3], wrong: [0, 1] }], 4);
  assert.equal(new Set(tight).size, 4); assert.ok(tight.includes(4) && tight.includes(2) && tight.includes(3));
});

test('сколько вопросов в попытке и сколько читать урок', () => {
  assert.equal(askOf({ kind: 'quiz', quiz: Array(5) }), 5);
  assert.equal(askOf({ kind: 'quiz', quiz: Array(13) }), 8);
  assert.equal(askOf({ kind: 'exam', quiz: Array(13) }), 13);
  assert.equal(askOf({ kind: 'quiz', ask: 3, quiz: Array(5) }), 3);
  assert.equal(minReadSec({ kind: 'read', body_ru: 'слово '.repeat(400) }), 50);
  assert.equal(minReadSec({ kind: 'read', body_ru: 'коротко' }), 5);
  assert.equal(minReadSec({ kind: 'video', body_ru: '', video_url: 'https://youtu.be/x' }), 20);
});
