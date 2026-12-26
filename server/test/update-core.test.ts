// Проверка новой версии в открытой вкладке. Запуск: npx tsx --test test/update-core.test.ts (БД не нужна)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { canReload, newBuild } from '../../web/src/lib/update-core.js';

const page = (js: string, css = 'index-a.css') => `<!doctype html><script type="module" crossorigin src="/assets/${js}"></script><link rel="stylesheet" crossorigin href="/assets/${css}">`;

test('Новая сборка видна по файлам index.html', () => {
  const loaded = ['/assets/index-a.js', '/assets/index-a.css', '/assets/Chat-x.js', '/icon.svg'];
  assert.equal(newBuild(page('index-a.js'), loaded), null, 'та же сборка, лишние части раздела не мешают');
  assert.ok(newBuild(page('index-b.js'), loaded));
  assert.ok(newBuild(page('index-a.js', 'index-b.css'), loaded), 'сменились только стили');
  assert.equal(newBuild('<h1>502 Bad Gateway</h1>', loaded), null, 'страница ошибки — не новая версия');
});

test('Сама вкладка обновляется только в фоне и когда терять нечего', () => {
  const ok = { hiddenMs: 60_000, touched: false, dialog: false, playing: false, online: true, triedBuild: null, build: 'b' };
  assert.equal(canReload(ok), true);
  for (const bad of [{ hiddenMs: 59_000 }, { touched: true }, { dialog: true }, { playing: true }, { online: false }, { triedBuild: 'b' }])
    assert.equal(canReload({ ...ok, ...bad }), false, JSON.stringify(bad));
  assert.equal(canReload({ ...ok, triedBuild: 'a' }), true, 'для следующей сборки — снова можно');
});
