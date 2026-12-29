// Arizaga kerak zapchastlar. Kiritish faqat o'sha ariza hududining menejeriga: hudud — filial → hudud → regions.user_id zanjiri bo'yicha.
import { FINISHED, audit } from './data.js';
import { tx } from './db.js';
import { UserError } from './errors.js';
import { phones } from './phone.js';
import { MAX_PHOTOS } from './photos.js';

export const PART_STATUS = { asked: 'So‘ralgan', notfound: 'Topilmadi', ordered: 'Buyurtma berilgan', arrived: 'Keldi', given: 'Ustaga berilgan', cancelled: 'Bekor' };
/** Menejer tanlaydigan holatlar, ikkalasida ham sabab majburiy. Qolganlari faqat eski yozuvlarda qolgan. */
export const CHOICES = ['notfound', 'cancelled'];

/** AKT holati: admin va AKT kuzatuvchi qo‘yadi; bo‘sh — hali belgilanmagan. */
export const AKT_STATUS = { accepted: 'Qabul qilindi', ready: 'Tayyor', cancelled: 'Bekor qilindi' };

/** Menejer o'z hududlarini ko'radi; hudud biriktirilmagan bo'lsa — hech narsa. user.id — portal xodimi, user.login — uning yozuvlardagi belgisi «#id». */
export async function ownRegions(pool, user) {
  return (await pool.query('SELECT id FROM regions WHERE user_id = $1 AND active ORDER BY id', [user.id])).rows.map((r) => r.id);
}

/** Brend menejer ko'ra oladigan brendlar; boshqa rollar uchun null — cheklov yo'q. Biriktirilmagan bo'lsa bo'sh ro'yxat: hech narsa. */
export async function brandsOf(pool, user) {
  if (user?.role !== 'brand') return null;
  return (await pool.query('SELECT brand_id FROM user_brands WHERE user_id = $1 ORDER BY brand_id', [user.id])).rows.map((r) => r.brand_id);
}

/** Arizaga zapchast kiritsa bo'ladimi (ochiq yoki «Списание») va qaysi hududda: oxirgi holat bo'yicha. */
async function where(c, id) {
  const { rows } = await c.query(
    `SELECT n.status, r.id AS region_id FROM history n JOIN filials f ON f.name = n.filial LEFT JOIN regions r ON r.id = f.region_id AND r.active
     WHERE n.request_id = $1 ORDER BY n.day DESC LIMIT 1`,
    [id],
  );
  if (!rows[0]) throw new UserError('Ariza topilmadi', 'Заявка не найдена');
  return { open: !FINISHED.includes(rows[0].status), regionId: rows[0].region_id };
}

/** Menejer tahrirlay oladigan holatlar; eski buyurtmadagi, kelgan va berilgan yozuvlarga tegilmaydi. */
const EDITABLE = ['asked', 'notfound', 'cancelled'];
/** Admin qabul qilgan yoki tayyor degan qatorga menejer tegmaydi; bekor qilinganini tuzatib qayta yuboradi. */
const editable = (row) => EDITABLE.includes(row.status) && ['', 'cancelled'].includes(row.akt_status);
const locked = (row) => !['', 'cancelled'].includes(row.akt_status);
/** Bekor qilingan qator o‘zgartirildi: belgi olinadi, admin uni qaytadan ko‘radi. */
const resubmit = async (c, id) => (await c.query('UPDATE request_parts SET akt_status = \'\', akt_new = false WHERE id = $1 AND akt_status = \'cancelled\'', [id])).rowCount > 0;

/** Faqat o'zining hududidagi arizani ko'ra va o'zgartira oladi; admin va katta region menejer faqat ko'radi. */
async function allowed(c, user, id, write) {
  const w = await where(c, id);
  if ((user.role === 'admin' || user.role === 'senior') && !write) return w;
  if (user.role !== 'manager' || !w.regionId || !(await ownRegions(c, user)).includes(w.regionId)) throw new UserError('Bu ariza sizning hududingizga tegishli emas', 'Эта заявка не из вашего региона');
  return w;
}

