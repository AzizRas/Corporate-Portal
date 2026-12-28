// Кому и что сообщать по заявкам: колокольчик и push на языке сотрудника, событие в открытые вкладки, напоминания менеджерам о запросах срока.
import { q } from '../db.js';
import { liveBus } from '../live.js';
import { notify } from '../notify.js';
import { pushTo } from '../push.js';
import { NOT_OPEN, today } from './data.js';
import { BROKEN, hearers, PRIOR, REMIND_HOURS } from './eta.js';
import { arizaPool } from './pool.js';

export type Text = (t: (ru: string, uz: string) => string) => { title: string; body: string };
/** Событие без содержимого: вкладка сама перечитает то, что человеку доступно. */
export interface ArizaEvent { kind: 'eta' | 'akt' | 'data' | 'calls'; manager: number | null; to: number[] }
export const ETA_URL = '/#/ariza/eta', AKT_URL = '/#/ariza/akt';
/** Уведомление открывает сам запрос, а в шторке телефона разные заявки не вытесняют друг друга: там сообщения различаются по ссылке. */
export const etaUrl = (id: number) => `${ETA_URL}/${id}`;
/** АКТ, открытый сразу на этой заявке. */
export const aktUrl = (request: string) => `${AKT_URL}/${request}`;

export async function regionManagers(regionIds: number[]): Promise<{ regionId: number; userId: number }[]> {
  return (await q('SELECT r.id AS "regionId",u.id AS "userId" FROM arizalar.regions r JOIN users u ON u.id=r.user_id AND u.active WHERE r.active AND r.id=ANY($1::int[])', [regionIds])).rows as any;
}
export const chiefs = async (role: 'admin' | 'senior'): Promise<number[]> => (await q('SELECT a.user_id AS id FROM arizalar.access a JOIN users u ON u.id=a.user_id AND u.active WHERE a.role=$1', [role])).rows.map((r) => r.id);

export async function changed(kind: 'eta' | 'akt', regionId: number | null, to: number[] = []) {
  const manager = regionId ? (await regionManagers([regionId]))[0]?.userId ?? null : null;
  liveBus.emit('ariza', { kind, manager, to } satisfies ArizaEvent);
  return manager;
}

async function byLang(ids: number[], send: (ids: number[], m: { title: string; body: string }) => Promise<unknown>, text: Text) {
  if (!ids.length) return;
  const rows = (await q('SELECT id,lang FROM users WHERE id=ANY($1::int[]) AND active', [[...new Set(ids)]])).rows;
  for (const uz of [false, true]) {
    const part = rows.filter((r) => (r.lang === 'uz') === uz).map((r) => r.id as number);
    if (part.length) await send(part, text((ru, z) => (uz ? z : ru)));
  }
}
/** Ошибка уведомления не отменяет уже сохранённое действие. */
export const tell = (ids: number[], link: string, text: Text, sticky = false) =>
  byLang(ids, (to, m) => notify(to, 'ariza', m.title, m.body, link, { sticky }), text).catch((e) => console.error('[ariza]', e));

