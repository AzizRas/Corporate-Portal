// «Rahbar» xaritasi: katta rahbar loginsiz, maxfiy havola orqali ko‘radi. Brendlar asosiy hisobdan (history) faqat o‘qiladi,
// amoCRM fayli yuklangan brend (7Tech) esa o‘z faylidan olinadi. Asosiy jadvallarga hech narsa yozilmaydi.
import { randomToken } from '../security.js';
import { audit, NOT_OPEN, today } from './data.js';
import { tx } from './db.js';
import { UserError } from './errors.js';
import { readSheet, toDate } from './sheet.js';

/** Rahbar uchun kechikish: qabul qilinganiga shuncha kun yoki ko‘proq bo‘lgan ochiq ariza (platformadagi 3 kunlik qoidadan alohida). */
export const LEADER_DAYS = 7;

// amoCRM fayli («Клиенты с нерешёнными заявками 7TECH…»): bitta brendniki, brend nomi jadval tepasidagi matnda
const AMO = { id: ['Сделка'], received: ['Поступила'], status: ['Этап'], region: ['Регион'] };
/** amoCRM hududlari → bazadagi nomi. Kalitlar kichik harfda, qisqartma va qavslarsiz (plainRegion). */
const REGIONS = {
  'ташкент': 'Toshkent shahri', 'ташкент город': 'Toshkent shahri', 'город ташкент': 'Toshkent shahri', 'ташкентская': 'Toshkent viloyati',
  'андижан': 'Andijon', 'андижанская': 'Andijon', 'бухара': 'Buxoro', 'бухарская': 'Buxoro', 'фергана': 'Farg‘ona', 'ферганская': 'Farg‘ona',
  'джизак': 'Jizzax', 'джизакская': 'Jizzax', 'наманган': 'Namangan', 'наманганская': 'Namangan', 'навои': 'Navoiy', 'навоийская': 'Navoiy',
  'кашкадарья': 'Qashqadaryo', 'кашкадарьинская': 'Qashqadaryo', 'каракалпакстан': 'Qoraqalpog‘iston', 'республика каракалпакстан': 'Qoraqalpog‘iston',
  'самарканд': 'Samarqand', 'самаркандская': 'Samarqand', 'сырдарья': 'Sirdaryo', 'сырдарьинская': 'Sirdaryo',
  'сурхандарья': 'Surxondaryo', 'сурхандарьинская': 'Surxondaryo', 'хорезм': 'Xorazm', 'хорезмская': 'Xorazm',
};
const plainRegion = (s) => s.toLowerCase().replace(/ё/g, 'е').replace(/[().]/g, ' ').replace(/(^|\s)(обл|область)(?=\s|$)/g, ' ').replace(/(^|\s)г(?=\s|$)/g, ' город ').replace(/\s+/g, ' ').trim();

const norm = (h) => String(h ?? '').trim().toLowerCase().replace(/ё/g, 'е');
const columns = (row, need) => Object.fromEntries(Object.entries(need).map(([k, list]) => [k, row.map(norm).findIndex((n) => list.some((x) => norm(x) === n))]));
/** Sarlavha birinchi qatorda bo‘lmasligi mumkin: tepadagi 10 qatordan qidiriladi. */
function findHead(rows) {
  for (const [at, row] of rows.slice(0, 10).entries()) {
    const col = columns(row, AMO);
    if (Object.values(col).every((i) => i >= 0)) return { at, col };
  }
  if (rows.slice(0, 10).some((row) => row.map(norm).includes('дедлайн'))) throw new UserError('Bu DCRM fayli. Boshqa brendlar tizimdan avtomatik olinadi, bu yerga faqat amoCRM faylini yuklang', 'Это файл DCRM. Остальные бренды берутся из системы сами, сюда загружайте только файл amoCRM');
  const names = Object.values(AMO).map(([name]) => name).join(', ');
  throw new UserError(`Faylda ustun yetishmayapti: ${names}`, `В файле не хватает столбцов: ${names}`);
}

/** Jadval tepasidagi matnda nomi butun so‘z bo‘lib uchraydigan yagona brend. */
function titleBrand(rows, brands) {
  const words = ` ${rows.flat().map(norm).join(' ').replace(/[^\p{L}\p{N}]+/gu, ' ')} `;
  const found = brands.filter((b) => words.includes(` ${norm(b).replace(/[^\p{L}\p{N}]+/gu, ' ')} `));
  if (found.length !== 1) throw new UserError('Fayl qaysi brendniki ekani aniqlanmadi: jadval tepasida bitta brend nomi yozilgan bo‘lsin', 'Не удалось понять, какого бренда файл: над таблицей должно быть название одного бренда');
  return found[0];
}

