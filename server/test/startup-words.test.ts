// Стартовый бандл: в него входит только то, до чего main.ts дотягивается обычными import. Полные словари туда попадать не должны,
// а каждое слово первого экрана обязано быть в *-core.ts — иначе пользователь увидит ключ вместо текста.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const SRC = fileURLToPath(new URL('../../web/src', import.meta.url));
function startup(): Map<string, string> {
  const seen = new Map<string, string>(), todo = [path.join(SRC, 'main.ts')];
  while (todo.length) {
    const f = todo.pop()!;
    if (seen.has(f)) continue;
    const s = fs.readFileSync(f, 'utf8'); seen.set(f, s);
    for (const m of s.matchAll(/^\s*(?:import|export)\s(?!type\b)(?:[^'"()]*?\sfrom\s*)?['"](\.[^'"]+)['"]/gm)) {
      const base = path.resolve(path.dirname(f), m[1]);
      const hit = [base, `${base}.ts`, `${base}.svelte`].find((x) => /\.(ts|svelte)$/.test(x) && fs.existsSync(x));
      if (hit) todo.push(hit);
    }
  }
  return seen;
}
const files = startup(), rel = (f: string) => path.relative(SRC, f);
const block = (f: string, name: string) => { const s = fs.readFileSync(path.join(SRC, f), 'utf8'), a = s.search(new RegExp(`^const ${name}\\b`, 'm')); return s.slice(a, s.indexOf('\n};', a)); };
const has = (b: string, k: string) => new RegExp(`(?:^|[\\s{,])${k}: ?['"\`]`, 'm').test(b);
const DICTS = [['wt', 'lib/w18n'], ['st', 'lib/s18n'], ['t', 'lib/i18n'], ['tt', 'training/tr18n']] as const;

test('Первый экран не тянет словари разделов', () => {
  assert.ok(files.size > 40, `граф собран: ${files.size}`);
  const bad = [...files.keys()].map(rel).filter((f) => /18n\.ts$/.test(f) && f !== 'components/mood18n.ts');   // карточка настроения стоит на главной
  assert.deepEqual(bad, [], 'на первом экране берите слова из *-core.ts');
});

test('Все слова первого экрана есть в стартовых словарях на двух языках', () => {
  let n = 0;
  for (const [fn, dict] of DICTS) {
    const ru = block(`${dict}-core.ts`, 'ru'), uz = block(`${dict}-core.ts`, 'uz');
    for (const [f, s] of files) {
      if (!new RegExp(`\\b${fn}\\b[^;]*from '[^']*${dict.split('/')[1]}-core'`).test(s)) continue;
      for (const m of s.matchAll(new RegExp(`(?<![\\w.])${fn}\\(\\s*'([a-zA-Z0-9_]+)'\\s*[,)]`, 'g'))) { n++; assert.ok(has(ru, m[1]), `${rel(f)}: ${fn}('${m[1]}') нет в ${dict}-core.ts (ru)`); assert.ok(has(uz, m[1]), `${rel(f)}: ${m[1]} (uz)`); }
      // выбор между двумя словами: wt(x ? 'a' : 'b')
      for (const m of s.matchAll(new RegExp(`(?<![\\w.])${fn}\\([^()'\`]*\\?\\s*'([a-z0-9_]+)'\\s*:\\s*'([a-z0-9_]+)'`, 'g'))) for (const k of [m[1], m[2]]) assert.ok(has(ru, k) && has(uz, k), `${rel(f)}: ${k}`);
    }
  }
  assert.ok(n > 100, `проверено слов: ${n}`);
});

test('Слова с составным ключом (группа + код) целиком в стартовом словаре', () => {
  const page = block('lib/w18n.ts', 'ru'), left = [...page.matchAll(/(?:^|[\s{,])((?:ld|ldr|ldt|hs|mt|n2|ck|ut)_\w+): ?'/gm)].map((m) => m[1]);
  assert.deepEqual(left, [], 'эти группы собираются по коду на первом экране');
  assert.doesNotMatch(block('lib/s18n.ts', 'ru'), /[\s,]d[1-7]: ?'/);
});