/* ---------- тексты уведомлений: одни и те же для действий в портале и для пришедших из дашборда (bridge-notices.ts) ---------- */
const dmy = (d: string) => d.split('-').reverse().join('.');
interface EtaNote { id: number; request: string; filial: string; regionId: number | null }
/** Регион и филиал: у менеджера регионов несколько, и по одному филиалу не видно, в чьём чате ждут ответа. */
async function place(e: { filial: string; regionId: number | null }): Promise<string> {
  const name = e.regionId ? (await q('SELECT name FROM arizalar.regions WHERE id=$1', [e.regionId])).rows[0]?.name as string | undefined : undefined;
  return name && name !== e.filial ? `${name} · ${e.filial}` : e.filial;
}
export async function askedNotice(e: EtaNote & { category: string; by: string; /** обещанный раньше срок: просят ускорить */ prior?: string | null }) {
  const manager = await changed('eta', e.regionId), urgent = e.category === 'urgent';
  const at = await place(e), prior = e.prior && e.prior >= today() ? e.prior : null;
  if (manager) await tell([manager], etaUrl(e.id), (t) => ({ title: `${urgent ? t('СРОЧНО! ', 'ZARUR! ') : ''}${prior ? t(`Просят ускорить: заявка ${e.request}`, `Tezlashtirish so‘raldi: ariza ${e.request}`) : t(`Новый запрос срока: заявка ${e.request}`, `Yangi muddat so‘rovi: ariza ${e.request}`)}`, body: `${at} · ${prior ? `${t('обещано', 'va’da')} ${dmy(prior)} · ` : ''}${t('спрашивает', 'so‘radi')}: ${e.by}` }), urgent);
}
/** Клиент спрашивает снова: запрос тот же, менеджеру — не чаще раза в REMIND_HOURS (решает eta.js). */
export async function againNotice(e: EtaNote & { category: string; by: string; asks: number }) {
  const manager = await changed('eta', e.regionId), urgent = e.category === 'urgent';
  const at = await place(e);
  if (manager) await tell([manager], etaUrl(e.id), (t) => ({ title: `${urgent ? t('СРОЧНО! ', 'ZARUR! ') : ''}${t(`Клиент спрашивает снова: заявка ${e.request}`, `Mijoz yana so‘radi: ariza ${e.request}`)}`, body: `${at} · ${t(`обращений: ${e.asks}`, `${e.asks} marta so‘radi`)} · ${e.by}` }), true);
}
export async function answeredNotice(e: EtaNote & { date: string; note: string; to: number[] }) {
  await changed('eta', e.regionId, e.to);
  await tell(e.to, etaUrl(e.id), (t) => ({ title: t(`Заявка ${e.request}: срок ${dmy(e.date)}`, `Ariza ${e.request}: muddat ${dmy(e.date)}`), body: `${e.filial}${e.note.trim() ? ` · ${e.note.trim()}` : ''}` }));
}
/** Комментарий сотрудника — менеджеру региона, комментарий менеджера — тем, кто ведёт переписку. */
/** Один срок сразу по нескольким заявкам: каждому получателю одно сообщение, сколько бы его заявок там ни было. */
export async function answeredManyNotice(list: (EtaNote & { to: number[] })[], date: string, note: string) {
  const regions = new Map<number | null, Set<number>>(), people = new Map<number, typeof list>();
  for (const e of list) for (const u of [...e.to, 0]) {
    if (!regions.has(e.regionId)) regions.set(e.regionId, new Set());
    if (!u) continue;
    regions.get(e.regionId)!.add(u); people.set(u, [...(people.get(u) ?? []), e]);
  }
  for (const [region, to] of regions) await changed('eta', region, [...to]);
  for (const [u, mine] of people) {
    if (mine.length === 1) { const e = mine[0]; await tell([u], etaUrl(e.id), (t) => ({ title: t(`Заявка ${e.request}: срок ${dmy(date)}`, `Ariza ${e.request}: muddat ${dmy(date)}`), body: `${e.filial}${note.trim() ? ` · ${note.trim()}` : ''}` })); continue; }
    const nums = mine.slice(0, 8).map((e) => e.request).join(', ') + (mine.length > 8 ? '…' : '');
    await tell([u], ETA_URL, (t) => ({ title: t(`Срок ${dmy(date)}, заявок: ${mine.length}`, `Muddat ${dmy(date)}, arizalar: ${mine.length}`), body: `${nums}${note.trim() ? ` · ${note.trim()}` : ''}` }));
  }
}
/** Срок перенесли на более поздний, не дождавшись обещанного дня, и это уже не первый перенос: старшему менеджеру, одним сообщением.
 *  Нарушенные обещания сюда не попадают — о них сообщает brokenPromises. */
