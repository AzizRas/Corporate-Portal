import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseQuiz, grade, passMark, publicQuiz } from '../src/library-quiz-core.js';

const q = (a = 0) => ({ q_ru: 'Вопрос?', o_ru: ['Да', 'Нет'], a });
test('parseQuiz: 3–10 вопросов, 2–5 вариантов, верный индекс в пределах, перевод подставляется из RU', () => {
  assert.ok('err' in parseQuiz([q(), q()]), 'меньше 3');
  assert.ok('err' in parseQuiz([q(), q(), { ...q(), a: 5 }]), 'индекс за пределами');
  assert.ok('err' in parseQuiz([q(), q(), { ...q(), o_ru: ['Да', 'да'] }]), 'дубли вариантов');
  const r = parseQuiz([q(), q(1), q()]);
  assert.ok('ok' in r); if ('ok' in r) { assert.deepEqual(r.ok[0].o_uz, ['Да', 'Нет']); assert.equal(r.ok[0].q_uz, 'Вопрос?'); }
});
test('grade: порог 80% от числа вопросов, ответов ровно столько же, без верных ответов наружу', () => {
  assert.equal(passMark(5), 4); assert.equal(passMark(3), 3); assert.equal(passMark(10), 8);
  const r = parseQuiz([q(0), q(1), q(0), q(1), q(0)]); assert.ok('ok' in r); if (!('ok' in r)) return;
  assert.deepEqual(grade(r.ok, [0, 1, 0, 1, 0]), { score: 5, total: 5, passed: true });
  assert.equal(grade(r.ok, [0, 1, 0, 1, 1])!.passed, true, '4 из 5');
  assert.equal(grade(r.ok, [0, 1, 0, 0, 1])!.passed, false, '3 из 5');
  assert.equal(grade(r.ok, [0, 1]), null); assert.equal(grade(r.ok, ['0', 1, 0, 1, 0]), null);
  assert.ok(!('a' in publicQuiz(r.ok)[0]));
});
