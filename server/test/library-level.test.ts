import { test } from 'node:test';
import assert from 'node:assert/strict';
import { libraryStats, LEVELS } from '../src/library-level.js';

test('Баллы: книга 1, курс 3, видео и статья по 0,25, ссылка 0', () => {
  assert.equal(libraryStats({ book: 2, course: 1, video: 4, article: 4, link: 9 }).points, 2 + 3 + 1 + 1);
  assert.equal(libraryStats({}).points, 0);
});
test('Уровни: пороги 3 / 6 / 12 / 24, у вершины следующего нет', () => {
  assert.deepEqual(LEVELS, [3, 6, 12, 24]);
  const at = (book: number) => libraryStats({ book });
  assert.equal(at(2).level, 0); assert.equal(at(2).left, 1);
  assert.equal(at(3).level, 1); assert.equal(at(3).next, 6);
  assert.equal(at(12).level, 3);
  const top = at(30); assert.equal(top.level, 4); assert.equal(top.next, null); assert.equal(top.left, 0);
});
