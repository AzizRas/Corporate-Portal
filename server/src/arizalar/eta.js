// Muddat so'rovi: operator → region menejer. Hudud — filial → hudud → regions.user_id zanjiri bo'yicha (parts.js kabi).
import { audit, NOT_OPEN, today } from './data.js';
import { addDays } from './estimate.js';
import { tx } from './db.js';
import { UserError } from './errors.js';
import { phones } from './phone.js';
import { ownRegions } from './parts.js';

/** Qat’iy qoida: ariza 3 kalendar kunda yopilishi kerak; 13-da ochilgani 16-dan keyin ham ochiq bo‘lsa, muddati o‘tgan. */
export const OVERDUE_DAYS = 3;
/** Imkon qadar qisqa muddat: ko'pi bilan shuncha kun; REASON_AFTER dan uzog'iga sabab majburiy. */
export const MAX_AHEAD = 7;
export const REASON_AFTER = 3;
/** Kategoriyalar muhimlik tartibida: ro'yxatda va javob navbatida shu tartib. */
export const CATEGORIES = ['urgent', 'repeat', 'overdue', 'info', 'other'];

const number = (day) => Date.parse(`${day}T00:00:00Z`) / 86400000;
export const isOverdue = (received, now = today()) => number(now) - number(received) > OVERDUE_DAYS;

const clean = (s) => s.trim().replace(/\s+/g, ' ');
const checkText = (text, what) => {
  if (phones(text).length) throw new UserError(`${what}ga telefon raqam yozmang`, `Не пишите номер телефона в комментарии`);
};

/** Arizaning oxirgi holati va hududi. */
async function where(c, id) {
  const { rows } = await c.query(
    `SELECT n.status, n.received, n.filial, r.id AS region_id FROM history n JOIN filials f ON f.name = n.filial LEFT JOIN regions r ON r.id = f.region_id AND r.active
     WHERE n.request_id = $1 ORDER BY n.day DESC LIMIT 1`,
    [id],
  );
  if (!rows[0]) throw new UserError('Ariza topilmadi', 'Заявка не найдена');
  return { open: !NOT_OPEN.includes(rows[0].status), received: rows[0].received, filial: rows[0].filial, regionId: rows[0].region_id };
}

/**
 * So‘rov tomonida yozishmani yuritayotgan xodim: oxirgi izoh yozgan (menejer emas), izoh bo‘lmasa so‘ragan.
 * Menejerning javobi va izohi shunga va so‘ragan operatorga (mijozga aytishi kerak) boradi; qolganlar tarixni ko‘radi, xabar olmaydi.
 */
const OWNER = `coalesce((SELECT who(k.login) FROM eta_comments k WHERE k.eta_id = e.id AND role_of(k.login) <> 'manager' ORDER BY k.id DESC LIMIT 1), who(e.requested_by))`;
const SEEN = (me) => `coalesce((SELECT max(v.seen_at) FROM eta_seen v WHERE v.eta_id = e.id AND who(v.login) = ${me}), '-infinity')`;
/** me — so‘rov parametri («$6»): berilsa, izohlarda «new» belgisi shu xodimga nisbatan hisoblanadi. */
const fields = (me) => `e.id, e.request_id::text AS request, name_of(e.requested_by) AS "requestedBy", who(e.requested_by) AS "requesterId", e.category,
  role_of(e.requested_by) AS "requesterRole", e.requested_at AS "requestedAt", e.note, e.status, e.reminded_at AS "remindedAt",
  e.office_skip_at AS "officeSkip", e.manager_skip_at AS "managerSkip", name_of(e.answered_by) AS "answeredBy", coalesce(m.name, name_of(e.answered_by), '') AS manager, e.answered_at AS "answeredAt", e.promised_date AS "promisedDate", e.reply_note AS "replyNote",
  (SELECT coalesce(json_agg(json_build_object('author', coalesce(name_of(k.login), k.author), 'at', k.created_at, 'text', k.body, 'role', role_of(k.login)${me ? `, 'new', who(k.login) IS DISTINCT FROM ${me} AND k.created_at > ${SEEN(me)}` : ''}) ORDER BY k.id), '[]') FROM eta_comments k WHERE k.eta_id = e.id) AS comments,
  (SELECT count(*) FROM (SELECT x.promised_date > lag(x.promised_date) OVER (ORDER BY x.id) AS later FROM eta_requests x
     WHERE x.request_id = e.request_id AND x.status = 'answered' AND x.id <= e.id) s WHERE s.later)::int AS moved`;

