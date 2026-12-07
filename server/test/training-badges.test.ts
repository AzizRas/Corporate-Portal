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
