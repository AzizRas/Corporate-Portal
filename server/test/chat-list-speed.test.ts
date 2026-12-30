// Список чатов не должен останавливать прокрутку: неизменившиеся строки остаются теми же объектами, форматтеры дат создаются один раз.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { keepRows, same } from '../../web/src/lib/keep-rows.ts';
import { dtf, nf } from '../../web/src/lib/dtf.ts';

const id = (x: { id: number }) => x.id;

test('Перечитанный список: без изменений — прежний массив, с изменениями — новая только изменившаяся строка', () => {
  const prev = [{ id: 1, n: 'а' }, { id: 2, n: 'б' }, { id: 3, n: 'в' }];
  assert.equal(keepRows(prev, structuredClone(prev), id), prev);
  const next = keepRows(prev, [{ id: 1, n: 'а' }, { id: 2, n: 'новое' }, { id: 3, n: 'в' }], id);
  assert.equal(next[0], prev[0]); assert.equal(next[2], prev[2]);
  assert.deepEqual(next[1], { id: 2, n: 'новое' });
});

test('Перечитанный список: другой порядок, удаление и добавление видны', () => {
  const prev = [{ id: 1 }, { id: 2 }];
  assert.deepEqual(keepRows(prev, [{ id: 2 }, { id: 1 }], id), [{ id: 2 }, { id: 1 }]);
  assert.deepEqual(keepRows(prev, [{ id: 1 }], id), [{ id: 1 }]);
  assert.deepEqual(keepRows(prev, [{ id: 1 }, { id: 2 }, { id: 3 }], id), [{ id: 1 }, { id: 2 }, { id: 3 }]);
  assert.deepEqual(keepRows(prev, [], id), []);
  assert.ok(same({ a: [1] }, { a: [1] })); assert.ok(!same({ a: [1] }, { a: [2] }));
});

test('Форматтеры дат и чисел берутся из памяти, а не создаются на каждую строку', () => {
  assert.equal(dtf('ru', { day: 'numeric' }), dtf('ru', { day: 'numeric' }));
  assert.notEqual(dtf('ru', { day: 'numeric' }), dtf('uz', { day: 'numeric' }));
  assert.equal(nf('ru-RU'), nf('ru-RU'));
  const root = fileURLToPath(new URL('../../web/src', import.meta.url));
  const bad = (fs.readdirSync(root, { recursive: true }) as string[])
    .filter((f) => /\.(ts|svelte)$/.test(f) && path.basename(f) !== 'dtf.ts')
    .filter((f) => /new Intl\.(DateTimeFormat|NumberFormat)\(/.test(fs.readFileSync(path.join(root, f), 'utf8')));
  assert.deepEqual(bad, [], 'используйте dtf() / nf() из web/src/lib/dtf.ts');
});

test('Узбекские даты не отдаём браузеру: названий месяцев там нет, выходит «M01 1»', () => {
  const root = fileURLToPath(new URL('../../web/src', import.meta.url));
  const bad = (fs.readdirSync(root, { recursive: true }) as string[]).filter((f) => /\.(ts|svelte)$/.test(f) && path.basename(f) !== 'speech.ts') // там uz-UZ — язык распознавания речи
    .filter((f) => /['"`]uz-(UZ|Latn|Cyrl)|dtf\([^;{]*['"]uz['"]\s*[,:)]|toLocale(Date|Time)String\(\)/.test(fs.readFileSync(path.join(root, f), 'utf8')));
  assert.deepEqual(bad, [], 'используйте fmtDay / fmtDate / fmtDayLong / monthLong из web/src/lib/format.ts');
});