/**
 * Navbat kimda: reply — qarayotgan tomon javob yozishi kerak, wait — menejerdan kutilmoqda, done — ochiq savol yo‘q.
 * Menejer bitta tomon, qolganlar (operator, rahbarlar) ikkinchisi;
 * ikkinchi tomonda javob faqat yozishmani yuritayotgan xodimdan (r.mine) kutiladi. Muddat javobining o‘ziga javob talab qilinmaydi.
 */
export function turnOf(r, manager) {
  if (r.open === false || r.superseded) return 'done';
  const pending = r.status === 'pending';
  if (manager && pending) return 'reply';
  const last = r.comments.at(-1);
  // muddat oxirgi izohdan keyin berilgan bo‘lsa, savol yopilgan
  if (!last || (!pending && new Date(r.answeredAt) > new Date(last.at))) return pending ? 'wait' : 'done';
  const skipped = (at) => at && new Date(at) >= new Date(last.at);
  if (manager) return last.role !== 'manager' && !skipped(r.managerSkip) ? 'reply' : 'done';
  if (last.role === 'manager') return r.mine && !skipped(r.officeSkip) ? 'reply' : pending ? 'wait' : 'done';
  return pending || !skipped(r.managerSkip) ? 'wait' : 'done';
}

/** «Javob shart emas»: oxirgi xabar javobsiz qoladi. Menejer muddat so‘rovini bunday yopa olmaydi. */
export async function skipEta(pool, user, etaId, scope) {
  const row = await getEta(pool, etaId, scope);
  if (row.turn !== 'reply') throw new UserError('Bu so‘rovda sizdan javob kutilmayapti', 'По этому запросу от вас ответа не ждут');
  const manager = user.role === 'manager';
  if (manager && row.status === 'pending') throw new UserError('Muddat so‘rovi javobsiz qolmaydi: sana tanlang', 'Запрос срока нельзя оставить без ответа: выберите дату');
  await pool.query(`UPDATE eta_requests SET ${manager ? 'manager_skip_at' : 'office_skip_at'} = now() WHERE id = $1`, [etaId]);
  await markSeen(pool, user, etaId);
  await audit(pool, user.login, 'Muddat so‘rovi', `Ariza ${row.request}: javob shart emas`);
  return { request: row.request, regionId: row.regionId };
}

/** Ariza kartasi uchun: har bir arizaning oxirgi so'rovi (ochiq bo'lsa kutilmoqda, bo'lmasa oxirgi javob). */
export async function latest(pool, ids) {
  if (!ids.length) return new Map();
  const { rows } = await pool.query(
    `SELECT DISTINCT ON (e.request_id) ${fields()},
       (SELECT f.region_id FROM history n JOIN filials f ON f.name = n.filial WHERE n.request_id = e.request_id ORDER BY n.day DESC LIMIT 1) AS "regionId"
     FROM eta_requests e LEFT JOIN public.users m ON m.id = e.user_id
     WHERE e.request_id = ANY($1::bigint[]) ORDER BY e.request_id, e.id DESC`,
    [ids],
  );
  return new Map(rows.map((r) => [r.request, r]));
}

/** Operator (yoki rahbar) so'raydi: ariza ochiq va muddati o'tgan bo'lishi, ochiq so'rov bo'lmasligi shart. */
export function requestEta(pool, user, id, category, note = '') {
  const text = clean(note);
  checkText(text, 'Izoh');
  if (!CATEGORIES.includes(category)) throw new UserError('Kategoriyani tanlang', 'Выберите причину запроса');
  if (category === 'other' && !text) throw new UserError('«Boshqa» tanlansa, izoh yozing', 'Для причины «Другое» напишите комментарий');
  return tx(pool, async (c) => {
    await c.query('SELECT pg_advisory_xact_lock(5, $1)', [id % 2147483647]);
    const w = await where(c, id);
    if (!w.open) throw new UserError('Ariza yopilgan: muddat so‘ralmaydi', 'Заявка закрыта: срок не запрашивается');
    if (!isOverdue(w.received)) throw new UserError(`Arizaning ${OVERDUE_DAYS} kunlik muddati hali o‘tmagan: muddat so‘ralmaydi`, `Срок заявки (${OVERDUE_DAYS} дня) ещё не прошёл: запрашивать рано`);
    if (!w.regionId) throw new UserError('Arizaning hududi aniqlanmagan: region menejer yo‘q', 'У заявки не определён регион: нет регионального менеджера');
    const { rows } = await c.query('SELECT 1 FROM eta_requests WHERE request_id = $1 AND status = \'pending\'', [id]);
    if (rows[0]) throw new UserError('So‘rov allaqachon yuborilgan, javob kutilmoqda', 'Запрос уже отправлен, ждём ответа');
    const made = (await c.query('INSERT INTO eta_requests (request_id, requested_by, note, category) VALUES ($1,$2,$3,$4) RETURNING id', [id, user.login, text, category])).rows[0];
    await audit(c, user.login, 'Muddat so‘rovi', `Ariza ${id}: muddat so‘raldi [${category}]${text ? ` (${text})` : ''}`);
    return { id: made.id, regionId: w.regionId, filial: w.filial };
  });
}