export async function movedNotice(ids: number[]) {
  const rows = (await arizaPool().query(
    `SELECT s.request, s.moved FROM (SELECT x.eta_id, x.request_id::text AS request, x.date, x.at, row_number() OVER (PARTITION BY x.request_id ORDER BY x.at DESC, x.id DESC) AS n,
        lag(x.date) OVER w AS was, (SELECT count(*) FROM (SELECT y.date > lag(y.date) OVER (ORDER BY y.at, y.id) AS later FROM eta_promises y WHERE y.request_id = x.request_id) l WHERE l.later)::int AS moved
      FROM eta_promises x WHERE x.request_id IN (SELECT request_id FROM eta_requests WHERE id = ANY($1::int[])) WINDOW w AS (PARTITION BY x.request_id ORDER BY x.at, x.id)) s
     WHERE s.n = 1 AND s.eta_id = ANY($1::int[]) AND s.date > s.was AND (s.at AT TIME ZONE 'Asia/Tashkent')::date <= s.was AND s.moved > 1 ORDER BY s.request`, [ids])).rows as { request: string; moved: number }[];
  if (!rows.length) return;
  const nums = rows.slice(0, 5).map((r) => r.request).join(', ') + (rows.length > 5 ? ' …' : '');
  await tell(await chiefs('senior'), rows.length === 1 && ids.length === 1 ? etaUrl(ids[0]) : ETA_URL, (t) => (rows.length === 1
    ? { title: t(`Срок переносят снова: заявка ${nums}`, `Muddat yana surildi: ariza ${nums}`), body: t(`Переносов: ${rows[0].moved}`, `${rows[0].moved} marta surilgan`) }
    : { title: t(`Срок переносят снова, заявок: ${rows.length}`, `Muddat yana surildi: ${rows.length} ta ariza`), body: nums }));
}
export async function commentNotice(e: EtaNote & { author: string; text: string; byManager: boolean; to: number[] }) {
  const manager = await changed('eta', e.regionId, e.to);
  const at = e.byManager ? e.filial : await place(e);
  await tell(e.byManager ? e.to : manager ? [manager] : [], etaUrl(e.id), (t) => ({ title: t(`Заявка ${e.request}: новый комментарий`, `Ariza ${e.request}: yangi izoh`), body: `${at} · ${e.author}: ${e.text}` }));
}
/** Напоминание сразу о нескольких заявках: менеджеру одно сообщение на все. */
export async function remindManyNotice(list: EtaNote[]) {
  const people = new Map<number, EtaNote[]>();
  for (const region of new Set(list.map((e) => e.regionId))) {
    const manager = await changed('eta', region);
    if (manager) people.set(manager, [...(people.get(manager) ?? []), ...list.filter((e) => e.regionId === region)]);
  }
  for (const [manager, mine] of people) {
    const nums = mine.slice(0, 8).map((e) => e.request).join(', ') + (mine.length > 8 ? '…' : '');
    const at = await place(mine[0]);
    await tell([manager], mine.length === 1 ? etaUrl(mine[0].id) : ETA_URL, (t) => ({ title: mine.length === 1 ? t(`Напоминание: заявка ${mine[0].request}`, `Eslatma: ariza ${mine[0].request}`) : t(`Напоминание: ждут срока, заявок: ${mine.length}`, `Eslatma: muddat kutilmoqda, arizalar: ${mine.length}`),
      body: `${mine.length === 1 ? at : nums} · ${t('ждут ответа о сроке', 'muddat javobi kutilmoqda')}` }), true);
  }
}
export async function remindNotice(e: EtaNote) {
  const manager = await changed('eta', e.regionId);
  const at = await place(e);
  if (manager) await tell([manager], etaUrl(e.id), (t) => ({ title: t(`Напоминание: заявка ${e.request}`, `Eslatma: ariza ${e.request}`), body: `${at} · ${t('ждут ответа о сроке', 'muddat javobi kutilmoqda')}` }), true);
}
interface PartNote { request: string; name: string; regionId: number | null }
/** Менеджеру сообщаем только об отмене (по региону — одним сообщением), остальное таблица обновляет молча. */
export async function aktNotice(done: (PartNote & { status: string; reason: string })[]) {
  for (const regionId of new Set(done.filter((c) => c.regionId).map((c) => c.regionId))) {
    const manager = await changed('akt', regionId), rows = done.filter((c) => c.regionId === regionId && c.status === 'cancelled');
    if (manager && rows.length) await tell([manager], new Set(rows.map((r) => r.request)).size === 1 ? aktUrl(rows[0].request) : `${AKT_URL}/cancelled`, (t) => (rows.length === 1
      ? { title: t(`Заявка ${rows[0].request}: запчасть отменена`, `Ariza ${rows[0].request}: zapchast bekor qilindi`), body: `${rows[0].name} · ${rows[0].reason}` }
      : { title: t(`АКТ: отменено запчастей — ${rows.length}`, `AKT: ${rows.length} ta zapchast bekor qilindi`), body: `${rows.slice(0, 5).map((r) => r.request).join(', ')}${rows.length > 5 ? ' …' : ''} · ${rows[0].reason}` }));
  }
}
/** Отменённую запчасть исправили: администраторы заявок смотрят её заново. */
export async function fixedNotice(r: PartNote) {
  await changed('akt', r.regionId);
  await tell(await chiefs('admin'), aktUrl(r.request), (t) => ({ title: t(`Заявка ${r.request}: запчасть исправлена`, `Ariza ${r.request}: zapchast tuzatildi`), body: `${r.name} · ${t('посмотрите ещё раз', 'qayta ko‘rib chiqing')}` }));
}

