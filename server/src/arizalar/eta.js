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

export const clean = (s) => s.trim().replace(/\s+/g, ' ');
export const checkText = (text, what) => {
  if (phones(text).length) throw new UserError(`${what}ga telefon raqam yozmang`, `Не пишите номер телефона в комментарии`);
};

/** Arizaning oxirgi holati va hududi. */
export async function where(c, id) {
  const { rows } = await c.query(
    `SELECT n.status, n.received, n.filial, r.id AS region_id FROM history n JOIN filials f ON f.name = n.filial LEFT JOIN regions r ON r.id = f.region_id AND r.active
     WHERE n.request_id = $1 ORDER BY n.day DESC LIMIT 1`,
    [id],
  );
  if (!rows[0]) throw new UserError('Ariza topilmadi', 'Заявка не найдена');
  return { open: !NOT_OPEN.includes(rows[0].status), status: rows[0].status, received: rows[0].received, filial: rows[0].filial, regionId: rows[0].region_id };
}

/**
 * So‘rov tomonida yozishmani yuritayotgan xodim: oxirgi izoh yozgan (menejer emas), izoh bo‘lmasa so‘ragan.
 * Menejerning javobi va izohi shunga va so‘ragan operatorga (mijozga aytishi kerak) boradi; qolganlar tarixni ko‘radi, xabar olmaydi.
 */
const OWNER = `coalesce((SELECT who(k.login) FROM eta_comments k WHERE k.eta_id = e.id AND role_of(k.login) <> 'manager' ORDER BY k.id DESC LIMIT 1), who(e.requested_by))`;
/** Xodim shu so‘rov bo‘yicha murojaat qilganmi: birinchi so‘ragan ham, «mijoz yana so‘radi» deb bosgan ham. */
const ASKED = (me) => `EXISTS (SELECT 1 FROM eta_asks a WHERE a.eta_id = e.id AND who(a.login) = ${me})`;
const ASKED_OPERATOR = (me) => `EXISTS (SELECT 1 FROM eta_asks a WHERE a.eta_id = e.id AND who(a.login) = ${me} AND role_of(a.login) = 'operator')`;
const TODAY = `(now() AT TIME ZONE 'Asia/Tashkent')::date`;
/** Ariza bo‘yicha necha marta va’da buzilgan: aytilgan kun o‘tgach yangi sana berilgan yoki hali ham berilmagan. */
export const BROKEN = (request, day = TODAY) => `(SELECT count(*) FROM (SELECT x.date, coalesce((lead(x.at) OVER (ORDER BY x.at, x.id) AT TIME ZONE 'Asia/Tashkent')::date, ${day}) AS until
     FROM eta_promises x WHERE x.request_id = ${request}) s WHERE s.date < s.until)::int`;