/** Javob faqat shu hududning region menejeridan; sana bugundan oldin bo'lmaydi. */
export function answerEta(pool, user, etaId, date, note = '') {
  const text = clean(note);
  checkText(text, 'Izoh');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || Number.isNaN(number(date))) throw new UserError('Sana noto‘g‘ri', 'Неверная дата');
  const now = today();
  if (date < now) throw new UserError('O‘tgan sanani tanlab bo‘lmaydi', 'Прошедшую дату выбрать нельзя');
  if (date > addDays(now, MAX_AHEAD)) throw new UserError(`Muddat ko‘pi bilan ${MAX_AHEAD} kun`, `Срок — не больше ${MAX_AHEAD} дней`);
  if (date > addDays(now, REASON_AFTER) && !text) throw new UserError(`${REASON_AFTER} kundan uzoq muddat uchun sababini yozing`, `Для срока дольше ${REASON_AFTER} дней укажите причину`);
  return tx(pool, async (c) => {
    const e = (await c.query('SELECT request_id::text AS request, status, who(requested_by) AS "requestedBy" FROM eta_requests WHERE id = $1 FOR UPDATE', [etaId])).rows[0];
    if (!e) throw new UserError('So‘rov topilmadi', 'Запрос не найден');
    const w = await where(c, e.request);
    if (!w.regionId || !(await ownRegions(c, user)).includes(w.regionId)) throw new UserError('Bu ariza sizning hududingizga tegishli emas', 'Эта заявка не из вашего региона');
    if (e.status !== 'pending') throw new UserError('Bu so‘rovga javob berilgan', 'На этот запрос уже ответили');
    if (!w.open) throw new UserError('Ariza yopilgan', 'Заявка закрыта');
    await c.query('UPDATE eta_requests SET status = \'answered\', answered_by = $1, user_id = $2, answered_at = now(), promised_date = $3, reply_note = $4 WHERE id = $5', [user.login, user.id, date, text, etaId]);
    await audit(c, user.login, 'Muddat so‘rovi', `Ariza ${e.request}: muddat ${date}${text ? ` (${text})` : ''}`);
    await markSeen(c, user, etaId);
    return { to: await hearers(c, etaId), request: e.request, requestedBy: e.requestedBy, regionId: w.regionId, filial: w.filial };
  });
}

/**
 * So'rovga izoh (javobdan oldin ham, keyin ham): hududning region menejeri yoki so'rov tomoni, har kim o'z nomidan.
 * Muddat sanasi o'zgarmaydi.
 */
export function commentEta(pool, user, etaId, note) {
  const text = clean(note);
  if (!text) throw new UserError('Izoh yozing', 'Напишите комментарий');
  checkText(text, 'Izoh');
  return tx(pool, async (c) => {
    const e = (await c.query('SELECT request_id::text AS request, status, who(requested_by) AS "requestedBy" FROM eta_requests WHERE id = $1 FOR UPDATE', [etaId])).rows[0];
    // operator faqat o‘z so‘roviga yozadi (boshqalarniki unga ko‘rinmaydi)
    if (!e || (user.role === 'operator' && e.requestedBy !== user.id)) throw new UserError('So‘rov topilmadi', 'Запрос не найден');
    const w = await where(c, e.request);
    if (user.role === 'manager' && (!w.regionId || !(await ownRegions(c, user)).includes(w.regionId))) throw new UserError('Bu ariza sizning hududingizga tegishli emas', 'Эта заявка не из вашего региона');
    if (!w.open) throw new UserError('Ariza yopilgan', 'Заявка закрыта');
    const { rows } = await c.query(
      `INSERT INTO eta_comments (eta_id, login, author, body) VALUES ($1, $2, $3, $4) RETURNING author`,
      [etaId, user.login, user.name, text],
    );
    await audit(c, user.login, 'Muddat so‘rovi', `Ariza ${e.request}: izoh (${text})`);
    await markSeen(c, user, etaId);
    // xodimning izohi boshqa xodimlarga bormaydi (menejerga hudud bo‘yicha yuboriladi)
    return { to: user.role === 'manager' ? await hearers(c, etaId) : [], request: e.request, requestedBy: e.requestedBy, regionId: w.regionId, filial: w.filial, author: rows[0].author, text };
  });
}