/* ---------- напоминания ---------- */
export const REMIND_MINUTES = 5;
const SLACK_MS = 15_000;   // проверка идёт раз в 30 секунд: пятиминутное напоминание не должно съезжать на шаг
const range = (v: string | undefined, d: [number, number]): [number, number] => { const m = /^(\d{1,2})-(\d{1,2})$/.exec(v ?? ''); return m ? [Number(m[1]), Number(m[2])] : d; };
const LATEST = (where: string) => `(SELECT DISTINCT ON (request_id) request_id, filial, status FROM history
  WHERE request_id IN (SELECT request_id FROM eta_requests WHERE ${where}) ORDER BY request_id, day DESC) n
  JOIN filials f ON f.name = n.filial JOIN regions r ON r.id = f.region_id AND r.active`;
type Row = { request: string; regionId: number; category?: string };
const list = (rows: Row[]) => `${rows.slice(0, 5).map((r) => r.request).join(', ')}${rows.length > 5 ? ' …' : ''}`;
async function byManager(rows: Row[]) {
  const out = new Map<number, Row[]>();
  for (const m of await regionManagers([...new Set(rows.map((r) => r.regionId))])) out.set(m.userId, [...(out.get(m.userId) ?? []), ...rows.filter((r) => r.regionId === m.regionId)]);
  return out;
}

/** copy — данные скопированы из дашборда, следующая копия всё заменит (см. copy.ts), писать нельзя; bridge — дашборд и портал обмениваются изменениями (bridge.ts);
 *  own — портал сам по себе: последняя копия сделана или копий не было. */
export async function dataMode(): Promise<'own' | 'copy' | 'bridge'> {
  const r = (await arizaPool().query(`SELECT EXISTS(SELECT 1 FROM copy_runs) AND NOT EXISTS(SELECT 1 FROM copy_runs WHERE final) AS copy, COALESCE((SELECT (value->>'on')::boolean FROM public.settings WHERE key='ariza_bridge'),false) AS on`)).rows[0];
  return !r.copy ? 'own' : r.on && ['1', 'final'].includes(process.env.ARIZALAR_BRIDGE ?? '') ? 'bridge' : 'copy';
}
export const readOnly = async () => (await dataMode()) === 'copy';

/** В эти часы рабочего дня — одно сообщение обо всех нарушенных обещаниях. */
const SLOTS = [9, 14], TZ = 5 * 3600_000, DAY = 864e5;
const week = () => range(process.env.WORK_DAYS, [1, 6]), hours = () => range(process.env.WORK_HOURS, [9, 18]);
/** Момент, когда с from прошёл один рабочий день; пришедшее в нерабочее время считается с ближайшего рабочего утра. */
export function afterWorkday(from: Date): Date {
  const [open, close] = hours(), [first, last] = week(), off = (d: Date) => { const n = d.getUTCDay() || 7; return n < first || n > last; };
  let d = new Date(from.getTime() + TZ);
  const morning = (x: Date) => new Date(Math.floor(x.getTime() / DAY) * DAY + open * 3600_000);
  if (!off(d) && d.getUTCHours() < open) d = morning(d);
  else if (off(d) || d.getUTCHours() >= close) do d = morning(new Date(d.getTime() + DAY)); while (off(d));
  do d = new Date(d.getTime() + DAY); while (off(d));
  return new Date(d.getTime() - TZ);
}

/** Обещанный день прошёл, а заявка открыта: менеджеру и тем, кто спрашивал, — в первое рабочее утро, затем менеджеру в каждый из SLOTS.
 *  Старшему менеджеру — если обещание нарушено не в первый раз или менеджер молчит рабочий день; один раз до следующего ответа. */
