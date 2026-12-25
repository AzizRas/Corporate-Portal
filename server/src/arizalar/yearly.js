// «Hisobot 2026»: taqdimot fayli. history, brands va filials jadvallariga hech narsa yozmaydi —
// brend va filial faqat o‘qish paytida nomi bo‘yicha moslanadi (arxivdagi brend ham).
import { audit } from './data.js';
import { tx } from './db.js';
import { UserError } from './errors.js';
import { cleanText, readSheet, toDate } from './sheet.js';

const COLUMNS = { id: 'ID', received: 'Дата приема', closed: 'Дата закрытия', kind: 'Тип', product: 'Товар', brand: 'Бренд', model: 'Модель', filial: 'Филиал', broken: 'Что сломано' };
const REQUIRED = ['id', 'received', 'brand', 'filial'];

/** Fayl → qatorlar. Status va dedlayn kerak emas; tavsif, ism va telefon o‘qilmaydi. */
function readYearly(buf) {
  const [head, ...rows] = readSheet(buf);
  const names = (head ?? []).map((h) => h.trim().toLowerCase().replace(/ё/g, 'е'));
  const col = Object.fromEntries(Object.entries(COLUMNS).map(([k, n]) => [k, names.indexOf(n.toLowerCase())]));
  const missing = REQUIRED.filter((k) => col[k] < 0).map((k) => COLUMNS[k]);
  if (missing.length) throw new UserError(`Faylda ustun yetishmayapti: ${missing.join(', ')}`, `В файле не хватает столбцов: ${missing.join(', ')}`);
  if (!rows.length) throw new UserError('Faylda ariza yo‘q', 'В файле нет заявок');
  const byId = new Map();
  for (const [n, row] of rows.entries()) {
    const get = (k) => String(row[col[k]] ?? '').replace(/\s+/g, ' ').trim().slice(0, 100);
    const bad = (k) => new UserError(`${n + 2}-qator: ${COLUMNS[k]} noto‘g‘ri`, `Строка ${n + 2}: неверное поле «${COLUMNS[k]}»`);
    const id = get('id').replace(/\.0+$/, '');
    if (!/^\d{1,15}$/.test(id)) throw bad('id');
    const received = toDate(get('received'));
    if (!received) throw bad('received');
    for (const k of ['brand', 'filial']) if (!get(k)) throw bad(k);
    const closed = toDate(get('closed'));
    byId.set(id, { id, received, closed: closed >= received ? closed : null, kind: get('kind'), product: get('product'), brand: get('brand'), model: get('model'), filial: get('filial'), broken: cleanText(get('broken')) });
  }
  return [...byId.values()];
}

/** Shu ID lar yangilanadi, qolganlari turadi: bir nechta faylni ketma-ket qo‘shsa bo‘ladi. */
export function importYearly(pool, user, buf) {
  const list = readYearly(buf);
  const col = (k) => list.map((r) => r[k]);
  const keys = Object.keys(COLUMNS);
  return tx(pool, async (c) => {
    await c.query(
      `INSERT INTO yearly (${keys}) SELECT * FROM unnest($1::bigint[], $2::date[], $3::date[], $4::text[], $5::text[], $6::text[], $7::text[], $8::text[], $9::text[])
       ON CONFLICT (id) DO UPDATE SET ${keys.slice(1).map((k) => `${k} = excluded.${k}`)}`,
      keys.map(col),
    );
    await audit(c, user, 'Hisobot 2026', `Fayl yuklandi: ${list.length} ta ariza`);
    return { loaded: list.length };
  });
}

export function clearYearly(pool, user) {
  return tx(pool, async (c) => {
    const { rowCount } = await c.query('DELETE FROM yearly');
    await audit(c, user, 'Hisobot 2026', `Tozalandi: ${rowCount} ta ariza`);
    return { removed: rowCount };
  });
}

/**
 * Jamlangan qatorlar, filtrlash brauzerda. Qator:
 * [hudud, brend, texnika turi, model, oy, P0, nima buzilgan, soni, yopilguncha kunlar (yopilmagan bo‘lsa null)]
 */
export async function yearlyData(pool) {
  const [rows, brands, period] = await Promise.all([
    pool.query({
      rowMode: 'array',
      text: `SELECT r.id, lower(y.brand), y.product, y.model, to_char(y.received, 'YYYY-MM'), upper(y.kind) = 'P0', y.broken,
               count(*)::int, y.closed - y.received
             FROM yearly y LEFT JOIN filials f ON lower(f.name) = lower(y.filial) LEFT JOIN regions r ON r.id = f.region_id AND r.active
             GROUP BY 1, 2, 3, 4, 5, 6, 7, 9`,
    }),
    pool.query(
      `SELECT y.key, b.id, coalesce(b.name, y.name) AS name, floor(extract(epoch FROM b.logo_at))::int AS logo
       FROM (SELECT lower(brand) AS key, max(brand) AS name, count(*) AS n FROM yearly GROUP BY 1) y
       LEFT JOIN brands b ON lower(b.name) = y.key ORDER BY y.n DESC, y.key`,
    ),
    pool.query('SELECT min(received) AS "from", max(received) AS "to" FROM yearly'),
  ]);
  // «Sozlamalar»da yo‘q brendga manfiy id: tugma ishlayveradi
  const list = brands.rows.map((b, i) => ({ ...b, id: b.id ?? -(i + 1) }));
  const ids = new Map(list.map((b) => [b.key, b.id]));
  for (const r of rows.rows) r[1] = ids.get(r[1]);
  return { ...period.rows[0], brands: list.map(({ key, ...b }) => b), rows: rows.rows };
}
