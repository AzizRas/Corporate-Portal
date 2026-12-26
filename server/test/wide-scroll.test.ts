import test from 'node:test';
import assert from 'node:assert/strict';
const { stepTarget, autoSpeed } = await import(new URL('../../web/src/lib/wide-scroll.ts', import.meta.url).href);

// закреплённый столбец 100, дальше восемь по 200: всего 1700, окно 700 — видно три столбца
const cols = Array.from({ length: 8 }, (_, i) => [100 + i * 200, 300 + i * 200] as [number, number]);
const at = (left: number) => ({ left, view: 700, pinned: 100, max: 1000 });

test('стрелки широкой таблицы: следующий невидимый столбец встаёт к закреплённому, столбцы не режутся', () => {
  assert.equal(stepTarget(cols, at(0), 1), 600);
  assert.equal(stepTarget(cols, at(600), 1), 1000);   // дальше края не уходит
  assert.equal(stepTarget(cols, at(600), -1), 0);
  assert.equal(stepTarget(cols, at(50), 1), 600);     // третий виден целиком, четвёртый — нет
  assert.equal(stepTarget(cols, at(0), -1), 0);
});

test('столбец шире окна и список без столбцов листаются почти на экран', () => {
  assert.equal(stepTarget([[0, 3000]], { left: 0, view: 500, pinned: 0, max: 2500 }, 1), 400);
  assert.equal(stepTarget([], { left: 1000, view: 500, pinned: 0, max: 2500 }, -1), 600);
});

test('самопрокрутка разгоняется и не превышает предел', () => {
  assert.equal(autoSpeed(0), 160);
  assert.ok(autoSpeed(700) > autoSpeed(300));
  assert.equal(autoSpeed(9000), 1000);
});