const DAY = /^(\d{1,2})\.(\d{1,2})$/;
const isTotal = (h) => ['всего', 'итого'].includes(norm(h));
/** Jamlanma hisobot («Поступление заявок … по регионам») sarlavhasi: «Регион», keyin 16.12 kabi kunlar. Boshqa fayl bo‘lsa -1. */
const incomingHead = (rows) => rows.slice(0, 10).findIndex((r) => norm(r[0]) === 'регион' && DAY.test(String(r[1] ?? '').trim()));

/** Jamlanma hisobot → hudud va kun bo‘yicha yangi arizalar soni. */
function readIncoming(sheet, at, brands) {
  const above = sheet.slice(0, at);
  const brand = titleBrand(above, brands);
  // ustunda yil yo‘q: tepadagi eng oxirgi to‘liq sanadan olinadi, undan keyingi kun esa o‘tgan yilniki (dekabr–yanvar)
  const last = [...above.flat().join(' ').matchAll(/\d{1,2}\.\d{1,2}\.\d{4}/g)].map(([s]) => toDate(s)).filter(Boolean).sort().at(-1) ?? today();
  const head = sheet[at].map((h) => String(h).trim());
  const totalAt = head.findIndex(isTotal);
  const days = head.slice(1, totalAt < 0 ? undefined : totalAt).map((h) => {
    const [, d, m] = DAY.exec(h) ?? [];
    const year = Number(last.slice(0, 4));
    const day = d && [year, year - 1].map((y) => toDate(`${d}.${m}.${y}`)).find((x) => x && x <= last);
    if (!day) throw new UserError(`Kun ustuni noto‘g‘ri: ${h || '—'}`, `Неверный столбец дня: ${h || '—'}`);
    return day;
  });
  if (new Set(days).size !== days.length) throw new UserError('Faylda bir kun ikki marta yozilgan', 'Один и тот же день записан в файле дважды');
  const cells = new Map();
  let total = 0, stated = null;
  for (const [i, row] of sheet.slice(at + 1).entries()) {
    const name = String(row[0] ?? '').replace(/\s+/g, ' ').trim().slice(0, 100);
    if (!name) continue;
    const counts = days.map((_, k) => {
      const v = String(row[k + 1] ?? '').trim() || '0';
      if (!/^\d{1,6}(\.0+)?$/.test(v)) throw new UserError(`${i + at + 2}-qator: soni noto‘g‘ri`, `Строка ${i + at + 2}: неверное число`);
      return Number(v);
    });
    const sum = counts.reduce((a, n) => a + n, 0);
    if (isTotal(name)) {
      stated = sum;
      continue;
    }
    total += sum;
    const region = REGIONS[plainRegion(name)] ?? name;
    counts.forEach((n, k) => {
      const key = `${region}|${days[k]}`;
      cells.set(key, { region, day: days[k], n: (cells.get(key)?.n ?? 0) + n });
    });
  }
  if (!cells.size) throw new UserError('Faylda ariza yo‘q', 'В файле нет заявок');
  // hududlardan biri tushib qolgan yoki fayl qo‘lda buzilgan bo‘lsa, noto‘g‘ri son ko‘rsatilmasin
  if (stated !== null && stated !== total) throw new UserError(`Hududlar yig‘indisi (${total}) «Всего» qatoriga (${stated}) teng emas`, `Сумма по регионам (${total}) не равна строке «Всего» (${stated})`);
  return { brand, total, rows: [...cells.values()], from: days.toSorted()[0], to: days.toSorted().at(-1) };
}

/** Fayldagi hudud va kunlar yangilanadi, faylda yo‘q kunlar joyida qoladi. leader_requests’ga tegilmaydi. */
function importIncoming(pool, user, { brand, total, rows, from, to }) {
  return tx(pool, async (c) => {
    // bir vaqtda ikki yuklash bo‘lsa, navbat bilan bajariladi
    await c.query('INSERT INTO leader (one) VALUES (true) ON CONFLICT (one) DO UPDATE SET one = true');
    await c.query('INSERT INTO leader_incoming (brand, region, day, n) SELECT $1, * FROM unnest($2::text[], $3::date[], $4::int[]) ON CONFLICT (brand, region, day) DO UPDATE SET n = excluded.n, uploaded_at = now()', [brand, ...['region', 'day', 'n'].map((k) => rows.map((r) => r[k]))]);
    await audit(c, user, 'Rahbar xaritasi', `Yangi arizalar yuklandi (${brand}): ${from} — ${to}, ${total} ta`);
    return { brand, incoming: total, from, to };
  });
}