/** Shu so‘rovgacha aytilgan oxirgi sana. Javob kutilayotgan bo‘lsa, bu — kuchda turgan va’da (tezlashtirish so‘ralgan) yoki o‘tib ketgani. */
export const PRIOR = (e) => `(SELECT x.date FROM eta_promises x WHERE x.request_id = ${e}.request_id AND x.eta_id < ${e}.id ORDER BY x.eta_id DESC, x.at DESC, x.id DESC LIMIT 1)`;
const SEEN = (me) => `coalesce((SELECT max(v.seen_at) FROM eta_seen v WHERE v.eta_id = e.id AND who(v.login) = ${me}), '-infinity')`;
/** me — so‘rov parametri («$6»): berilsa, izohlarda «new» belgisi shu xodimga nisbatan hisoblanadi. */
const fields = (me) => `e.id, e.request_id::text AS request, name_of(e.requested_by) AS "requestedBy", who(e.requested_by) AS "requesterId", e.category,
  role_of(e.requested_by) AS "requesterRole", e.requested_at AS "requestedAt", e.note, e.status, e.reminded_at AS "remindedAt",
  e.office_skip_at AS "officeSkip", e.manager_skip_at AS "managerSkip", name_of(e.answered_by) AS "answeredBy", coalesce(m.name, name_of(e.answered_by), '') AS manager, coalesce(e.user_id, who(e.answered_by)) AS "managerId", e.answered_at AS "answeredAt", e.promised_date AS "promisedDate", e.reply_note AS "replyNote",
  (SELECT coalesce(json_agg(json_build_object('author', coalesce(name_of(k.login), k.author), 'userId', who(k.login), 'at', k.created_at, 'text', k.body, 'role', role_of(k.login)${me ? `, 'new', who(k.login) IS DISTINCT FROM ${me} AND k.created_at > ${SEEN(me)}` : ''}) ORDER BY k.id), '[]') FROM eta_comments k WHERE k.eta_id = e.id) AS comments,
  (SELECT count(*) FROM (SELECT x.date > lag(x.date) OVER (ORDER BY x.at, x.id) AS later FROM eta_promises x
     WHERE x.request_id = e.request_id AND x.eta_id <= e.id) s WHERE s.later)::int AS moved,
  CASE WHEN e.status = 'pending' THEN ${PRIOR('e')} END AS "priorDate",
  ${BROKEN('e.request_id')} AS broken, (SELECT count(*) FROM eta_asks a WHERE a.request_id = e.request_id AND a.eta_id <= e.id)::int AS asks,
  (SELECT coalesce(array_agg(DISTINCT who(a.login)), '{}') FROM eta_asks a WHERE a.eta_id = e.id) AS askers,
  (SELECT json_build_object('by', name_of(a.login), 'userId', who(a.login), 'at', a.at, 'category', a.category, 'note', a.note) FROM eta_asks a WHERE a.eta_id = e.id ORDER BY a.id DESC LIMIT 1) AS "lastAsk"`;

/** Va’da buzilgan: aytilgan kun o‘tdi, ariza ochiq, yangi so‘rov ham yo‘q. Menejer yangi sanani shu so‘rovning o‘zida beradi. */
export const isBroken = (r) => r.open !== false && !r.superseded && r.status === 'answered' && !!r.promisedDate && r.promisedDate < today();

/**
 * Navbat kimda: reply — qarayotgan tomon javob yozishi kerak, wait — menejerdan kutilmoqda, done — ochiq savol yo‘q.
 * Menejer bitta tomon, qolganlar (operator, rahbarlar) ikkinchisi;
 * ikkinchi tomonda javob faqat yozishmani yuritayotgan xodimdan (r.mine) kutiladi. Muddat javobining o‘ziga javob talab qilinmaydi.
 */
