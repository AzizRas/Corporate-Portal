// Hisob qoidasi: kechagi ochiq + yangi − yopilgan = hozir ochiq.
// Har bir ariza ID bo'yicha bitta; fayl qayta yuklansa holati yangilanadi, nusxa paydo bo'lmaydi.
import { UserError } from './errors.js';
import { addDays, buildEstimator, DONE } from './estimate.js';
import { phoneHash, phones, phoneSearch } from './phone.js';
import { readRequests } from './sheet.js';

/** Reyting davri va mediana oynasi, kunlarda (formulasi web tomonda). */
export const PERIOD = 7;
export const WINDOW = 30;

/** Usta ishni tugatgan, Happy Call kutilmoqda yoki mijozga tushib bo‘lmagan: yopilgan hisoblanadi. */
const HAPPY_CALL = ['Ожидает Happy Call', 'Недозвон'];
export const CLOSED = ['Готов', 'Сам решил', 'Отменен', 'Ложный', 'Оплачено', 'Запрос на оплату отправлен', ...HAPPY_CALL];
/** Alohida toifa: ochiq ham, yopilgan ham emas. Navbatdan chiqadi va o‘z sonida sanaladi. */
export const WRITTEN_OFF = ['Списание'];
/** Hisobga umuman kirmaydi. Ochiq ariza shu statusga o'tsa, navbatdan chiqadi (yopilgan bo'lib). */
export const IGNORED = ['Подтвержден', 'Перезвон'];
/** Zapchast uchun yopiq: «Списание» bunga kirmaydi, unga menejer zapchast kirita oladi. */
export const FINISHED = [...CLOSED, ...IGNORED];
/** Navbatda turmaydigan barcha statuslar. */
export const NOT_OPEN = [...FINISHED, ...WRITTEN_OFF];
/** Birinchi ko‘rilganda shu statusda bo‘lsa ham kelgan ariza sanaladi. */
const SETTLED = [...CLOSED, ...WRITTEN_OFF];
const OPEN = ['Создано', 'Принят мастером', 'Запчаст передан мастеру', 'Ожидания запчастей', 'В Ремонте', 'Запчасти не найдены'];
const KNOWN = new Set([...NOT_OPEN, ...OPEN]);
/** Alohida ko'rsatiladigan ariza turi (fayldagi «Тип»). Umumiy songa ham kiradi. */
const isP0 = (kind) => kind.toUpperCase() === 'P0';
const isOpen = (s) => !NOT_OPEN.includes(s);
const same = (row, r) => row.status === r.status && row.filial === r.filial && row.brand_id === r.brandId && row.deadline === r.deadline && row.received === r.received && row.kind === r.kind && row.creator === r.creator && row.closed === r.closed && row.delivery === r.delivery && row.product === r.product && row.model === r.model && row.description === r.description;

export const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Tashkent' }).format(new Date());
export const audit = (c, user, action, details) =>
  c.query('INSERT INTO audit (user_login, action, details) VALUES ($1,$2,$3)', [user, action, details]);

export function checkDay(day) {
  const d = new Date(`${day}T00:00:00Z`);
  if (!/^\d{4}-\d\d-\d\d$/.test(day ?? '') || Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== day) throw new UserError('Sana noto‘g‘ri', 'Неверная дата');
  return day;
}

/**
 * apply=false — faqat ko'rsatish: hammasi bajarilib, oxirida bekor qilinadi.
 * Bir kunda necha marta yuklansa ham bo'ladi: hisob doim kechagi oxirgi holatga nisbatan.
 */
export async function importFile(pool, user, buf, { apply, day = today() }) {
  return importRequests(pool, user, readRequests(buf), { apply, day });
}

/** Faylda raqami bor arizalarning qidiruv kodlari; raqamsiz kelganlarniki o‘zgarmaydi. */
async function savePhones(c, requests) {
  if (!phoneSearch()) return; // kalitsiz kod dashboarddan ko‘chirilganlariga mos kelmaydi
  const rows = requests.flatMap((r) => (r.phones ?? []).map((p) => [r.id, phoneHash(p)]));
  const args = [rows.map((r) => r[0]), rows.map((r) => r[1])];
  await c.query(
    `DELETE FROM request_phones p WHERE request_id = ANY($1::bigint[])
       AND NOT EXISTS (SELECT 1 FROM unnest($1::bigint[], $2::bytea[]) AS t(id, hash) WHERE t.id = p.request_id AND t.hash = p.hash)`,
    args,
  );
  await c.query('INSERT INTO request_phones SELECT * FROM unnest($1::bigint[], $2::bytea[]) ON CONFLICT DO NOTHING', args);
}