/** Menejer xabarini oladiganlar (push va SSE uchun): yozishmani yuritayotgan xodim va so‘ragan operator. */
export async function hearers(c, etaId) {
  const { rows } = await c.query(`SELECT u.id FROM eta_requests e JOIN public.users u ON u.active AND (u.id = ${OWNER} OR (u.id = who(e.requested_by) AND role_of(e.requested_by) = 'operator')) WHERE e.id = $1`, [etaId]);
  return rows.map((r) => r.id);
}

const markSeen = (c, user, etaId) =>
  c.query('INSERT INTO eta_seen (eta_id, login) VALUES ($1, $2) ON CONFLICT (eta_id, login) DO UPDATE SET seen_at = now()', [etaId, user.login]);

/** Xodim so‘rovni ochib o‘qidi (faqat o‘ziga ko‘rinadigan so‘rov). */
export async function seeEta(pool, user, etaId, scope) {
  await getEta(pool, etaId, scope);
  await markSeen(pool, user, etaId);
}

/**
 * Boshqalarning xodim hali o‘qimagan javobi yoki izohi. Menejerga hududidagi barcha so‘rovlar,
 * qolganlarga o‘zi yuritayotgan (OWNER) so‘rovlar; so‘ragan operatorga bulardan tashqari menejerning javobi va izohi.
 */
const NEWS = (me, from = 'true') => `(EXISTS (SELECT 1 FROM eta_comments k WHERE k.eta_id = e.id AND who(k.login) IS DISTINCT FROM ${me} AND k.created_at > ${SEEN(me)} AND ${from})
    OR (e.status = 'answered' AND who(e.answered_by) IS DISTINCT FROM ${me} AND e.answered_at > ${SEEN(me)}))`;
const UNREAD = (me, everyone) => `(((${everyone} OR ${OWNER} = ${me}) AND ${NEWS(me)})
  OR (who(e.requested_by) = ${me} AND role_of(e.requested_by) = 'operator'
    AND ${NEWS(me, "role_of(k.login) = 'manager'")}))`;

/**
 * So'rovlar, bitta so'rov bilan. Menejer faqat o'z hududlarini ko'radi (regions berilganda), operator faqat o'zinikini (by).
 * Arizaning oxirgi holati har biri uchun indeks orqali olinadi: history'ning hammasi o'qilmaydi.
 */
async function selectEtas(pool, { regions, by = null, me = 0, everyone = false, id = null }) {
  const { rows } = await pool.query(
    `SELECT ${fields('$4')}, coalesce(r.name, 'Hududsiz') AS region, r.id AS "regionId", n.brand_id AS "brandId", b.name AS brand, n.product, n.model, n.description, n.filial, n.received, n.status AS "requestStatus",
       n.status <> ALL($1) AS open, (now() AT TIME ZONE 'Asia/Tashkent')::date - n.received AS age, ${UNREAD('$4::int', '$5')} AS unread, ${OWNER} = $4 AS mine,
       EXISTS (SELECT 1 FROM eta_requests x WHERE x.request_id = e.request_id AND x.id > e.id) AS superseded
     FROM eta_requests e
       CROSS JOIN LATERAL (SELECT h.* FROM history h WHERE h.request_id = e.request_id ORDER BY h.day DESC LIMIT 1) n
       JOIN brands b ON b.id = n.brand_id LEFT JOIN filials f ON f.name = n.filial LEFT JOIN regions r ON r.id = f.region_id LEFT JOIN public.users m ON m.id = e.user_id
     WHERE ($2::int[] IS NULL OR r.id = ANY($2)) AND ($3::int IS NULL OR who(e.requested_by) = $3) AND ($6::int IS NULL OR e.id = $6)
     ORDER BY greatest(e.answered_at, (SELECT max(k.created_at) FROM eta_comments k WHERE k.eta_id = e.id), e.requested_at) DESC`,
    [NOT_OPEN, regions ?? null, by, me, everyone, id],
  );
  return rows.map(({ mine, ...r }) => ({ ...r, turn: turnOf({ ...r, mine }, everyone) }));
}