export function turnOf(r, manager) {
  if (r.open === false || r.superseded) return 'done';
  const pending = r.status === 'pending' || isBroken(r);
  if (manager && pending) return 'reply';
  const last = r.comments.at(-1);
  // muddat oxirgi izohdan keyin berilgan bo‘lsa, savol yopilgan
  if (!last || (r.status === 'answered' && new Date(r.answeredAt) > new Date(last.at))) return pending ? 'wait' : 'done';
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
  if (manager && (row.status === 'pending' || isBroken(row))) throw new UserError('Muddat so‘rovi javobsiz qolmaydi: sana tanlang', 'Запрос срока нельзя оставить без ответа: выберите дату');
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

/**
 * Operator (yoki rahbar) so'raydi: ariza ochiq va muddati o'tgan bo'lishi shart.
 * Javob kutilayotgan yoki va’dasi buzilgan so'rov bo'lsa, ikkinchisi ochilmaydi: murojaat sanaladi, sabab yangilanadi,
 * menejerga esa REMIND_HOURS soatda bir martadan ko'p eslatilmaydi (notified).
 * Va’da kuni hali kelmagan bo'lsa — tezlashtirish so'rovi: yangi so'rov ochiladi, aytilgan sana yangi javobgacha kuchda qoladi (prior).
 * Menejer javobidan keyin REMIND_HOURS soat o'tishi kerak; «urgent» kutmaydi, lekin arizaga kuniga bir marta.
 */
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
    const last = (await c.query('SELECT id, status, promised_date AS date, answered_at AS at FROM eta_requests WHERE request_id = $1 ORDER BY id DESC LIMIT 1 FOR UPDATE', [id])).rows[0];
    if (last && (last.status === 'pending' || (last.date && last.date < today()))) return { ...await askAgain(c, user, id, last.id, category, text), regionId: w.regionId, filial: w.filial };
    const free = last?.date && last.at ? new Date(last.at).getTime() + REMIND_HOURS * 3600_000 : 0;
    if (free > Date.now()) {
      const clock = new Date(free + 5 * 3600_000).toISOString().slice(11, 16);
      if (category !== 'urgent') throw new UserError(`Menejer yaqinda javob berdi: soat ${clock} dan keyin yoki «Juda zarur» sababi bilan so‘rang`, `Менеджер недавно ответил: спросите после ${clock} или с причиной «Срочно»`);
      const used = await c.query(`SELECT 1 FROM eta_asks a WHERE a.request_id = $1 AND a.category = 'urgent' AND (a.at AT TIME ZONE 'Asia/Tashkent')::date = ${TODAY}
        AND EXISTS (SELECT 1 FROM eta_promises p WHERE p.request_id = a.request_id AND p.eta_id < a.eta_id) LIMIT 1`, [id]);
      if (used.rowCount) throw new UserError(`Bugun bu ariza zarur deb so‘ralgan: soat ${clock} dan keyin yana so‘rash mumkin`, `Сегодня эту заявку уже просили срочно: снова можно после ${clock}`);
    }
    const made = (await c.query('INSERT INTO eta_requests (request_id, requested_by, note, category) VALUES ($1,$2,$3,$4) RETURNING id', [id, user.login, text, category])).rows[0];
    await audit(c, user.login, 'Muddat so‘rovi', `Ariza ${id}: ${last?.date ? `tezlashtirish so‘raldi, va’da ${last.date}` : 'muddat so‘raldi'} [${category}]${text ? ` (${text})` : ''}`);
    return { id: made.id, prior: last?.date ?? null, regionId: w.regionId, filial: w.filial };
  });
}

async function askAgain(c, user, id, etaId, category, text) {
  // bir daqiqa ichida qayta bosilsa, bu yangi murojaat emas: sababi tuzatiladi
  const fixed = await c.query(`UPDATE eta_asks SET category = $3, note = CASE WHEN $4 = '' THEN note ELSE $4 END
    WHERE id = (SELECT max(id) FROM eta_asks WHERE eta_id = $1) AND login = $2 AND at > now() - interval '1 minute'`, [etaId, user.login, category, text]);
  if (!fixed.rowCount) await c.query('INSERT INTO eta_asks (eta_id, request_id, login, category, note) VALUES ($1,$2,$3,$4,$5)', [etaId, id, user.login, category, text]);
  const { rows } = await c.query(
    `UPDATE eta_requests e SET category = $2, note = CASE WHEN $3 = '' THEN note ELSE $3 END,
       reminded_at = CASE WHEN coalesce(reminded_at, requested_at) < now() - make_interval(hours => $4) THEN now() ELSE reminded_at END
     WHERE id = $1 RETURNING coalesce(reminded_at = now(), false) AS notified, (SELECT count(*) FROM eta_asks a WHERE a.request_id = e.request_id)::int AS asks`,
    [etaId, category, text, REMIND_HOURS],
  );
  await markSeen(c, user, etaId);
  await audit(c, user.login, 'Muddat so‘rovi', `Ariza ${id}: mijoz yana so‘radi, ${rows[0].asks}-marta [${category}]${text ? ` (${text})` : ''}`);
  return { id: etaId, again: true, ...rows[0] };
}