async function brokenPromises(now: Date, day: string, hour: number): Promise<number> {
  const slot = SLOTS.filter((h) => h <= hour).at(-1);
  if (slot === undefined) return 0;
  const mark = JSON.stringify(`${day} ${slot}`);
  if (!(await q(`INSERT INTO settings(key,value) VALUES('ariza_slot',$1) ON CONFLICT (key) DO UPDATE SET value=$1,updated_at=now() WHERE settings.value IS DISTINCT FROM $1 RETURNING 1`, [mark])).rowCount) return 0;
  const pool = arizaPool();
  const rows = (await pool.query(
    `SELECT e.id, e.request_id::text AS request, r.id AS "regionId", e.status, e.requested_at AS asked, e.broken_notified_at AS told, e.senior_notified_at AS senior, CASE WHEN e.status = 'pending' THEN ${PRIOR('e')} END AS prior, ${BROKEN('e.request_id', '$2::date')} AS broken
     FROM (SELECT DISTINCT ON (request_id) * FROM eta_requests ORDER BY request_id, id DESC) e
       CROSS JOIN LATERAL (SELECT h.filial, h.status FROM history h WHERE h.request_id = e.request_id ORDER BY h.day DESC LIMIT 1) n
       JOIN filials f ON f.name = n.filial JOIN regions r ON r.id = f.region_id AND r.active
     WHERE n.status <> ALL($1) AND (e.status = 'pending' OR e.promised_date < $2::date)
     ORDER BY 9 DESC, (SELECT count(*) FROM eta_asks a WHERE a.request_id = e.request_id) DESC, e.id`, [NOT_OPEN, day])).rows as (Row & { id: number; status: string; asked: Date; told: Date | null; senior: Date | null; prior: string | null; broken: number })[];
  // просили ускорить, менеджер промолчал, и обещанный день прошёл: обещание нарушено, хотя ответа ещё ждут
  const late = rows.filter((r) => r.status === 'answered' || (!!r.prior && r.prior < day)), fresh = late.filter((r) => !r.told);
  for (const [id, mine] of await byManager(late)) {
    const url = mine.length === 1 ? etaUrl((mine[0] as any).id) : mine.some((r) => (r as any).status === 'pending') ? ETA_URL : `${ETA_URL}/broken`;
    const text: Text = (t) => ({ title: t(`Обещанный срок прошёл, заявок: ${mine.length}`, `Va’da muddati o‘tdi: ${mine.length} ta ariza`), body: `${list(mine)} · ${t('назовите новую дату и причину', 'yangi sana va sababini yozing')}` });
    // новое — в колокольчик, повтор о том же — только push
    if (mine.some((r) => !(r as any).told)) await tell([id], url, text, true);
    else await byLang([id], (x, m) => pushTo(x, { ...m, url, sticky: true }, { kind: 'ariza' }), text);
  }
  const askers = new Map<number, Row[]>();
  for (const r of fresh) for (const id of await hearers(pool, r.id)) askers.set(id, [...(askers.get(id) ?? []), r]);
  for (const [id, mine] of askers) await tell([id], mine.length === 1 ? etaUrl((mine[0] as any).id) : '/#/chat/ariza', (t) => ({ title: t(`Срок прошёл, заявка открыта: ${mine.length}`, `Muddat o‘tdi, ariza ochiq: ${mine.length} ta`), body: `${list(mine)} · ${t('у менеджера запрошена новая дата', 'menejerdan yangi sana so‘raldi')}` }));

  const silent = (r: (typeof rows)[number]) => { const from = r.status === 'pending' ? r.asked : r.told; return !!from && afterWorkday(from).getTime() <= now.getTime() + 15 * 60_000; };
  const again = rows.filter((r) => !r.senior && late.includes(r) && r.broken > 1), quiet = rows.filter((r) => !r.senior && !again.includes(r) && silent(r)), seniors = again.length + quiet.length ? await chiefs('senior') : [];
  if (seniors.length) await tell(seniors, `${ETA_URL}/senior`, (t) => ({ title: t(`Менеджер не держит срок, заявок: ${again.length + quiet.length}`, `Menejer muddatni bajarmayapti: ${again.length + quiet.length} ta ariza`),
    body: [again.length && `${t('Нарушено повторно', 'Takror buzilgan')}: ${list(again)}`, quiet.length && `${t('Нет ответа рабочий день', 'Bir ish kuni javob yo‘q')}: ${list(quiet)}`].filter(Boolean).join(' · ') }), true);
  await pool.query('UPDATE eta_requests SET broken_notified_at = $2 WHERE id = ANY($1::int[])', [fresh.map((r) => r.id), now]);
  if (seniors.length) await pool.query('UPDATE eta_requests SET senior_notified_at = $2 WHERE id = ANY($1::int[])', [[...again, ...quiet].map((r) => r.id), now]);
  for (const id of new Set(fresh.map((r) => r.regionId))) await changed('eta', id);   // карточки вернулись в чат региона
  return late.length;
}