export async function listParts(pool, user, id) {
  await allowed(pool, user, id, false);
  const { rows } = await pool.query(
    `SELECT p.id, p.kind, p.url, p.name, p.qty, p.note, p.status, p.reason, p.akt_status AS "aktStatus", p.akt_reason AS "aktReason", name_of(p.created_by) AS "createdBy", p.created_at AS "createdAt",
       coalesce((SELECT json_agg(json_build_object('id', f.id, 'file', f.file) ORDER BY f.id) FROM part_photos f WHERE f.part_id = p.id), '[]') AS photos
     FROM request_parts p WHERE p.request_id = $1 ORDER BY p.id`,
    [id],
  );
  return { rows };
}

const clean = (s) => s.trim().replace(/\s+/g, ' ');

/** Proshivka havolasi ustaga beriladi: faqat http(s); «t.me/…» kabi boshi yozilmagani ham qabul qilinadi. */
function link(text) {
  const raw = text.trim();
  if (!raw) return '';
  const u = URL.parse(/^[a-z][a-z0-9+.-]*:/i.test(raw) ? raw : `https://${raw}`);
  if (!u || !['http:', 'https:'].includes(u.protocol) || !u.hostname.includes('.') || /\s/.test(raw)) throw new UserError('Havola noto‘g‘ri', 'Неверная ссылка');
  // t.me/+998… — bu telefon raqami, fayl emas
  if (/(t\.me|wa\.me)\/(\+|%2B)?998\d{9}/i.test(u.href)) throw new UserError('Havolada telefon raqam bo‘lmasin', 'В ссылке не должно быть номера телефона');
  return u.href;
}

/**
 * Ariza zapchastlari ro'yxati to'liq yuboriladi. id li qator yangilanadi, idsiz qo'shiladi, ro'yxatda yo'q tahrirlanadigan qator o'chadi.
 * Zapchastda holat (CHOICES) va sababi majburiy; proshivkada holat yo'q, havola ixtiyoriy. Eski holatdagi qatorlarga menejer tegmaydi.
 */