/** Javob faqat shu hududning region menejeridan; sana bugundan oldin bo'lmaydi. Va’da buzilgan bo'lsa, yangi sana shu yerda beriladi va sababi majburiy.
 * Tezlashtirish so'rovida: o'sha sana («kuchda») yoki ertarog'i — sababsiz, kechrog'i — sababi bilan. */
export function answerEta(pool, user, etaId, date, note = '') {
  const text = clean(note);
  checkText(text, 'Izoh');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || Number.isNaN(number(date))) throw new UserError('Sana noto‘g‘ri', 'Неверная дата');
  const now = today();
  if (date < now) throw new UserError('O‘tgan sanani tanlab bo‘lmaydi', 'Прошедшую дату выбрать нельзя');
  if (date > addDays(now, MAX_AHEAD)) throw new UserError(`Muddat ko‘pi bilan ${MAX_AHEAD} kun`, `Срок — не больше ${MAX_AHEAD} дней`);
  return tx(pool, async (c) => {
    const e = (await c.query('SELECT request_id::text AS request, status, promised_date AS "promisedDate", who(requested_by) AS "requestedBy", EXISTS (SELECT 1 FROM eta_requests x WHERE x.request_id = e.request_id AND x.id > e.id) AS superseded, ' + PRIOR('e') + ' AS prior FROM eta_requests e WHERE id = $1 FOR UPDATE', [etaId])).rows[0];
    if (!e) throw new UserError('So‘rov topilmadi', 'Запрос не найден');
    const w = await where(c, e.request);
    if (!w.regionId || !(await ownRegions(c, user)).includes(w.regionId)) throw new UserError('Bu ariza sizning hududingizga tegishli emas', 'Эта заявка не из вашего региона');
    if (e.status !== 'pending' && !isBroken(e)) throw new UserError('Bu so‘rovga javob berilgan', 'На этот запрос уже ответили');
    if (!w.open) throw new UserError('Ariza yopilgan', 'Заявка закрыта');
    const standing = e.status === 'pending' && e.prior >= now ? e.prior : null;
    if (standing && date > standing && !text) throw new UserError('Va’da qilingan sanadan kechroq: sababini yozing', 'Позже обещанного срока: укажите причину');
    if (!standing && !text && date > addDays(now, REASON_AFTER)) throw new UserError(`${REASON_AFTER} kundan uzoq muddat uchun sababini yozing`, `Для срока дольше ${REASON_AFTER} дней укажите причину`);
    if (!standing && !text && (await c.query(`SELECT ${BROKEN('$1::bigint')} AS n`, [e.request])).rows[0].n) throw new UserError('Va’da buzilgan: yangi sananing sababini yozing', 'Обещание нарушено: укажите причину нового срока');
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
    if (!e || (user.role === 'operator' && !(await asked(c, etaId, user)))) throw new UserError('So‘rov topilmadi', 'Запрос не найден');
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

const asked = async (c, etaId, user) => (await c.query(`SELECT 1 FROM eta_requests e WHERE e.id = $1 AND ${ASKED('$2')}`, [etaId, user.id])).rowCount > 0;

/** Menejer xabarini oladiganlar (push va SSE uchun): yozishmani yuritayotgan xodim va so‘ragan operatorlar. */
export async function hearers(c, etaId) {
  const { rows } = await c.query(`SELECT u.id FROM eta_requests e JOIN public.users u ON u.active AND (u.id = ${OWNER} OR ${ASKED_OPERATOR('u.id')}) WHERE e.id = $1`, [etaId]);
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
  OR (${ASKED_OPERATOR(me)}
    AND ${NEWS(me, "role_of(k.login) = 'manager'")}))`;

/**
 * So'rovlar, bitta so'rov bilan. Menejer faqat o'z hududlarini ko'radi (regions berilganda), operator faqat o'zi so'raganlarini (by).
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
     WHERE ($2::int[] IS NULL OR r.id = ANY($2)) AND ($3::int IS NULL OR ${ASKED('$3')}) AND ($6::int IS NULL OR e.id = $6)
     ORDER BY greatest(e.answered_at, (SELECT max(k.created_at) FROM eta_comments k WHERE k.eta_id = e.id), e.requested_at) DESC`,
    [NOT_OPEN, regions ?? null, by, me, everyone, id],
  );
  return rows.map(({ mine, ...r }) => ({ ...r, turn: turnOf({ ...r, mine }, everyone) }));
}