/**
 * Ro'yxatlar: pending — javob kutayotganlar (muhimi va eskisi birinchi); answered — javob berilganlar (yangisi tepada);
 * fresh — xodim o'qimaganlari; closed — yopilgan arizalarniki (boshqa ro'yxatlarga kirmaydi).
 */
export async function etaLists(pool, scope) {
  const rows = await selectEtas(pool, scope);
  const open = rows.filter((r) => r.open);
  const urgency = (r) => CATEGORIES.indexOf(r.category);
  return {
    pending: open.filter((r) => r.status === 'pending').sort((a, b) => urgency(a) - urgency(b) || a.requestedAt - b.requestedAt).slice(0, 2000),
    answered: open.filter((r) => r.status === 'answered').slice(0, 2000),
    fresh: open.filter((r) => r.unread).slice(0, 100),
    closed: rows.filter((r) => !r.open).slice(0, 100),
  };
}

/** Bitta ro'yxat (status=pending|answered|new|closed). */
export async function listEtas(pool, { status, ...scope }) {
  const lists = await etaLists(pool, scope);
  return { rows: lists[status === 'new' ? 'fresh' : status] ?? lists.pending };
}

/** Bitta so‘rov: bildirishnomadan yoki ro‘yxatdan ochilgan karta. */
export async function getEta(pool, etaId, scope) {
  const rows = await selectEtas(pool, { ...scope, id: etaId });
  if (!rows[0]) throw new UserError('So‘rov topilmadi', 'Запрос не найден');
  return rows[0];
}

/** Bo‘lim belgisi: javob kutayotganlar, o‘qilmaganlar va shu tomondan javob kutilayotganlar soni. */
export async function pendingCount(pool, scope) {
  const { pending, answered, fresh } = await etaLists(pool, scope);
  const reply = [...pending, ...answered].filter((r) => r.turn === 'reply').length;
  return { count: pending.length, urgent: pending.filter((r) => r.category === 'urgent').length, fresh: fresh.length, reply };
}

/** Eslatma ikki marta ketma-ket bir zumda yuborilmasin: shu soatdan keyin yana mumkin. */
export const REMIND_HOURS = 3;

/** Operator javob kutayotgan so'rov bo'yicha menejerga eslatadi; shu hududdagi menejerlarga SSE boradi. */
export function remindEta(pool, user, etaId) {
  return tx(pool, async (c) => {
    const e = (await c.query('SELECT request_id::text AS request, status, who(requested_by) AS "requestedBy" FROM eta_requests WHERE id = $1 FOR UPDATE', [etaId])).rows[0];
    // operator faqat o‘z so‘rovini eslatadi (boshqalarniki unga ko‘rinmaydi)
    if (!e || (user.role === 'operator' && e.requestedBy !== user.id)) throw new UserError('So‘rov topilmadi', 'Запрос не найден');
    if (e.status !== 'pending') throw new UserError('Bu so‘rovga javob berilgan', 'На этот запрос уже ответили');
    const w = await where(c, e.request);
    if (!w.open) throw new UserError('Ariza yopilgan', 'Заявка закрыта');
    const { rows } = await c.query(`UPDATE eta_requests SET reminded_at = now() WHERE id = $1 AND (reminded_at IS NULL OR reminded_at < now() - make_interval(hours => $2)) RETURNING 1`, [etaId, REMIND_HOURS]);
    if (!rows[0]) throw new UserError(`Eslatma yaqinda yuborilgan: ${REMIND_HOURS} soatdan keyin yana mumkin`, `Напоминание уже отправлено: повторить можно через ${REMIND_HOURS} часа`);
    await audit(c, user.login, 'Muddat so‘rovi', `Ariza ${e.request}: menejerga eslatildi`);
    return { request: e.request, regionId: w.regionId, filial: w.filial };
  });
}

/** Menejerlarning javob tezligi: oxirgi 90 kunda javob bergan so'rovlar bo'yicha o'rtacha soat. */
export async function etaSpeed(pool) {
  const { rows } = await pool.query(
    `SELECT m.name AS manager, count(*)::int AS answered,
       round((avg(extract(epoch FROM e.answered_at - e.requested_at)) / 3600)::numeric, 1)::float AS hours
     FROM eta_requests e JOIN public.users m ON m.id = e.user_id
     WHERE e.status = 'answered' AND e.answered_at > now() - interval '90 days' GROUP BY m.name`,
  );
  return { rows };
}