export function saveParts(pool, store, user, id, items) {
  const list = items.map((i) => {
    const item = { ...i, kind: i.kind ?? 'part', name: clean(i.name), note: clean(i.note), url: '', reason: clean(i.reason ?? '') };
    return item.kind === 'firmware' ? { ...item, name: 'Proshivka', qty: 1, url: link(i.url ?? ''), status: 'asked', reason: '' } : item;
  });
  for (const i of list) {
    if (!i.name) throw new UserError('Zapchast nomini yozing', 'Укажите название запчасти');
    // mijoz telefoni izohga tushib qolmasin
    if (phones(`${i.name} ${i.note} ${i.reason}`).length) throw new UserError('Nom, izoh va sababga telefon raqam yozmang', 'Не пишите номер телефона в названии, комментарии и причине');
  }
  return tx(pool, async (c) => {
    const w = await allowed(c, user, id, true);
    if (!w.open) throw new UserError('Ariza yopilgan: zapchast o‘zgartirib bo‘lmaydi', 'Заявка закрыта: запчасти изменить нельзя');
    const old = (await c.query('SELECT id, status, kind, akt_status, name, qty, note, reason FROM request_parts WHERE request_id = $1 FOR UPDATE', [id])).rows;
    // aktga yuborilgan arizaga yangi zapchast (yoki proshivka) qo‘shilmaydi
    const kept = new Set(list.filter((i) => i.id).map((i) => i.id));
    const stays = list.some((i) => i.status === 'notfound' && old.some((r) => r.id === i.id && r.status === 'notfound'));
    if (stays && list.some((i) => !i.id)) throw new UserError('Ariza AKTda: yangi zapchast qo‘shib bo‘lmaydi', 'Заявка в АКТе: новую запчасть добавить нельзя');
    // holat eski (tegilmaydigan) qatorlardan boshqa hammasida tanlangan bo‘lishi shart
    for (const i of list.filter((i) => i.kind === 'part')) {
      const o = old.find((r) => r.id === i.id);
      if (o && !editable(o)) continue;
      if (!CHOICES.includes(i.status)) throw new UserError('Holatni tanlang: Topilmadi yoki Bekor', 'Выберите статус: «Не найдена» или «Отмена»');
      if (!i.reason) throw new UserError('Sababini yozing', 'Укажите причину');
    }
    let resent = null;
    for (const i of list.filter((i) => i.id)) {
      const o = old.find((r) => r.id === i.id);
      if (!o) throw new UserError('Zapchast topilmadi, sahifani yangilang', 'Запчасть не найдена, обновите страницу');
      if (!editable(o)) continue;
      // tur o‘zgarmaydi: aks holda zapchast rasmlari proshivkada qolib ketadi
      if (o.kind !== i.kind) throw new UserError('Turni o‘zgartirib bo‘lmaydi: qatorni o‘chirib, yangisini qo‘shing', 'Тип изменить нельзя: удалите строку и добавьте новую');
      await c.query('UPDATE request_parts SET name=$1, qty=$2, note=$3, url=$4, status_at = CASE WHEN status = $5 THEN status_at ELSE now() END, status=$5, reason=$6, updated_at=now() WHERE id=$7', [i.name, i.qty, i.note, i.url, i.status, i.reason, i.id]);
      if (o.akt_status === 'cancelled' && ['name', 'qty', 'note', 'status', 'reason'].some((k) => o[k] !== i[k])) {
        await resubmit(c, i.id);
        resent = { request: id, name: i.name, regionId: w.regionId };
      }
    }
    const gone = old.filter((o) => editable(o) && !kept.has(o.id)).map((o) => o.id);
    // o'chgan qatorlarning rasm fayllari ham o'chadi (baza qatorlari CASCADE bilan ketadi)
    const files = (await c.query('SELECT file FROM part_photos WHERE part_id = ANY($1::int[])', [gone])).rows.map((r) => r.file);
    await c.query('DELETE FROM request_parts WHERE id = ANY($1::int[])', [gone]);
    // javobda har bir yuborilgan qatorning raqami shu tartibda: brauzer yangi qatorlarga rasm yuklaydi
    const ids = [];
    for (const i of list) {
      ids.push(i.id ?? (await c.query('INSERT INTO request_parts (request_id, name, qty, note, user_id, created_by, kind, url, status, reason) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING id', [id, i.name, i.qty, i.note, user.id, user.login, i.kind, i.url, i.status, i.reason])).rows[0].id);
    }
    await audit(c, user.login, 'Zapchast', `Ariza ${id}: ${list.map((i) => `${i.name} × ${i.qty}${i.kind === 'part' && i.reason ? ` → ${PART_STATUS[i.status]} (${i.reason})` : ''}`).join(', ') || 'ro‘yxat bo‘sh'}`);
    return { ids, files, resent };
  }).then(async ({ ids, files, resent }) => {
    await store.remove(files);
    return { ids, resent };
  });
}

/** Avval kiritilgan nomlar: yozishda taklif qilinadi, shunda bir xil zapchast turlicha yozilmaydi. */
export async function partNames(pool) {
  return (await pool.query('SELECT min(name) AS name FROM request_parts WHERE kind = \'part\' GROUP BY lower(name) ORDER BY count(*) DESC, 1 LIMIT 300')).rows.map((r) => r.name);
}

/** Hali kerak zapchastlar: faqat hozir ochiq yoki «Списание» arizalardagi, berilmagan va bekor qilinmaganlari. Brend bo'yicha filtrni brauzer qiladi. */
export async function partsSummary(pool) {
  const { rows } = await pool.query(
    `WITH d AS (SELECT max(day) AS day FROM imports),
          cur AS (SELECT DISTINCT ON (request_id) h.* FROM history h, d WHERE h.day <= d.day ORDER BY request_id, h.day DESC)
     SELECT coalesce(r.id, 0) AS region_id, n.brand_id, min(p.name) AS name, p.status, sum(p.qty)::int AS qty, array_agg(DISTINCT p.request_id::text) AS requests
     FROM request_parts p JOIN cur n ON n.request_id = p.request_id JOIN filials f ON f.name = n.filial JOIN brands b ON b.id = n.brand_id
       LEFT JOIN regions r ON r.id = f.region_id AND r.active
     WHERE b.active AND p.kind = 'part' AND n.status <> ALL($1) AND p.status IN ('asked','notfound','ordered','arrived')
     GROUP BY 1, 2, lower(p.name), p.status ORDER BY qty DESC, name`,
    [FINISHED],
  );
  return { rows };
}