/** sync=true — avtomatik yangilash: kuniga bitta «yuklash» yozuvi va bitta tarix yozuvi qoladi. */
export async function importRequests(pool, user, { requests, repeated }, { apply, day = today(), sync = false }) {
  const c = await pool.connect();
  try {
    await c.query('BEGIN');
    await c.query('SELECT pg_advisory_xact_lock(2)');
    if ((await c.query('SELECT 1 FROM imports WHERE day > $1', [day])).rowCount) throw new UserError('Bundan yangiroq fayl allaqachon yuklangan', 'Уже загружен более новый файл');
    const baseline = !(await c.query('SELECT 1 FROM imports WHERE day < $1 LIMIT 1', [day])).rowCount;

    const state = async (where) => new Map(
      (await c.query(`SELECT DISTINCT ON (request_id) request_id, received, deadline, kind, status, filial, brand_id, creator, closed, delivery, product, model, description FROM history WHERE ${where} ORDER BY request_id, day DESC`, [day])).rows.map((r) => [r.request_id, r]),
    );
    const prev = await state('day < $1'); // kechagi oxirgi holat
    const earlier = await state('day = $1'); // bugun avvalroq yuklangani
    const brands = new Map((await c.query('SELECT id, name FROM brands')).rows.map((b) => [b.name.toLowerCase(), b.id]));
    const filials = new Map((await c.query('SELECT name, region_id FROM filials')).rows.map((f) => [f.name.toLowerCase(), f]));

    const report = { day, baseline, repeated, total: requests.length, added: 0, changed: 0, incoming: 0, closed: 0, written: 0, open: 0, missing: 0, newFilials: [], newBrands: [], unknownStatuses: {}, p0Open: 0 };
    const changed = [];
    const stale = []; // bugungi yozuvi eskirgan arizalar
    const seen = new Set();
    // kechagi holat (old) bilan hozirgi statusni solishtirib hisoblaydi
    const tally = (old, status) => {
      const was = !!old && isOpen(old.status);
      const now = isOpen(status);
      const bornClosed = !old && SETTLED.includes(status);
      if (now) report.open++;
      if (baseline) return;
      if (!was && (now || bornClosed)) report.incoming++;
      if ((was || bornClosed) && !now) report[WRITTEN_OFF.includes(status) ? 'written' : 'closed']++;
    };
    for (const r of requests) {
      if (!brands.has(r.brand.toLowerCase())) {
        const { rows } = await c.query('INSERT INTO brands (name) VALUES ($1) RETURNING id', [r.brand]);
        brands.set(r.brand.toLowerCase(), rows[0].id);
        report.newBrands.push(r.brand);
      }
      if (!filials.has(r.filial.toLowerCase())) {
        await c.query('INSERT INTO filials (name) VALUES ($1)', [r.filial]);
        filials.set(r.filial.toLowerCase(), { name: r.filial, region_id: null });
        report.newFilials.push(r.filial);
      }
      r.filial = filials.get(r.filial.toLowerCase()).name;
      r.brandId = brands.get(r.brand.toLowerCase());
      if (!KNOWN.has(r.status)) report.unknownStatuses[r.status] = (report.unknownStatuses[r.status] ?? 0) + 1;

      const old = prev.get(r.id);
      const last = earlier.get(r.id) ?? old;
      seen.add(r.id);
      // bugun kelib Happy Call'da yopilgani shu kuni tasdiqlansa, yopilganlar sonidan tushib qolmasin
      if (!old && HAPPY_CALL.includes(last?.status) && IGNORED.includes(r.status)) r.status = last.status;
      // ochiq arizada yopilgan sana bo'lmaydi; faylda ustun yo'q bo'lsa, avval ma'lum bo'lgani saqlanadi
      r.closed = isOpen(r.status) ? null : r.closed ?? (last?.status === r.status ? last.closed : null);
      r.delivery ??= last?.delivery ?? null;
      r.product ||= last?.product ?? '';
      r.model ||= last?.model ?? '';
      r.description ||= last?.description ?? '';
      tally(old, r.status);
      if (!last) report.added++;
      else if (last.status !== r.status) report.changed++;
      // bugun yozilgani o'zgarmagan bo'lsa, bazaga tegilmaydi: DCRM har bir necha daqiqada o'qiladi
      const written = earlier.get(r.id);
      if (written && same(written, r)) continue;
      if (written) stale.push(r.id);
      if (!old || !same(old, r)) changed.push(r);
    }
    // faylda yo'q arizalar oxirgi ma'lum holatida qoladi
    for (const [id, last] of new Map([...prev, ...earlier])) {
      if (seen.has(id)) continue;
      tally(prev.get(id), last.status);
      if (isOpen(last.status)) report.missing++;
    }

    report.p0Open = requests.filter((r) => isP0(r.kind) && isOpen(r.status)).length;
    // faqat fayldagi arizalarning yozuvi almashtiriladi; qisman fayl qolganlarini o'chirib yubormaydi
    await c.query('DELETE FROM history WHERE day = $1 AND request_id = ANY($2::bigint[])', [day, stale]);
    const col = (k) => changed.map((r) => r[k]);
    await c.query(
      `INSERT INTO history (request_id, day, received, deadline, kind, status, filial, brand_id, creator, closed, delivery, product, model, description)
       SELECT t.id, $1, t.received, t.deadline, t.kind, t.status, t.filial, t.brand_id, t.creator, t.closed, t.delivery, t.product, t.model, t.description
       FROM unnest($2::bigint[], $3::date[], $4::date[], $5::text[], $6::text[], $7::text[], $8::int[], $9::text[], $10::date[], $11::boolean[], $12::text[], $13::text[], $14::text[])
         AS t(id, received, deadline, kind, status, filial, brand_id, creator, closed, delivery, product, model, description)`,
      [day, col('id'), col('received'), col('deadline'), col('kind'), col('status'), col('filial'), col('brandId'), col('creator'), col('closed'), col('delivery'), col('product'), col('model'), col('description')],
    );
    await savePhones(c, requests);
    const again = sync && (await c.query('DELETE FROM imports WHERE day = $1 AND user_login = $2', [day, user])).rowCount > 0;
    await c.query('INSERT INTO imports (day, user_login, total, incoming, closed, written, open) VALUES ($1,$2,$3,$4,$5,$6,$7)', [day, user, report.total, report.incoming, report.closed, report.written, report.open]);
    if (!again) await audit(c, user, sync ? 'DCRM bilan yangilandi' : 'Fayl yuklandi', `${report.total} ta ariza · yangi ${report.incoming} · yopilgan ${report.closed} · списание ${report.written} · ochiq ${report.open}`);
    await c.query(apply ? 'COMMIT' : 'ROLLBACK');
    return report;
  } catch (e) {
    await c.query('ROLLBACK');
    throw e;
  } finally {
    c.release();
  }
}