/**
 * Ro'yxatlar: pending — javob kutayotganlar (zaruri, keyin mijoz ko'p so'ragani, muhimi va eskisi birinchi); answered — javob berilganlar (yangisi tepada);
 * fresh — xodim o'qimaganlari; closed — yopilgan arizalarniki (boshqa ro'yxatlarga kirmaydi).
 */
export async function etaLists(pool, scope) {
  const rows = await selectEtas(pool, scope);
  const open = rows.filter((r) => r.open);
  const urgency = (r) => CATEGORIES.indexOf(r.category);
  return {
    pending: open.filter((r) => r.status === 'pending').sort((a, b) => (b.category === 'urgent') - (a.category === 'urgent') || b.asks - a.asks || urgency(a) - urgency(b) || a.requestedAt - b.requestedAt).slice(0, 2000),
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
    // operator faqat o‘zi so‘raganini eslatadi (boshqalarniki unga ko‘rinmaydi)
    if (!e || (user.role === 'operator' && !(await asked(c, etaId, user)))) throw new UserError('So‘rov topilmadi', 'Запрос не найден');
    if (e.status !== 'pending') throw new UserError('Bu so‘rovga javob berilgan', 'На этот запрос уже ответили');
    const w = await where(c, e.request);
    if (!w.open) throw new UserError('Ariza yopilgan', 'Заявка закрыта');
    const { rows } = await c.query(`UPDATE eta_requests SET reminded_at = now() WHERE id = $1 AND (reminded_at IS NULL OR reminded_at < now() - make_interval(hours => $2)) RETURNING 1`, [etaId, REMIND_HOURS]);
    if (!rows[0]) throw new UserError(`Eslatma yaqinda yuborilgan: ${REMIND_HOURS} soatdan keyin yana mumkin`, `Напоминание уже отправлено: повторить можно через ${REMIND_HOURS} часа`);
    await audit(c, user.login, 'Muddat so‘rovi', `Ariza ${e.request}: menejerga eslatildi`);
    return { request: e.request, regionId: w.regionId, filial: w.filial };
  });
}

/** Batafsil oyna uchun tarix: aytilgan muddatlar, murojaatlar va arizaning hamma so'rovlaridagi izohlar. until — yopilgan kun yoki bugun. */
export async function requestHistory(pool, id, until) {
  const [more, promises, asks, comments] = await Promise.all([
    pool.query('SELECT model, description FROM history WHERE request_id = $1 ORDER BY day DESC LIMIT 1', [id]),
    pool.query(`SELECT x.id, x.date, x.note, name_of(x.login) AS by, who(x.login) AS "userId", x.at,
        x.date < coalesce((lead(x.at) OVER (ORDER BY x.at, x.id) AT TIME ZONE 'Asia/Tashkent')::date, $2::date) AS broken
      FROM eta_promises x WHERE x.request_id = $1 ORDER BY x.at, x.id`, [id, until]),
    pool.query('SELECT id, name_of(login) AS by, who(login) AS "userId", role_of(login) AS role, category, note, at FROM eta_asks WHERE request_id = $1 ORDER BY at, id', [id]),
    pool.query(`SELECT k.id, k.eta_id AS "etaId", coalesce(name_of(k.login), k.author) AS author, who(k.login) AS "userId", role_of(k.login) AS role, k.body AS text, k.created_at AS at
      FROM eta_comments k JOIN eta_requests e ON e.id = k.eta_id WHERE e.request_id = $1 ORDER BY k.id`, [id]),
  ]);
  return { ...more.rows[0], promises: promises.rows, asks: asks.rows, comments: comments.rows };
}