const DAY = /^\d{4}-\d{2}-\d{2}$/;
/**
 * Menejerlar kiritgan barcha zapchastlar (yopilgan arizalarniki ham), kiritilgan sana bo'yicha.
 * Admin «Hisobot»i va «AKT»i, menejerning «AKT»i shundan; regions berilsa (menejer), faqat shu hududlar.
 * Yopilgan arizaning «Topilmadi» zapchasti hech qayerda ko'rinmaydi (bazada qoladi: ariza qayta ochilsa, qaytadi).
 */
export async function report(pool, { from, to, region, brand, status, kind, product, regions, noAkt, mark, brands, q }) {
  if (![from, to].every((d) => !d || DAY.test(d))) throw new UserError('Sana noto‘g‘ri', 'Неверная дата');
  if (status && !PART_STATUS[status]) throw new UserError('Holat noto‘g‘ri', 'Неверный статус');
  if (kind && !['part', 'firmware'].includes(kind)) throw new UserError('Tur noto‘g‘ri', 'Неверный тип');
  if (mark && mark !== 'none' && !AKT_STATUS[mark]) throw new UserError('Holat noto‘g‘ri', 'Неверный статус');
  const { rows } = await pool.query(
    `WITH cur AS (SELECT DISTINCT ON (request_id) request_id, filial, brand_id, product, model, status AS request_status FROM history
                  WHERE request_id IN (SELECT request_id FROM request_parts) ORDER BY request_id, day DESC)
     SELECT p.id, (p.created_at AT TIME ZONE 'Asia/Tashkent')::date::text AS day, p.request_id::text AS request, coalesce(r.id, 0) AS region_id, coalesce(r.name, 'Hududsiz') AS region,
       coalesce(m.name, name_of(p.created_by)) AS manager, n.brand_id, b.name AS brand, n.product, n.model, n.filial, n.request_status, n.request_status = ANY($8) AS closed, p.kind, p.url, p.name, p.qty, p.note, p.status, p.reason, p.akt_status AS "aktStatus", p.akt_reason AS "aktReason", name_of(p.akt_by) AS "aktBy", (p.akt_at AT TIME ZONE 'Asia/Tashkent')::date::text AS "aktDay", p.akt_new AS "aktNew", name_of(p.created_by) AS "createdBy",
       (p.status_at AT TIME ZONE 'Asia/Tashkent')::date::text AS "statusDay", (now() AT TIME ZONE 'Asia/Tashkent')::date - (p.status_at AT TIME ZONE 'Asia/Tashkent')::date AS "statusDays",
       coalesce((SELECT json_agg(f.file ORDER BY f.id) FROM part_photos f WHERE f.part_id = p.id), '[]') AS photos
     FROM request_parts p JOIN cur n ON n.request_id = p.request_id JOIN brands b ON b.id = n.brand_id
       LEFT JOIN filials f ON f.name = n.filial LEFT JOIN regions r ON r.id = f.region_id LEFT JOIN public.users m ON m.id = p.user_id
     WHERE ($1::date IS NULL OR (p.created_at AT TIME ZONE 'Asia/Tashkent')::date >= $1) AND ($2::date IS NULL OR (p.created_at AT TIME ZONE 'Asia/Tashkent')::date <= $2)
       AND ($3::int IS NULL OR coalesce(r.id, 0) = $3) AND ($4::int IS NULL OR n.brand_id = $4) AND ($5::text IS NULL OR (p.kind = 'part' AND p.status = $5)) AND ($6::text IS NULL OR p.kind = $6)
       AND ($7::int[] IS NULL OR r.id = ANY($7))
       AND ($9::text IS NULL OR n.product = $9)
       AND ($12::int[] IS NULL OR n.brand_id = ANY($12))
       AND ($13::text IS NULL OR position($13 IN p.request_id::text) > 0)
       AND NOT (p.status = 'notfound' AND n.request_status = ANY($8))
       AND NOT ($10 AND p.status = 'notfound')
       AND ($11::text IS NULL OR p.akt_status = CASE $11 WHEN 'none' THEN '' ELSE $11 END)
     ORDER BY p.created_at DESC, p.id DESC LIMIT 5000`,
    [from || null, to || null, region ?? null, brand ?? null, status || null, kind || null, regions ?? null, FINISHED, product || null, Boolean(noAkt), mark || null, brands ?? null, q || null],
  );
  return { rows };
}