/** Tanlangan kundagi (yoki undan oldingi oxirgi yuklashdagi) holat. */
export async function dashboard(pool, wanted) {
  const imp = (await pool.query('SELECT day, at, day = (SELECT min(day) FROM imports) AS baseline FROM imports WHERE day <= $1 ORDER BY day DESC, id DESC LIMIT 1', [wanted])).rows[0];
  const [regions, brands, cells] = await Promise.all([
    pool.query(`SELECT r.id, r.name, coalesce(m.name, '') AS manager, coalesce(m.phone, '') AS phone
                FROM regions r LEFT JOIN public.users m ON m.id = r.user_id AND m.active WHERE r.active ORDER BY r.id`),
    pool.query('SELECT id, name, floor(extract(epoch FROM logo_at))::int AS logo FROM brands WHERE active ORDER BY id'),
    imp
      ? pool.query(
          `WITH cur AS (SELECT DISTINCT ON (request_id) * FROM history WHERE day <= $1 ORDER BY request_id, day DESC),
                prev AS (SELECT DISTINCT ON (request_id) request_id, status FROM history WHERE day < $1 ORDER BY request_id, day DESC),
                x AS (
                  SELECT coalesce(r.id, 0) AS region_id, n.filial, n.brand_id, n.status, upper(n.kind) = 'P0' AS p0,
                    CASE WHEN $1::date - n.received <= 3 THEN 0 WHEN $1::date - n.received <= 7 THEN 1 WHEN $1::date - n.received <= 30 THEN 2 ELSE 3 END AS age,
                    n.deadline < $1::date AS late,
                    n.status <> ALL($2) AS now,
                    coalesce(p.status <> ALL($2), false) AS was,
                    p.status IS NULL AND n.status = ANY($3) AS born_closed
                  FROM cur n LEFT JOIN prev p USING (request_id) JOIN filials f ON f.name = n.filial
                    JOIN brands b ON b.id = n.brand_id AND b.active
                    LEFT JOIN regions r ON r.id = f.region_id AND r.active
                )
           SELECT region_id, filial, brand_id, status, age,
             count(*) FILTER (WHERE CASE WHEN $4 THEN now ELSE was END)::int AS carried,
             count(*) FILTER (WHERE NOT $4 AND NOT was AND (now OR born_closed))::int AS incoming,
             count(*) FILTER (WHERE NOT $4 AND (was OR born_closed) AND NOT now AND status <> ALL($5))::int AS closed,
             count(*) FILTER (WHERE NOT $4 AND (was OR born_closed) AND NOT now AND status = ANY($5))::int AS written,
             count(*) FILTER (WHERE now)::int AS open,
             count(*) FILTER (WHERE now AND late)::int AS overdue,
             count(*) FILTER (WHERE now AND p0)::int AS p0
           FROM x WHERE was OR now OR born_closed GROUP BY 1,2,3,4,5`,
          [imp.day, NOT_OPEN, SETTLED, imp.baseline, WRITTEN_OFF],
        )
      : { rows: [] },
  ]);
  return {
    day: imp?.day ?? null,
    today: today(),
    updatedAt: imp?.at ?? null,
    baseline: imp?.baseline ?? false,
    regions: regions.rows,
    brands: brands.rows,
    cells: cells.rows.filter((c) => c.carried || c.incoming || c.closed || c.written || c.open),
  };
}

