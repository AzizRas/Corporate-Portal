// Карточки запросов срока в ленте чата региона: отбор, порядок и плашки дат (web/src/ariza/eta-line.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chatEtas, placeEtas, waitingEtas } from '../../web/src/ariza/eta-line.ts';

const day = (iso: string) => iso.slice(0, 10);
const eta = (id: number, at: string, o: any = {}) => ({ id, request: String(id), status: 'pending', open: true, category: 'info', turn: 'wait', requestedAt: at, comments: [], ...o });
const msg = (id: number, at: string) => ({ id, created_at: at });

test('карточки встают между сообщениями по времени запроса, дата — один раз', () => {
  const p = placeEtas([msg(1, '2026-12-25T10:00:00Z'), msg(2, '2026-12-26T10:00:00Z')], [eta(7, '2026-12-25T12:00:00Z'), eta(8, '2026-12-26T09:00:00Z'), eta(9, '2026-12-26T11:00:00Z')], false, day);
  assert.deepEqual(p.before.get(2)!.map((x) => [x.r.id, x.day]), [[7, false], [8, true]]);
  assert.deepEqual([...p.days], [1], 'у второго сообщения плашку уже поставила карточка');
  assert.deepEqual(p.tail.map((x) => [x.r.id, x.day]), [[9, false]]);
  assert.deepEqual(placeEtas([], [eta(1, '2026-12-26T09:00:00Z')], false, day).tail.map((x) => x.day), [true], 'чат без сообщений');
});

test('пока история не догружена, старые решённые карточки скрыты, ждущие видны', () => {
  const p = placeEtas([msg(5, '2026-12-26T10:00:00Z')], [eta(1, '2026-12-20T09:00:00Z', { status: 'answered' }), eta(2, '2026-12-21T09:00:00Z')], true, day);
  assert.deepEqual(p.before.get(5)!.map((x) => x.r.id), [2]);
});

test('отбор: ждущие все, решённые — за две недели; срочные первыми', () => {
  const now = Date.parse('2026-12-26T12:00:00Z');
  const old = eta(1, '2026-11-01T09:00:00Z'), done = eta(2, '2026-11-02T09:00:00Z', { status: 'answered', answeredAt: '2026-11-03T09:00:00Z', turn: 'done' });
  const asked = eta(3, '2026-11-04T09:00:00Z', { status: 'answered', answeredAt: '2026-11-04T10:00:00Z', turn: 'reply' }), fresh = eta(4, '2026-12-25T09:00:00Z', { status: 'answered', answeredAt: '2026-12-25T10:00:00Z', turn: 'done' });
  const hot = eta(5, '2026-12-26T09:00:00Z', { category: 'urgent' }), closed = eta(6, '2026-12-24T09:00:00Z', { open: false, turn: 'done' });
  const rows = chatEtas({ pending: [hot, old], answered: [done, asked, fresh], closed: [closed] }, now);
  assert.deepEqual(rows.map((r) => r.id), [1, 3, 6, 4, 5]);
  assert.deepEqual(waitingEtas(rows).map((r) => r.id), [5, 1, 3]);
});