/** Менеджеру: утром в обещанный день — «сегодня срок», а по запросам без ответа — каждые 5 минут в рабочее время (WORK_HOURS, WORK_DAYS); просьба ускорить, пока обещанный день не прошёл, — раз в REMIND_HOURS. В колокольчик не пишем, только push. */
export async function remind(now = new Date()): Promise<number> {
  if (await readOnly()) return 0;   // напоминает дашборд
  const d = new Date(now.getTime() + 5 * 3600_000), day = d.toISOString().slice(0, 10), hour = d.getUTCHours(), weekday = d.getUTCDay() || 7;
  const [from, to] = hours(), [first, last] = week();
  if (hour < from || hour >= to) return 0;
  const pool = arizaPool(), push = (ids: number[], text: Text, what: 'today' | 'wait', sticky: boolean) => byLang(ids, (x, m) => pushTo(x, { ...m, url: `${ETA_URL}/${what}`, sticky }, { kind: 'ariza' }), text);
  const due = (await pool.query(
    `UPDATE eta_requests e SET due_notified_at = $1 FROM ${LATEST("status = 'answered'")}
     WHERE n.request_id = e.request_id AND n.status <> ALL($2) AND e.promised_date = $3 AND e.due_notified_at IS NULL
       AND (e.answered_at AT TIME ZONE 'Asia/Tashkent')::date < $3::date
       AND e.id IN (SELECT DISTINCT ON (request_id) id FROM eta_requests WHERE status = 'answered' ORDER BY request_id, id DESC)
     RETURNING e.request_id::text AS request, r.id AS "regionId"`, [now, NOT_OPEN, day])).rows as Row[];
  for (const [id, rows] of await byManager(due)) await push([id], (t) => ({ title: t(`Срок сегодня, заявок: ${rows.length}`, `Bugun muddat: ${rows.length} ta ariza`), body: list(rows) }), 'today', true);
  if (weekday < first || weekday > last) return due.length;
  const late = await brokenPromises(now, day, hour);
  const waiting = (await pool.query(
    `UPDATE eta_requests e SET auto_reminded_at = $1 FROM ${LATEST("status = 'pending'")}
     WHERE n.request_id = e.request_id AND n.status <> ALL($2) AND e.status = 'pending' AND coalesce(e.auto_reminded_at, e.requested_at) <= CASE WHEN ${PRIOR('e')} >= $4::date THEN $5::timestamptz ELSE $3::timestamptz END
     RETURNING e.request_id::text AS request, r.id AS "regionId", e.category`, [now, NOT_OPEN, new Date(now.getTime() - REMIND_MINUTES * 60_000 + SLACK_MS), day, new Date(now.getTime() - REMIND_HOURS * 3600_000 + SLACK_MS)])).rows as Row[];
  for (const [id, rows] of await byManager(waiting)) {
    const urgent = rows.some((r) => r.category === 'urgent');
    await push([id], (t) => ({ title: `${urgent ? t('СРОЧНО! ', 'ZARUR! ') : ''}${t(`Ждут ответа, запросов: ${rows.length}`, `Javob kutilmoqda: ${rows.length} ta so‘rov`)}`, body: list(rows) }), 'wait', urgent);
  }
  return due.length + late + waiting.length;
}

/* ---------- мнение клиента о закрытой заявке ---------- */
/** Менеджеру — карточка в чате его региона. Менеджера нет — сообщаем администраторам заявок, иначе недовольство никто не увидит. */
export async function unhappyNotice(e: EtaNote & { note: string }) {
  const manager = await changed('eta', e.regionId), at = await place(e);
  await tell(manager ? [manager] : await chiefs('admin'), manager ? `/#/chat/reg:${e.regionId}` : e.regionId ? '/#/ariza/managers' : '/#/ariza/settings',
    (t) => ({ title: t(`Клиент недоволен: заявка ${e.request}`, `Mijoz norozi: ariza ${e.request}`), body: `${at} · ${e.note}${manager ? '' : ` · ${t('нет регионального менеджера', 'region menejer biriktirilmagan')}`}` }));
}
export async function unhappyAnswered(e: EtaNote & { reply: string | null; userId: number | null }) {
  const to = e.userId ? [e.userId] : [];
  await changed('eta', e.regionId, to);
  await tell(to, '/#/chat/ariza', (t) => ({ title: t(`Заявка ${e.request}: менеджер ответил на недовольство клиента`, `Ariza ${e.request}: menejer mijoz noroziligiga javob berdi`), body: e.reply ?? '' }));
}