/**
 * Ochiq arizalar, eng ko'p kechikkani birinchi. regions: null — hammasi, 0 — hududsiz filiallar. late<=0 — muddati o'tmagan.
 * akt — arizaning AKTda turgan zapchasti bor (admin bekor qilgani hisobmas: u menejerga qaytgan).
 * withWrittenOff — zapchast ro'yxatlari uchun «Списание» ham qo'shiladi (written: true, kechikishi sanalmaydi).
 */
export async function openRequests(pool, wanted, regions, brandId, lateOnly, withWrittenOff = false, brands = null) {
  const { rows } = await pool.query(
    `WITH d AS (SELECT max(day) AS day FROM imports WHERE day <= $1),
          cur AS (SELECT DISTINCT ON (request_id) h.* FROM history h, d WHERE h.day <= d.day ORDER BY request_id, h.day DESC)
     SELECT n.request_id::text AS id, upper(n.kind) = 'P0' AS p0, coalesce(r.id, 0) AS region_id, coalesce(r.name, 'Hududsiz') AS region, n.filial, b.name AS brand, n.status, n.received, n.status = ANY($6) AS written,
       CASE WHEN n.status = ANY($6) THEN 0 ELSE d.day - n.deadline END AS late, n.product, n.model, n.description,
       (SELECT count(*)::int FROM request_parts p WHERE p.request_id = n.request_id) AS parts,
       EXISTS (SELECT 1 FROM request_parts p WHERE p.request_id = n.request_id AND p.status = 'notfound' AND p.akt_status <> 'cancelled') AS akt,
       coalesce((SELECT json_agg(json_build_object('kind', p.kind, 'name', p.name, 'qty', p.qty, 'note', p.note, 'url', p.url, 'status', p.status, 'reason', p.reason, 'createdBy', p.created_by,
           'day', (p.created_at AT TIME ZONE 'Asia/Tashkent')::date::text,
           'photos', coalesce((SELECT json_agg(f.file ORDER BY f.id) FROM part_photos f WHERE f.part_id = p.id), '[]'::json)) ORDER BY p.id)
         FROM request_parts p WHERE p.request_id = n.request_id), '[]'::json) AS items
     FROM cur n CROSS JOIN d JOIN filials f ON f.name = n.filial JOIN brands b ON b.id = n.brand_id
       LEFT JOIN regions r ON r.id = f.region_id AND r.active
     WHERE b.active AND n.status <> ALL($2) AND (NOT $5 OR (n.deadline < d.day AND n.status <> ALL($6)))
       AND ($3::int[] IS NULL OR coalesce(r.id, 0) = ANY($3)) AND ($4::int IS NULL OR n.brand_id = $4) AND ($7::int[] IS NULL OR n.brand_id = ANY($7))
     ORDER BY late DESC, n.request_id`,
    [wanted, withWrittenOff ? FINISHED : NOT_OPEN, regions, brandId, lateOnly, WRITTEN_OFF, brands],
  );
  return { rows };
}