/** Fayl → faqat ochiq arizalar. Mijoz ismi, telefon, manzil va tavsif olinmaydi. */
function readLeader(sheet, brands) {
  const { at, col } = findHead(sheet);
  const brand = titleBrand(sheet.slice(0, at), brands);
  const rows = sheet.slice(at + 1);
  if (!rows.length) throw new UserError('Faylda ariza yo‘q', 'В файле нет заявок');
  const byId = new Map();
  for (const [n, row] of rows.entries()) {
    const get = (k) => String(row[col[k]] ?? '').replace(/\s+/g, ' ').trim().slice(0, 100);
    const bad = (k) => new UserError(`${n + at + 2}-qator: ${AMO[k][0]} noto‘g‘ri`, `Строка ${n + at + 2}: неверное поле «${AMO[k][0]}»`);
    // Excel katta raqamni «4.1234567E7» ko‘rinishida saqlashi mumkin
    const raw = get('id');
    const id = /^\d(\.\d+)?E\+?\d+$/i.test(raw) ? String(Number(raw)) : raw.replace(/\.0+$/, '');
    if (!/^\d{1,15}$/.test(id)) throw bad('id');
    const received = toDate(get('received'));
    if (!received) throw bad('received');
    for (const k of Object.keys(AMO)) if (!get(k)) throw bad(k);
    byId.set(id, { id, received, status: get('status'), brand, region: REGIONS[plainRegion(get('region'))] ?? get('region') });
  }
  const all = [...byId.values()];
  return { brand, total: all.length, ids: all.map((r) => r.id), open: all.filter((r) => !NOT_OPEN.includes(r.status)) };
}

/** DCRM importi kabi: fayldagi arizalar yangilanadi (yopilgani o‘chadi), faylda yo‘qlari oxirgi holatida qoladi. */
export async function importLeader(pool, user, buf) {
  const brands = (await pool.query('SELECT name FROM brands ORDER BY id')).rows.map((b) => b.name);
  const sheet = readSheet(buf);
  const at = incomingHead(sheet);
  if (at >= 0) return importIncoming(pool, user, readIncoming(sheet, at, brands));
  const { brand, total, ids, open } = readLeader(sheet, brands);
  const col = (k) => open.map((r) => r[k]);
  return tx(pool, async (c) => {
    // bir vaqtda ikki yuklash bo‘lsa, navbat bilan bajariladi
    await c.query('INSERT INTO leader (one, uploaded_at) VALUES (true, now()) ON CONFLICT (one) DO UPDATE SET uploaded_at = now()');
    await c.query('DELETE FROM leader_requests WHERE lower(brand) = lower($1) AND (id = ANY($2::bigint[]) OR filial IS NOT NULL)', [brand, ids]);
    await c.query('INSERT INTO leader_requests (id, received, brand, region) SELECT * FROM unnest($1::bigint[], $2::date[], $3::text[], $4::text[])', ['id', 'received', 'brand', 'region'].map(col));
    await audit(c, user, 'Rahbar xaritasi', `Fayl yuklandi (${brand}): ${total} ta ariza, ochiq ${open.length} ta`);
    return { loaded: total, open: open.length, brand };
  });
}

/** Yangi havola: eskisi shu zahoti ishlamay qoladi. */
export function renewLeaderLink(pool, user) {
  const token = randomToken();
  return tx(pool, async (c) => {
    await c.query('INSERT INTO leader (one, token) VALUES (true, $1) ON CONFLICT (one) DO UPDATE SET token = $1', [token]);
    await audit(c, user, 'Rahbar xaritasi', 'Yangi havola yaratildi');
    return { token };
  });
}
export const leaderToken = async (pool) => (await pool.query('SELECT token FROM leader')).rows[0]?.token ?? null;
export const checkLeader = async (pool, token) => typeof token === 'string' && token !== '' && (await pool.query('SELECT 1 FROM leader WHERE token = $1', [token])).rows.length > 0;

/**
 * Faqat jamlangan sonlar: ariza ID si, menejer va mijoz ma’lumoti yo‘q. region: null — filiali hududga biriktirilmagan.
 * Fayli bor brend tizimdan olinmaydi (ikki marta sanalmasin). open — kechikkanlari bilan birga hammasi.
 */
