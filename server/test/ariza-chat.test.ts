// Карточки запросов срока в ленте чата региона: отбор, порядок и плашки дат (web/src/ariza/eta-line.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chatEtas, etaByNo, filterEtas, findEtas, placeEtas, promisedEtas, waitingEtas } from '../../web/src/ariza/eta-line.ts';
import { hitParts } from '../../web/src/chat/hit.ts';

const day = (iso: string) => iso.slice(0, 10);
const eta = (id: number, at: string, o: any = {}) => ({ id, request: String(id), status: 'pending', open: true, category: 'info', turn: 'wait', requestedAt: at, comments: [], ...o });
const msg = (id: number, at: string) => ({ id, created_at: at });

test('карточки встают между сообщениями по времени, дата — один раз; старше истории — сверху', () => {
  const p = placeEtas([msg(1, '2026-12-25T10:00:00Z'), msg(2, '2026-12-26T10:00:00Z')], [eta(6, '2026-12-20T09:00:00Z'), eta(7, '2026-12-25T12:00:00Z'), eta(8, '2026-12-26T09:00:00Z'), eta(9, '2026-12-26T11:00:00Z')], day);
  assert.deepEqual(p.before.get(1)!.map((x) => [x.r.id, x.day]), [[6, true]]);
  assert.deepEqual(p.before.get(2)!.map((x) => [x.r.id, x.day]), [[7, false], [8, true]]);
  assert.deepEqual([...p.days], [1], 'у второго сообщения плашку уже поставила карточка');
  assert.deepEqual(p.tail.map((x) => [x.r.id, x.day]), [[9, false]]);
  assert.deepEqual(placeEtas([], [eta(1, '2026-12-26T09:00:00Z')], day).tail.map((x) => x.day), [true], 'чат без сообщений');
});

test('в ленте только то, где нужно действие; отвеченные — в «Обещано», нарушенные возвращаются', () => {
  const today = '2026-12-26', said = (id: number, promisedDate: string, o: any = {}) => eta(id, '2026-12-20T09:00:00Z', { status: 'answered', turn: 'done', answeredAt: '2026-12-20T10:00:00Z', promisedDate, ...o });
  const lists = { pending: [eta(1, '2026-12-24T09:00:00Z'), eta(2, '2026-12-25T09:00:00Z', { category: 'urgent' })],
    answered: [said(3, '2026-12-28'), said(4, '2026-12-26'), said(5, '2026-12-25'), said(6, '2026-12-29', { turn: 'reply', comments: [{ at: '2026-12-26T06:00:00Z' }] })], closed: [said(7, '2026-12-01', { open: false })] };
  const rows = chatEtas(lists, today);
  assert.deepEqual(rows.map((r) => [r.id, r.at]), [[1, '2026-12-24T09:00:00Z'], [2, '2026-12-25T09:00:00Z'], [5, '2026-12-26T04:00:00.000Z'], [6, '2026-12-26T06:00:00Z']]);
  assert.deepEqual(waitingEtas(rows, today).map((r) => r.id), [5, 2, 6, 1], 'сначала нарушенное, потом срочное');
  assert.deepEqual(promisedEtas(lists, today).map((r) => r.id), [4, 3], 'срок сегодня ещё не нарушен');
  assert.ok(chatEtas(lists, today, new Set([3])).some((r) => r.id === 3), 'только что отвеченная ещё видна');
});

test('очередь: чаще спрашивают — выше; нарушенное обещание с новым запросом поверх в ленту не возвращается', () => {
  const today = '2026-12-26', rows = [eta(1, '2026-12-20T09:00:00Z'), eta(2, '2026-12-21T09:00:00Z', { asks: 3 }), eta(3, '2026-12-22T09:00:00Z', { category: 'urgent' })];
  assert.deepEqual(waitingEtas(rows, today).map((r) => r.id), [3, 2, 1]);
  const old = eta(4, '2026-12-20T09:00:00Z', { status: 'answered', turn: 'done', answeredAt: '2026-12-20T10:00:00Z', promisedDate: '2026-12-22', superseded: true });
  assert.deepEqual(chatEtas({ pending: [], answered: [old] }, today), []);
});

test('отбор карточек: срочные, нарушенные, свои; только что отвеченная держится на месте', () => {
  const today = '2026-12-26', at = '2026-12-20T09:00:00Z';
  const late = eta(3, at, { status: 'answered', promisedDate: '2026-12-25', broken: 1, askers: [7, 8] }), done = eta(4, at, { status: 'answered', promisedDate: '2026-12-28', broken: 1, askers: [] });
  const rows = [eta(1, at, { category: 'urgent', askers: [7] }), eta(2, at, { askers: [8] }), late, done], pick = (f: any, me = 7, keep?: Set<number>) => filterEtas(rows, f, today, me, keep).map((r) => r.id);
  assert.deepEqual([pick('all'), pick('urgent'), pick('broken'), pick('mine'), pick('mine', 9)], [[1, 2, 3, 4], [1], [3], [1, 3], []]);
  assert.deepEqual(pick('broken', 7, new Set([4])), [3, 4]);
});

test('поиск по карточкам чата: номер целиком и частью, слово «заявка», товар, люди, комментарии', () => {
  const at = '2026-12-20T09:00:00Z', rows = [eta(1, at, { request: '12686', brand: 'Hisense', product: 'Холодильник' }), eta(2, at, { request: '26860', brand: 'Ziffler', product: 'Кондиционер', requestedBy: 'Алимов', comments: [{ author: 'Рахимов', text: 'ждём деталь' }] })];
  const f = (q: string) => findEtas(rows, q).map((r) => r.request);
  assert.deepEqual([f('26860'), f('2686'), f('Заявка 26860'), f('ariza 126'), f('кондиц'), f('алимов'), f('ДЕТАЛЬ')], [['26860'], ['26860', '12686'], ['26860'], ['12686'], ['26860'], ['26860'], ['26860']]);
  assert.deepEqual([f('2'), f(''), f('99999')], [[], [], []]);
});

test('Enter по номеру заявки: точный номер или единственная карточка; неполный номер у нескольких — выбор', () => {
  const at = '2026-12-20T09:00:00Z', rows = [eta(1, at, { request: '27684', brand: 'Ziffler' }), eta(2, at, { request: '27685' }), eta(3, at, { request: '127684' })];
  const f = (q: string) => { const x = etaByNo(rows, q); return x && [x.hits.length, x.one?.request ?? null]; };
  assert.deepEqual([f('27684'), f('Заявка 27684'), f('27685'), f('2768'), f('1276')], [[2, '27684'], [2, '27684'], [1, '27685'], [3, null], [1, '127684']]);
  assert.deepEqual([f('99999'), f('ziffler'), f('2')], [null, null, null]);
});

test('поиск в чате: совпадение выделяется, а далёкое от начала — подтягивается', () => {
  assert.deepEqual(hitParts('Нечи киши ишлаяпти', 'КИШИ'), ['Нечи ', 'киши', ' ишлаяпти']);
  assert.deepEqual(hitParts('нет такого', 'иное'), ['нет такого', '', '']);
  const p = hitParts(`${'а'.repeat(60)} цель\nконец`, 'цель');
  assert.deepEqual([p[0].length, p[0][0], p[1], p[2]], [17, '…', 'цель', ' конец']);
});
