// Расчёты календаря: сетка месяца, переходы, подпись дня. Без базы.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { addDay, addMonth, cells, clamp, dayTitle, sameDay } from '../../web/src/lib/cal.ts';

test('сетка: шесть недель с понедельника', () => {
  const c = cells('2026-12');
  assert.deepEqual([c.length, c[0], c[1], c[41]], [42, '2026-11-30', '2026-12-01', '2027-01-10']);
  assert.equal(cells('2026-02')[0], '2026-01-26'); assert.equal(cells('2026-06')[0], '2026-06-01', 'месяц с понедельника');
});
test('переходы через год и короткие месяцы', () => {
  assert.deepEqual([addMonth('2026-12', 1), addMonth('2026-01', -1), addMonth('2026-05', -17)], ['2027-01', '2025-12', '2024-12']);
  assert.deepEqual([addDay('2026-12-31', 1), addDay('2028-03-01', -1)], ['2027-01-01', '2028-02-29']);
  assert.deepEqual([sameDay('2026-01-31', 1), sameDay('2026-03-31', -1), sameDay('2026-12-15', 1)], ['2026-02-28', '2026-02-28', '2027-01-15']);
  assert.deepEqual([clamp('2026-05-01', '2026-06-01', ''), clamp('2026-05-01', '', '2026-04-01'), clamp('2026-05-01', '', '')], ['2026-06-01', '2026-04-01', '2026-05-01']);
});
test('подпись дня: год — только у прошлых лет', () => {
  assert.deepEqual([dayTitle('2026-12-24', '2026-12-27', false), dayTitle('2025-03-08', '2026-12-27', false)], ['24 декабря', '8 марта 2025']);
  assert.deepEqual([dayTitle('2026-12-24', '2026-12-27', true), dayTitle('2025-03-08', '2026-12-27', true)], ['24-dekabr', '2025-yil 8-mart']);
});