/** Maqsad: ariza shuncha kalendar kunda hal qilinsin. */
const TARGET = 3;
/** Ta'mir qilinmagan arizalar reytingga kirmaydi. */
const NOT_REPAIRS = ['Отменен', 'Ложный', 'Списание', 'Сам решил', 'Перезвон'];

/** Muddat modeli oxirgi yuklash kunidagi holatdan quriladi. */
async function model(pool, day) {
  const { rows } = await pool.query(
    `WITH cur AS (SELECT DISTINCT ON (request_id) * FROM history WHERE day <= $1 ORDER BY request_id, day DESC)
     SELECT n.received, n.closed, n.status, n.filial, n.product, coalesce(r.id, 0) AS region_id, coalesce(r.name, '') AS region
     FROM cur n JOIN filials f ON f.name = n.filial LEFT JOIN regions r ON r.id = f.region_id AND r.active`,
    [day],
  );
  return { rows, ...buildEstimator(rows, day) };
}

/** Har hudud va filial uchun bugun kelgan arizaning muddati. */
function terms({ rows, predict }) {
  const places = new Map();
  for (const r of rows) {
    places.set(`${r.region_id}`, { region_id: r.region_id, region: r.region, filial: null });
    places.set(`${r.region_id}|${r.filial}`, { region_id: r.region_id, region: r.region, filial: r.filial });
  }
  return [...places.values()]
    .map(({ region, ...place }) => ({ ...place, ...predict({ region, filial: place.filial, product: '' }) }))
    .filter((t) => t.days !== undefined);
}

/** Bitta arizaning taxminiy yopilish sanasi. Allaqachon kutilgan kunlar hisobga olinadi: sana o'tmishga tushmaydi. */
export async function estimate(pool, id) {
  const now = today();
  const day = (await pool.query('SELECT max(day) AS day FROM imports WHERE day <= $1', [now])).rows[0].day;
  const r = (await pool.query(
    `SELECT h.request_id::text AS id, h.status, h.received, h.deadline, h.closed, h.filial, h.product, b.name AS brand,
       upper(h.kind) = 'P0' AS p0, r.name AS region, m.name AS manager, m.id AS "managerId", m.phone, $3::date - h.received AS age
     FROM history h JOIN brands b ON b.id = h.brand_id JOIN filials f ON f.name = h.filial
       LEFT JOIN regions r ON r.id = f.region_id AND r.active LEFT JOIN public.users m ON m.id = r.user_id AND m.active
     WHERE h.request_id = $1 AND h.day <= $2 ORDER BY h.day DESC LIMIT 1`,
    [id, day, now],
  )).rows[0];
  if (!r) throw new UserError('Bunday ID li ariza topilmadi', 'Заявка с таким номером не найдена');
  const open = isOpen(r.status);
  const out = { ...r, open, target: addDays(r.received, TARGET), estimate: null };
  if (!open) return out;
  const found = (await model(pool, day)).predict({ ...r, region: r.region ?? '' }, r.age);
  if (found) out.estimate = { date: addDays(r.received, found.days), days: found.days, long: found.long };
  return out;
}

