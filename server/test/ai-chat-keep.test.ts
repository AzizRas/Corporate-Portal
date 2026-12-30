// Разговор с ИИ переживает переход и перезагрузку (web/src/lib/ai-chat-core.ts). Запуск: npx tsx --test test/ai-chat-keep.test.ts (БД не нужна)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { pack, unpack, type Msg } from '../../web/src/lib/ai-chat-core.js';

const pair = (n: number, busy = false): Msg[] => [{ role: 'user', content: `вопрос ${n}` }, { role: 'assistant', content: '', aiBusy: busy, ai: busy ? undefined : { mode: 'kb', answer: `ответ ${n}` } }];
const T = 1_000_000_000_000;

test('разговор возвращается тому же человеку, чужому и на следующий день — нет', () => {
  const raw = pack(7, pair(1), T);
  assert.equal(unpack(raw, 7, T + 3600_000).msgs[1].ai.answer, 'ответ 1');
  assert.deepEqual(unpack(raw, 8, T).msgs, []); assert.deepEqual(unpack(raw, 7, T + 13 * 3600_000).msgs, []);
  for (const bad of [null, '', '{', 'null', '{"user":7}']) assert.deepEqual(unpack(bad, 7, T), { msgs: [], retry: '' });
});
test('перезагрузка оборвала ответ: прошлое на месте, вопрос задаётся заново', () => {
  const r = unpack(pack(7, [...pair(1), ...pair(2, true)], T), 7, T);
  assert.equal(r.retry, 'вопрос 2'); assert.equal(r.msgs.length, 2);
});
test('длинный разговор: хранятся последние сообщения, начиная с вопроса', () => {
  const all = Array.from({ length: 40 }, (_, i) => pair(i)).flat();
  for (const list of [all, all.slice(1)]) { const m = unpack(pack(7, list, T), 7, T).msgs; assert.ok(m.length <= 30); assert.equal(m[0].role, 'user'); assert.equal(m[m.length - 1].ai.answer, 'ответ 39'); }
});