/** Chatda ulashilgan qisqa karta: hammaga ko'rinadigan ma'lumot — izohlarsiz, telefonsiz va xodimlar ismisiz. */
export async function shortCard(pool, id) {
  const r = (await pool.query(`SELECT h.request_id::text AS request, h.status, h.filial, h.product, b.name AS brand, h.received, h.closed
    FROM history h JOIN brands b ON b.id = h.brand_id WHERE h.request_id = $1 ORDER BY h.day DESC LIMIT 1`, [id])).rows[0];
  if (!r) return null;
  const open = !NOT_OPEN.includes(r.status), eta = open ? (await latest(pool, [id])).get(String(id)) : null;
  const state = !open ? 'closed' : !eta ? 'none' : eta.status === 'pending' ? 'wait' : isBroken(eta) ? 'broken' : 'promised';
  return { ...r, open, state, date: eta?.promisedDate ?? null, broken: eta?.broken ?? 0, days: state === 'broken' ? number(today()) - number(eta.promisedDate) : 0 };
}

/** Menejerlarning javob tezligi: oxirgi 90 kunda javob bergan so'rovlar bo'yicha birinchi javobgacha o'rtacha soat. */
export async function etaSpeed(pool) {
  const { rows } = await pool.query(
    `SELECT m.name AS manager, count(*)::int AS answered,
       round((avg(extract(epoch FROM p.at - e.requested_at)) / 3600)::numeric, 1)::float AS hours
     FROM eta_requests e JOIN (SELECT eta_id, min(at) AS at FROM eta_promises GROUP BY eta_id) p ON p.eta_id = e.id JOIN public.users m ON m.id = e.user_id
     WHERE e.status = 'answered' AND p.at > now() - interval '90 days' GROUP BY m.name`,
  );
  return { rows };
}

/** Reyting ko'rsatkichlari shuncha kun bo'yicha. */
export const PROMISE_DAYS = 30;
/**
 * Menejerlar va'dasining bajarilishi: due — muddati kelgan va'dalar, kept — shulardan ariza aytilgan kunda yoki undan oldin yopilgani, moved — kechroq sanaga surishlar.
 * Muddati kelmasdan boshqa sanaga almashtirilgan va'da due ga kirmaydi: u moved da ko'rinadi. Bugungi va'da ariza yopilmaguncha hisoblanmaydi.
 */
export async function promiseStats(pool, now = today()) {
  const { rows } = await pool.query(
    `WITH p AS (
       SELECT x.request_id, x.login, x.date, (x.at AT TIME ZONE 'Asia/Tashkent')::date AS given, lag(x.date) OVER w AS was, (lead(x.at) OVER w AT TIME ZONE 'Asia/Tashkent')::date AS until
       FROM eta_promises x WINDOW w AS (PARTITION BY x.request_id ORDER BY x.at, x.id)),
     s AS (
       SELECT p.*, (p.until IS NULL OR p.until > p.date) AS stood, n.closed
       FROM p CROSS JOIN LATERAL (SELECT CASE WHEN h.status = ANY($1) THEN coalesce(h.closed, h.day) END AS closed FROM history h WHERE h.request_id = p.request_id ORDER BY h.day DESC LIMIT 1) n),
     k AS (
       SELECT s.*, coalesce(s.closed <= s.date, false) AS kept, CASE WHEN s.closed <= s.date THEN s.closed ELSE s.date END AS settled FROM s)
     SELECT m.name AS manager, count(*) FILTER (WHERE stood AND (kept OR date < $2::date) AND settled > $2::date - $3::int)::int AS due,
       count(*) FILTER (WHERE stood AND kept AND settled > $2::date - $3::int)::int AS kept, count(*) FILTER (WHERE date > was AND given > $2::date - $3::int)::int AS moved
     FROM k JOIN public.users m ON m.id = who(k.login) GROUP BY m.id, m.name`,
    [NOT_OPEN, now, PROMISE_DAYS],
  );
  return rows.filter((r) => r.due || r.moved);
}
