// Карточки запросов срока в ленте чата региона. Они не хранятся как сообщения: сервер отдаёт сами запросы, поэтому ответ из чата, из «Заявок» и из дашборда виден здесь сразу.
// Чистый модуль (тест — server/test/ariza-chat.test.ts).
export interface EtaRow { id: number; request: string; status: string; open: boolean; category: string; turn?: string; requestedAt: string; answeredAt?: string | null; [k: string]: any }
export interface Placed { r: EtaRow; /** перед карточкой нужна плашка с датой */ day: boolean }
const KEEP_DAYS = 14, KEEP = 40;
const ms = (iso: string) => new Date(iso).getTime();

/** Что показывать: ждущие ответа — все, решённые — за две недели и не больше сорока. По времени запроса. */
export function chatEtas(lists: { pending: EtaRow[]; answered: EtaRow[]; closed: EtaRow[] }, now = Date.now()): EtaRow[] {
  const rest = [...lists.answered, ...lists.closed];
  const old = rest.filter((r) => r.turn !== 'reply' && now - ms(r.answeredAt ?? r.requestedAt) < KEEP_DAYS * 864e5).sort((a, b) => ms(b.requestedAt) - ms(a.requestedAt)).slice(0, KEEP);
  return [...lists.pending, ...rest.filter((r) => r.turn === 'reply'), ...old].sort((a, b) => ms(a.requestedAt) - ms(b.requestedAt) || a.id - b.id);
}

/** Ждут: сначала срочные, затем самые старые. */
const ORDER = ['urgent', 'repeat', 'overdue', 'info', 'other'];
export const waitingEtas = (rows: EtaRow[]): EtaRow[] => rows.filter((r) => r.open && (r.status === 'pending' || r.turn === 'reply'))
  .sort((a, b) => ORDER.indexOf(a.category) - ORDER.indexOf(b.category) || ms(a.requestedAt) - ms(b.requestedAt));

/** Место карточек между сообщениями. Пока старые сообщения не догружены (hasMore), решённые карточки старше первого скрыты, а ждущие стоят сверху. */
export function placeEtas(msgs: { id: number; created_at: string }[], etas: EtaRow[], hasMore: boolean, dayKey: (iso: string) => string) {
  const before = new Map<number, Placed[]>(), tail: Placed[] = [], days = new Set<number>();
  const list = hasMore && msgs.length ? etas.filter((r) => ms(r.requestedAt) >= ms(msgs[0].created_at) || (r.open && r.status === 'pending')) : etas;
  let i = 0, last = '';
  const put = (to: Placed[], r: EtaRow) => { const k = dayKey(r.requestedAt); to.push({ r, day: k !== last }); last = k; };
  for (const m of msgs) {
    const at: Placed[] = [];
    while (i < list.length && ms(list[i].requestedAt) <= ms(m.created_at)) put(at, list[i++]);
    if (at.length) before.set(m.id, at);
    const k = dayKey(m.created_at);
    if (k !== last) days.add(m.id);
    last = k;
  }
  while (i < list.length) put(tail, list[i++]);
  return { before, tail, days };
}