/**
 * Zapchast holatini faqat o'z hududining region menejeri o'zgartiradi (ariza yopilgan bo'lsa ham).
 * Holat faqat «Topilmadi» yoki «Bekor», sababsiz qabul qilinmaydi.
 */
export function setPartStatus(pool, user, id, status, reason = '') {
  if (!CHOICES.includes(status)) throw new UserError('Holat noto‘g‘ri', 'Неверный статус');
  const why = clean(reason);
  if (!why) throw new UserError('Sababini yozing', 'Укажите причину');
  if (phones(why).length) throw new UserError('Sababga telefon raqam yozmang', 'Не пишите номер телефона в причине');
  return tx(pool, async (c) => {
    const { rows } = await c.query('SELECT request_id::text AS request, name, qty, status, reason, akt_status FROM request_parts WHERE id=$1 AND kind=\'part\' FOR UPDATE', [id]);
    if (!rows[0]) throw new UserError('Topilmadi', 'Не найдено');
    const w = await allowed(c, user, rows[0].request, true);
    if (locked(rows[0])) throw new UserError(`Admin «${AKT_STATUS[rows[0].akt_status]}» deb belgilagan: o‘zgartirib bo‘lmaydi`, `Администратор уже отметил запчасть: изменить нельзя`);
    await c.query('UPDATE request_parts SET status_at = CASE WHEN status = $1 THEN status_at ELSE now() END, status=$1, reason=$2, updated_at=now() WHERE id=$3', [status, why, id]);
    const resent = (rows[0].status !== status || rows[0].reason !== why) && (await resubmit(c, id)) ? { request: rows[0].request, name: rows[0].name, regionId: w.regionId } : null;
    await audit(c, user.login, 'Zapchast', `Ariza ${rows[0].request}: ${rows[0].name} × ${rows[0].qty} → ${PART_STATUS[status]} (${why})`);
    return { resent };
  });
}

/**
 * AKT holatini qo‘yish (faqat admin, bir nechta qatorga birdan): ochiq arizaning «Topilmadi» qatorlariga.
 * «Bekor qilindi»da sabab majburiy; bo‘sh holat — belgini olib tashlash. Qaytadi: haqiqatan o‘zgargan qatorlar, hududi bilan.
 */
export function setAktStatus(pool, user, ids, status, reason = '') {
  if (status && !AKT_STATUS[status]) throw new UserError('Holat noto‘g‘ri', 'Неверный статус');
  const why = status === 'cancelled' ? clean(reason) : '';
  if (status === 'cancelled' && !why) throw new UserError('Bekor qilish sababini yozing', 'Укажите причину отмены');
  if (phones(why).length) throw new UserError('Sababga telefon raqam yozmang', 'Не пишите номер телефона в причине');
  return tx(pool, async (c) => {
    const { rows } = await c.query('SELECT id, request_id::text AS request, name, qty, status, akt_status, akt_reason FROM request_parts WHERE id = ANY($1::int[]) AND kind = \'part\' ORDER BY id FOR UPDATE', [ids]);
    if (rows.length !== new Set(ids).size) throw new UserError('Zapchast topilmadi, sahifani yangilang', 'Запчасть не найдена, обновите страницу');
    const changed = [];
    for (const row of rows) {
      const w = await where(c, row.request);
      if (row.status !== 'notfound' || !w.open) throw new UserError(`Ariza ${row.request}: AKTda emas, sahifani yangilang`, `Заявка ${row.request} не в АКТе, обновите страницу`);
      if (row.akt_status === status && row.akt_reason === why) continue;
      await c.query('UPDATE request_parts SET akt_status = $1, akt_reason = $2, akt_by = $3, akt_at = now(), akt_new = $5, updated_at = now() WHERE id = $4', [status, why, user.login, row.id, status === 'cancelled']);
      await audit(c, user.login, 'Zapchast', `Ariza ${row.request}: AKT ${row.name} × ${row.qty} → ${AKT_STATUS[status] ?? 'belgi olib tashlandi'}${why ? ` (${why})` : ''}`);
      changed.push({ id: row.id, request: row.request, name: row.name, regionId: w.regionId, status, reason: why });
    }
    return changed;
  });
}

