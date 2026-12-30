// Разговор с ИИ переживает переход и перезагрузку (web/src/lib/ai-chat-core.ts). Запуск: npx tsx --test test/ai-chat-keep.test.ts (БД не нужна)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { before, history, pack, pagesFor, unpack, type Msg } from '../../web/src/lib/ai-chat-core.js';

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
test('команды и имена коллег в ИИ не уходят', () => {
  const act: Msg[] = [{ role: 'user', content: 'Напиши Азизу' }, { role: 'assistant', content: '', act: { kind: 'write', id: 'x' } }];
  assert.deepEqual(history([...pair(1), ...act, { role: 'user', content: 'вопрос 2' }]).map((m) => m.content), ['вопрос 1', 'ответ 1', 'вопрос 2']);
});
test('страница по названию: раздел важнее темы справки, тема добавляет подсветку', () => {
  const nav = [{ label: 'График', href: '/schedule' }, { label: 'Доступы', href: '/admin/access' }, { label: 'Kirish huquqlari', href: '/admin/access' }];
  const topics = [{ title: { ru: 'Посмотреть свой график', uz: '' }, route: '/schedule', target: 'nav-schedule' }];
  assert.deepEqual(pagesFor('график', nav, topics, 'ru'), [{ title: 'График', href: '/schedule', topic: topics[0] }]);
  assert.deepEqual(pagesFor('Kirish huquq', nav, topics, 'uz'), [{ title: 'Kirish huquqlari', href: '/admin/access' }]);
  assert.equal(pagesFor('смену', nav, topics, 'ru')[0].href, '/schedule'); assert.deepEqual(pagesFor('холодильник', nav, [], 'ru'), []);
});

test('«chatni och»: одна страница, а не выбор из одинаковых', () => {
  const nav = [{ label: 'Chatlar', href: '/chat' }, { label: 'Chat sozlamalari', href: '/admin/chat' }, { label: 'Chatlar', href: '/chat' }], topic = (n: string) => ({ title: { ru: n, uz: n }, route: '/chat' });
  assert.deepEqual(pagesFor('chat', nav, [topic('Chatga yozish'), topic('Fayl yuborish')], 'uz').map((p) => p.href), ['/chat']);
  assert.deepEqual(pagesFor('xabar', nav, [topic('Chatga yozish'), topic('Fayl yuborish')], 'uz').map((p) => p.href), ['/chat']);
});
test('предыстория для новой фразы: последние три шага, у карточки только нужные поля', () => {
  const m: Msg[] = [...pair(1), { role: 'user', content: 'Bakirga yoz: salom' }, { role: 'assistant', content: '', act: { kind: 'write', id: 'x', state: 'done', to: { id: 7, name: 'Bakir' }, body: 'Salom' } }, { role: 'user', content: 'soat nechi' }, { role: 'assistant', content: '', act: { kind: 'say', id: 'y', text: 'Hozir 10:00' } }];
  const b = before(m); assert.equal(b.length, 3); assert.equal(b[0].card, undefined);
  assert.deepEqual([b[1].card!.kind, b[1].card!.to, b[1].card!.state], ['write', 7, 'done']); assert.ok(!JSON.stringify(b[1].card).includes('Bakir'));
  assert.deepEqual([b[2].a, b[2].card], ['Hozir 10:00', undefined]);
});