/** Mijoz raqami bo'yicha arizalar: avval ochiqlari, keyin yangiroqlari; har biri ID qidiruvidagi ko'rinishda. */
export async function estimateByPhone(pool, phone) {
  if (!phoneSearch()) throw new UserError('Telefon bo‘yicha qidiruv sozlanmagan (PHONE_KEY)', 'Поиск по телефону не настроен (PHONE_KEY)');
  const [number] = phones(phone);
  if (!number) throw new UserError('Telefon raqamini to‘liq yozing', 'Введите номер телефона полностью');
  const { rows } = await pool.query(
    `SELECT id, count(*) OVER ()::int AS total FROM (
       SELECT DISTINCT ON (h.request_id) h.request_id::text AS id, h.status, h.received
       FROM request_phones p JOIN history h USING (request_id) JOIN brands b ON b.id = h.brand_id
       WHERE p.hash = $1 AND h.day <= $2 ORDER BY h.request_id, h.day DESC
     ) x ORDER BY status = ANY($3), received DESC, id DESC LIMIT 10`,
    [phoneHash(number), today(), NOT_OPEN],
  );
  if (!rows.length) throw new UserError('Bu raqam bo‘yicha ariza topilmadi', 'По этому номеру заявок нет');
  const found = [];
  for (const { id } of rows) found.push(await estimate(pool, id));
  return { total: rows[0].total, rows: found };
}

/**
 * Hudud va brend bo'yicha reyting sonlari (formulasi public/rank.js da).
 * open_days — davr ichida arizalar ochiq turgan kunlar yig'indisi (eskilari ham), done — shu davrda yopilganlar,
 * handled — davrda navbatda bo'lganlar. n va fast — 3 kunlik muddati o'tib bo'lgan yangi arizalar va 3 kunda yopilgani.
 * hist — WINDOW kunda qabul qilinganlarning yopilish kunlari, mediana uchun: [[kun, yopilgan, ochiq]];
 * past — xuddi shu, PERIOD kun oldingi holat bo'yicha (xaritadagi tendensiya strelkasi): sanalardan tiklanadi.
 */
async function speed(pool, day) {
  const fresh = '$1::date - n.received > $3 AND $1::date - n.received <= $3 + $5';
  // davrda muddati o'tib turgan kunlar: birinchisi va soni (kechikish uzunligi 1, 2, 3… bo'lib o'sadi)
  const from = 'greatest(n.received, n.deadline + 1, $1::date - $5::int)';
  const lateDays = `greatest(0, least(n.closed, $1::date) - ${from})`;
  // reytingga kiradigan arizalar: ikkala so'rovda bir xil
  const cur = 'WITH cur AS (SELECT DISTINCT ON (request_id) * FROM history WHERE day <= $1 ORDER BY request_id, day DESC)';
  const source = `FROM cur n JOIN filials f ON f.name = n.filial JOIN brands b ON b.id = n.brand_id AND b.active
       LEFT JOIN regions r ON r.id = f.region_id AND r.active`;
  const repaired = (dropped, done) => `n.status <> ALL(${dropped}) AND NOT (n.status = ANY(${done}) AND n.closed IS NULL)`;
  const [sums, durations] = await Promise.all([pool.query(
    `${cur}
     SELECT coalesce(r.id, 0) AS region_id, n.brand_id,
       count(*) FILTER (WHERE ${fresh})::int AS n,
       count(*) FILTER (WHERE ${fresh} AND n.closed - n.received <= $3)::int AS fast,
       sum(greatest(0, least(n.closed, $1::date) - greatest(n.received, $1::date - $5::int)))::int AS open_days,
       sum(${lateDays})::int AS overdue_days,
       sum(${lateDays} * (${from} - n.deadline) + ${lateDays} * (${lateDays} - 1) / 2)::int AS late_sum,
       coalesce(sum(greatest(0, least(n.closed, $1::date) - greatest(n.received, $1::date - $5::int))) FILTER (WHERE upper(n.kind) = 'P0'), 0)::int AS p0_days,
       count(*) FILTER (WHERE n.closed >= $1::date - $5::int AND n.closed < $1::date)::int AS done,
       count(*) FILTER (WHERE n.received < $1::date AND (n.closed IS NULL OR n.closed >= $1::date - $5::int))::int AS handled
     ${source}
     WHERE ${repaired('$4', '$2')}
     GROUP BY 1, 2`,
    [day, DONE, TARGET, NOT_REPAIRS, PERIOD],
  ), pool.query(
    `${cur}
     SELECT coalesce(r.id, 0) AS region_id, n.brand_id, w.back, coalesce(e.closed, $1::date - w.back) - n.received AS days,
       count(e.closed)::int AS closed, (count(*) - count(e.closed))::int AS open
     ${source}
       CROSS JOIN (VALUES (0), ($5::int)) w(back)
       CROSS JOIN LATERAL (SELECT CASE WHEN w.back = 0 OR n.closed <= $1::date - w.back THEN n.closed END AS closed) e
     WHERE ${repaired('$3', '$2')} AND n.received > $1::date - w.back - $4::int AND (w.back = 0 OR n.received <= $1::date - w.back)
     GROUP BY 1, 2, 3, 4`,
    [day, DONE, NOT_REPAIRS, WINDOW, PERIOD],
  )]);
  const hist = new Map();
  for (const d of durations.rows) {
    const key = `${d.region_id}|${d.brand_id}|${d.back}`;
    if (!hist.has(key)) hist.set(key, []);
    hist.get(key).push([d.days, d.closed, d.open]);
  }
  const of = (r, back) => hist.get(`${r.region_id}|${r.brand_id}|${back}`) ?? [];
  return sums.rows.map((r) => ({ ...r, hist: of(r, 0), past: of(r, PERIOD) }));
}