/** Menejer hali ko‘rmagan AKT o‘zgarishlari (hududidagi ochiq arizalar). */
export async function aktNews(pool, user) {
  const regions = await ownRegions(pool, user);
  const { rows } = await report(pool, { status: 'notfound', regions });
  return { count: rows.filter((r) => r.aktNew).length };
}

export async function aktSeen(pool, user) {
  const regions = await ownRegions(pool, user);
  const { rows } = await report(pool, { status: 'notfound', regions });
  await pool.query('UPDATE request_parts SET akt_new = false WHERE id = ANY($1::int[])', [rows.filter((r) => r.aktNew).map((r) => r.id)]);
  return {};
}

/** Qator menejerniki va tahrirlanadigan holatda bo'lsa, rasm qo'shish/o'chirish mumkin. */
async function ownPart(c, user, partId) {
  const { rows } = await c.query('SELECT request_id::text AS request, name, status, kind, akt_status FROM request_parts WHERE id = $1', [partId]);
  if (!rows[0]) throw new UserError('Zapchast topilmadi', 'Запчасть не найдена');
  const w = await allowed(c, user, rows[0].request, true);
  if (!w.open) throw new UserError('Ariza yopilgan: rasm o‘zgartirib bo‘lmaydi', 'Заявка закрыта: фото изменить нельзя');
  if (!editable(rows[0])) throw new UserError('Buyurtma berilgan yoki admin belgilagan zapchastning rasmini o‘zgartirib bo‘lmaydi', 'Запчасть заказана или отмечена администратором: фото изменить нельзя');
  return { ...rows[0], regionId: w.regionId };
}
const sentAgain = (part) => ({ request: part.request, name: part.name, regionId: part.regionId });

export function addPhoto(pool, store, user, partId, buf) {
  return tx(pool, async (c) => {
    // bir vaqtda yuborilgan rasmlar chegaradan oshib ketmasin
    await c.query('SELECT pg_advisory_xact_lock(4, $1)', [partId]);
    const part = await ownPart(c, user, partId);
    if (part.kind === 'firmware') throw new UserError('Proshivkaga rasm yuklanmaydi', 'К прошивке фото не загружаются');
    if ((await c.query('SELECT count(*)::int AS n FROM part_photos WHERE part_id = $1', [partId])).rows[0].n >= MAX_PHOTOS) throw new UserError(`Bitta zapchastga ${MAX_PHOTOS} tadan ortiq rasm qo‘shib bo‘lmaydi`, `Не больше ${MAX_PHOTOS} фото на одну запчасть`);
    const file = await store.save(buf);
    try {
      const { rows } = await c.query('INSERT INTO part_photos (part_id, file, created_by) VALUES ($1,$2,$3) RETURNING id', [partId, file, user.login]);
      const resent = (await resubmit(c, partId)) ? sentAgain(part) : null;
      await audit(c, user.login, 'Zapchast', `Ariza ${part.request}: rasm qo‘shildi`);
      return { id: rows[0].id, file, resent };
    } catch (e) {
      await store.remove([file]);
      throw e;
    }
  });
}

export async function removePhoto(pool, store, user, photoId) {
  const { file, resent } = await tx(pool, async (c) => {
    const { rows } = await c.query('SELECT part_id, file FROM part_photos WHERE id = $1 FOR UPDATE', [photoId]);
    if (!rows[0]) throw new UserError('Rasm topilmadi', 'Фото не найдено');
    const part = await ownPart(c, user, rows[0].part_id);
    await c.query('DELETE FROM part_photos WHERE id = $1', [photoId]);
    const resent = (await resubmit(c, rows[0].part_id)) ? sentAgain(part) : null;
    await audit(c, user.login, 'Zapchast', `Ariza ${part.request}: rasm o‘chirildi`);
    return { file: rows[0].file, resent };
  });
  await store.remove([file]);
  return { resent };
}