export async function leaderData(pool) {
  const now = today();
  const late = 'count(*) FILTER (WHERE $1::date - n.received >= $2::int)::int AS overdue';
  const [main, file, brands, regions, info, incoming] = await Promise.all([
    pool.query(
      `WITH cur AS (SELECT DISTINCT ON (request_id) * FROM history WHERE day <= $1 ORDER BY request_id, day DESC)
       SELECT r.id AS region, lower(b.name) AS brand, count(*)::int AS open, ${late}
       FROM cur n JOIN filials f ON f.name = n.filial JOIN brands b ON b.id = n.brand_id AND b.active LEFT JOIN regions r ON r.id = f.region_id AND r.active
       WHERE n.status <> ALL($3) GROUP BY 1, 2`,
      [now, LEADER_DAYS, NOT_OPEN],
    ),
    // filial yozilgan qatorlar — oldingi DCRM ko‘rinishidagi fayldan: u brendlar endi tizimdan olinadi
    pool.query(
      `SELECT r.id AS region, lower(n.brand) AS brand, count(*)::int AS open, ${late}
       FROM leader_requests n LEFT JOIN regions r ON r.active AND r.name = n.region WHERE n.filial IS NULL GROUP BY 1, 2`,
      [now, LEADER_DAYS],
    ),
    pool.query(
      `SELECT lower(b.name) AS key, b.id, b.name, floor(extract(epoch FROM b.logo_at))::int AS logo, to_char(l.at AT TIME ZONE 'Asia/Tashkent', 'DD.MM.YYYY HH24:MI') AS uploaded
       FROM brands b LEFT JOIN (SELECT lower(brand) AS key, max(uploaded_at) AS at FROM leader_requests WHERE filial IS NULL GROUP BY 1) l ON l.key = lower(b.name)
       WHERE b.active OR l.key IS NOT NULL OR EXISTS (SELECT 1 FROM leader_incoming i WHERE lower(i.brand) = lower(b.name)) ORDER BY b.id`,
    ),
    pool.query('SELECT id, name FROM regions WHERE active ORDER BY id'),
    pool.query(`SELECT to_char(max(at) AT TIME ZONE 'Asia/Tashkent', 'DD.MM.YYYY HH24:MI') AS updated FROM imports`),
    pool.query(
      `SELECT lower(i.brand) AS brand, r.id AS region, i.day, sum(i.n)::int AS n
       FROM leader_incoming i LEFT JOIN regions r ON r.active AND r.name = i.region GROUP BY 1, 2, 3 ORDER BY 3, 2`,
    ),
  ]);
  const own = new Set(brands.rows.filter((b) => b.uploaded).map((b) => b.key));
  const ids = new Map(brands.rows.map((b) => [b.key, b.id]));
  // Fayli bor brendda jamlanma hisobot — hali muddatidagi arizalar; fayldan esa faqat kechikkanlari olinadi (ikki marta sanalmasin)
  const split = new Set(incoming.rows.map((r) => r.brand).filter((b) => own.has(b)));
  const fileRows = file.rows.map((r) => (split.has(r.brand) ? { ...r, open: r.overdue } : r));
  // kunlar yig‘ilib boradi: oxirgi hisobot kunidan LEADER_DAYS kundan oldingisi endi «muddatida» emas (u kechikkanlar faylidan keladi)
  const last = new Map(incoming.rows.map((r) => [r.brand, r.day])); // kun bo‘yicha tartiblangan
  const daysTo = (brand, day) => (Date.parse(last.get(brand)) - Date.parse(day)) / 86400000;
  for (const { brand, region, day, n } of incoming.rows) {
    if (!split.has(brand) || daysTo(brand, day) > LEADER_DAYS) continue;
    const row = fileRows.find((r) => r.brand === brand && r.region === region);
    if (row) row.open += n;
    else fileRows.push({ brand, region, open: n, overdue: 0 });
  }
  return {
    today: now,
    updated: info.rows[0].updated,
    days: LEADER_DAYS,
    regions: regions.rows,
    brands: brands.rows.map(({ key, ...b }) => b),
    rows: [...main.rows.filter((r) => !own.has(r.brand)), ...fileRows]
      .map(({ brand, ...r }) => ({ ...r, brand_id: ids.get(brand) })),
    incoming: incoming.rows.map(({ brand, ...r }) => ({ ...r, brand_id: ids.get(brand) })).filter((r) => r.brand_id),
  };
}