/** Statistika: hozirgi ochiq arizalar kesimlari va qabul sanasi bo'yicha oqim. Filtrlash brauzerda bajariladi. */
export async function stats(pool, wanted, days) {
  const day = (await pool.query('SELECT max(day) AS day FROM imports WHERE day <= $1', [wanted])).rows[0].day;
  const [regions, brands] = await Promise.all([
    pool.query(`SELECT r.id, r.name, coalesce(m.name, '') AS manager, m.id AS "managerId", m.avatar_v AS photo
                FROM regions r LEFT JOIN public.users m ON m.id = r.user_id AND m.active WHERE r.active ORDER BY r.id`),
    pool.query('SELECT id, name, floor(extract(epoch FROM logo_at))::int AS logo FROM brands WHERE active ORDER BY id'),
  ]);
  const bucket = days === 30 ? 'day' : days === 90 ? 'week' : 'month';
  const base = { day, today: today(), bucket, regions: regions.rows, brands: brands.rows };
  if (!day) return { ...base, current: [], trend: [], uploads: [], terms: [], speed: [] };
  const cur = `WITH cur AS (SELECT DISTINCT ON (request_id) * FROM history WHERE day <= $1 ORDER BY request_id, day DESC),
       x AS (SELECT n.*, coalesce(r.id, 0) AS region_id FROM cur n JOIN filials f ON f.name = n.filial
             JOIN brands b ON b.id = n.brand_id AND b.active LEFT JOIN regions r ON r.id = f.region_id AND r.active
             WHERE n.status <> ALL($2))`;
  const [current, trend, uploads, fitted, rated] = await Promise.all([
    pool.query(
      `${cur} SELECT region_id, brand_id, status, upper(kind) = 'P0' AS p0,
         CASE WHEN $1::date - received <= 3 THEN 0 WHEN $1::date - received <= 7 THEN 1 WHEN $1::date - received <= 30 THEN 2 ELSE 3 END AS age,
         count(*)::int AS open,
         count(*) FILTER (WHERE deadline < $1::date)::int AS overdue,
         coalesce(sum($1::date - deadline) FILTER (WHERE deadline < $1::date), 0)::int AS late_days
       FROM x WHERE status <> ALL($3) GROUP BY 1, 2, 3, 4, 5`,
      [day, IGNORED, NOT_OPEN],
    ),
    pool.query(
      `${cur} SELECT region_id, brand_id, to_char(date_trunc($4, received), 'YYYY-MM-DD') AS bucket,
         count(*)::int AS total, count(*) FILTER (WHERE status <> ALL($3))::int AS open,
         count(*) FILTER (WHERE status <> ALL($3) AND deadline < $1::date)::int AS overdue,
         count(*) FILTER (WHERE status = ANY($6))::int AS written
       FROM x WHERE $5::int = 0 OR received > $1::date - $5::int GROUP BY 1, 2, 3 ORDER BY 3`,
      [day, IGNORED, NOT_OPEN, bucket, days, WRITTEN_OFF],
    ),
    // har kunning oxirgi yuklashi
    pool.query('SELECT DISTINCT ON (day) day, incoming, closed, written, open FROM imports WHERE day <= $1 ORDER BY day DESC, id DESC LIMIT 31', [day]),
    model(pool, day),
    speed(pool, day),
  ]);
  return { ...base, current: current.rows, trend: trend.rows, uploads: uploads.rows, terms: terms(fitted), speed: rated };
}
