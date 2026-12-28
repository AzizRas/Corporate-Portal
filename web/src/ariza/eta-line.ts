// Карточки запросов срока в ленте чата региона. Они не хранятся как сообщения: сервер отдаёт сами запросы, поэтому ответ из чата, из «Заявок» и из дашборда виден здесь сразу.
// В ленте только то, где нужно действие: ждут срока, ждут ответа на вопрос, обещание нарушено. Остальное — в списке «Обещано».
// Чистый модуль (тест — server/test/ariza-chat.test.ts).
export interface EtaRow { id: number; request: string; status: string; open: boolean; category: string; turn?: string; requestedAt: string; answeredAt?: string | null; promisedDate?: string | null; comments?: any[]; /** место в ленте */ at?: string; [k: string]: any }
export interface EtaLists { pending: EtaRow[]; answered: EtaRow[]; closed?: EtaRow[] }
export interface Placed { r: EtaRow; /** перед карточкой нужна плашка с датой */ day: boolean }
const ms = (iso: string) => new Date(iso).getTime();

/** Обещанный день прошёл, а заявка открыта. То же правило на сервере (сводка для списка чатов). */
export const broken = (r: EtaRow, today: string) => r.open && !r.superseded && r.status === 'answered' && !!r.promisedDate && r.promisedDate < today;
const active = (r: EtaRow, today: string) => r.open && (r.status === 'pending' || r.turn === 'reply' || broken(r, today));

/** Место в ленте: нарушенное обещание — утро следующего дня (9:00 по Ташкенту), новый вопрос — время последнего комментария, иначе время запроса. */
function placeAt(r: EtaRow, today: string): string {
  if (broken(r, today)) return new Date(Date.parse(`${r.promisedDate}T04:00:00Z`) + 864e5).toISOString();
  return r.status === 'answered' && r.turn === 'reply' && r.comments?.length ? r.comments[r.comments.length - 1].at : r.requestedAt;
}
/** keep — только что отвеченные: карточка ещё несколько секунд показывает «Срок», а потом уходит. */
export const chatEtas = (lists: EtaLists, today: string, keep: ReadonlySet<number> = new Set()): EtaRow[] =>
  [...lists.pending, ...lists.answered].filter((r) => active(r, today) || keep.has(r.id)).map((r) => ({ ...r, at: placeAt(r, today) })).sort((a, b) => ms(a.at) - ms(b.at) || a.id - b.id);

/** «Обещано»: срок назван и ещё не прошёл (просят ускорить — карточка уже в ленте, нового запроса); ближайшие первыми. */
export const promisedEtas = (lists: EtaLists, today: string): EtaRow[] => lists.answered.filter((r) => r.open && !r.superseded && !active(r, today))
  .sort((a, b) => String(a.promisedDate).localeCompare(String(b.promisedDate)) || a.id - b.id);

/** Ждут: нарушенные обещания, затем срочные, затем те, о которых клиент спрашивал чаще, затем самые старые. */
const ORDER = ['urgent', 'repeat', 'overdue', 'info', 'other'];
export const waitingEtas = (rows: EtaRow[], today: string): EtaRow[] => rows.filter((r) => active(r, today))
  .sort((a, b) => Number(broken(b, today)) - Number(broken(a, today)) || Number(b.category === 'urgent') - Number(a.category === 'urgent') || (b.asks ?? 1) - (a.asks ?? 1) || ORDER.indexOf(a.category) - ORDER.indexOf(b.category) || ms(a.requestedAt) - ms(b.requestedAt));

export type EtaFilter = 'all' | 'urgent' | 'broken' | 'mine';
/** Отбор в ленте: срочные, с нарушенным обещанием, свои (о которых спрашивал сам). Только что отвеченная остаётся на месте, пока её держит keep. */
export const filterEtas = (rows: EtaRow[], f: EtaFilter, today: string, me: number, keep: ReadonlySet<number> = new Set()): EtaRow[] => (f === 'all' ? rows : rows.filter((r) =>
  f === 'urgent' ? r.category === 'urgent' : f === 'mine' ? !!r.askers?.includes(me) : broken(r, today) || (keep.has(r.id) && !!r.broken)));

/** Поиск в чате региона по его карточкам: номер (можно часть), бренд, товар, филиал, сотрудники, комментарии. Совпавшие по номеру — первыми. */
export function findEtas(rows: EtaRow[], query: string): EtaRow[] {
  const s = bare(query);
  if (s.length < 2) return [];
  const byNo = rows.filter((r) => r.request.includes(s)).sort((a, b) => Number(b.request.startsWith(s)) - Number(a.request.startsWith(s)));
  const text = (r: EtaRow) => [r.brand, r.product, r.filial, r.requestedBy, r.lastAsk?.by, r.lastAsk?.note, r.note, r.manager, r.replyNote, ...(r.comments ?? []).flatMap((c) => [c.author, c.text])].filter(Boolean).join('\n').toLowerCase();
  return [...byNo, ...rows.filter((r) => !byNo.includes(r) && text(r).includes(s))];
}

const bare = (query: string) => query.trim().toLowerCase().replace(/^(?:заявка|ariza|№|#)\s*(?=\d)/, '');

/** Набран номер заявки: hits — карточки с ним, one — куда вести по Enter (точный номер или единственная). Не номер — null. */
export function etaByNo(rows: EtaRow[], query: string): { hits: EtaRow[]; one: EtaRow | null } | null {
  const s = bare(query);
  if (!/^\d{2,}$/.test(s)) return null;
  const hits = rows.filter((r) => r.request.includes(s));
  return hits.length ? { hits, one: hits.find((r) => r.request === s) ?? (hits.length === 1 ? hits[0] : null) } : null;
}

/** Место карточек между сообщениями; старше первого загруженного сообщения — сверху. */
export function placeEtas(msgs: { id: number; created_at: string }[], etas: EtaRow[], dayKey: (iso: string) => string) {
  const before = new Map<number, Placed[]>(), tail: Placed[] = [], days = new Set<number>(), at = (r: EtaRow) => r.at ?? r.requestedAt;
  let i = 0, last = '';
  const put = (to: Placed[], r: EtaRow) => { const k = dayKey(at(r)); to.push({ r, day: k !== last }); last = k; };
  for (const m of msgs) {
    const list: Placed[] = [];
    while (i < etas.length && ms(at(etas[i])) <= ms(m.created_at)) put(list, etas[i++]);
    if (list.length) before.set(m.id, list);
    const k = dayKey(m.created_at);
    if (k !== last) days.add(m.id);
    last = k;
  }
  while (i < etas.length) put(tail, etas[i++]);
  return { before, tail, days };
}
