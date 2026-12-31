// Call-markaz: OnlinePBX'dan qo'ng'iroqlar (har brendning o'z akkaunti) va operatorlar reytingi.
import { tx } from './db.js';
import { UserError } from './errors.js';

/** API bir so'rovda ko'pi bilan shuncha yozuv beradi: to'lsa, oraliq ikkiga bo'linadi. */
const LIMIT = 10_000;
const DAY = 86_400;
/** Qo'ng'iroq tugagandan keyin ko'rinadi, filtr esa boshlanish vaqti bo'yicha: shuncha orqaga qaytib so'raladi. */
const OVERLAP = 2 * 3600;
const TZ = 'Asia/Tashkent';

/** .env dagi ONPBX_<BREND>_DOMAIN va _KEY juftliklari; _NAME — ekrandagi nomi (ixtiyoriy). */
export function pbxAccounts(env) {
  return Object.keys(env).flatMap((k) => {
    const brand = /^ONPBX_([A-Z0-9]+)_KEY$/.exec(k)?.[1];
    const key = env[k]?.trim();
    const domain = brand && env[`ONPBX_${brand}_DOMAIN`]?.trim();
    if (!brand || !key || !domain) return [];
    if (!/^[a-z0-9.-]+$/i.test(domain)) throw new Error(`ONPBX_${brand}_DOMAIN faqat domen bo‘lsin (https:// siz)`);
    return [{ brand, domain, key, name: env[`ONPBX_${brand}_NAME`]?.trim() || brand[0] + brand.slice(1).toLowerCase() }];
  }).sort((a, b) => a.name.localeCompare(b.name));
}

/** Yozuv topilmadi: ATS ishlayapti, lekin bu qo'ng'iroqning audiosi yo'q (yoki hali tayyor emas). */
export class RecordingMissing extends Error {}

export function pbxClient({ domain, key }, request = fetch) {
  let session = null;
  const post = async (path, body, headers = {}) => {
    const res = await request(`https://api2.onlinepbx.ru/${domain}/${path}`, { method: 'POST', headers, body: new URLSearchParams(body), signal: AbortSignal.timeout(60_000) });
    if (!res.ok) throw new UserError(`ATS xato qaytardi (${res.status})`, `АТС ответила ошибкой (${res.status})`);
    return res.json();
  };
  const login = async () => {
    const r = await post('auth.json', { auth_key: key });
    if (!r.data?.key) throw new UserError('ATS kalitni qabul qilmadi', 'АТС не приняла ключ');
    session = `${r.data.key_id}:${r.data.key}`;
  };
  const search = async (body) => {
    const fresh = !session;
    if (fresh) await login();
    const ask = () => post('mongo_history/search.json', body, { 'x-pbx-authentication': session });
    let r = await ask();
    // seans eskirgan bo'lishi mumkin: bir marta qayta kiriladi
    if (r.status !== '1' && !fresh) {
      await login();
      r = await ask();
    }
    return r;
  };
  return {
    async calls(from, to) {
      const r = await search({ start_stamp_from: from, start_stamp_to: to });
      if (r.status !== '1' || !Array.isArray(r.data)) throw new UserError('ATS javobi kutilgan shaklda emas', 'АТС ответила в неожиданном виде');
      return r.data;
    },
    /** Suhbat yozuviga havola. */
    async recording(uuid) {
      const { data } = await search({ uuid, download: 1 });
      if (typeof data !== 'string' || !data.startsWith('https://')) throw new RecordingMissing('yozuv topilmadi');
      return data;
    },
  };
}

/** Ichki raqam: chiquvchida — qo'ng'iroq qilgan, kiruvchida — javob bergan (yoki navbat). Uzun raqam (mijoz) yozilmaydi. */
export function callRow(c) {
  if (c.accountcode !== 'inbound' && c.accountcode !== 'outbound') return null;
  const outbound = c.accountcode === 'outbound';
  const ext = String((outbound ? c.caller_id_number : c.destination_number) ?? '');
  return { uuid: String(c.uuid), ext: /^\d{1,5}$/.test(ext) ? ext : '', started: Number(c.start_stamp), talk: Math.max(0, Number(c.user_talk_time) || 0), outbound };
}

export async function saveCalls(db, brand, rows) {
  if (!rows.length) return 0;
  const col = (k) => rows.map((r) => r[k]);
  const res = await db.query(
    `INSERT INTO calls (brand, uuid, ext, started, talk, outbound)
     SELECT $1, t.uuid, t.ext, to_timestamp(t.started), t.talk, t.outbound
     FROM unnest($2::text[], $3::text[], $4::float8[], $5::int[], $6::bool[]) AS t(uuid, ext, started, talk, outbound)
     ON CONFLICT DO NOTHING`,
    [brand, col('uuid'), col('ext'), col('started'), col('talk'), col('outbound')],
  );
  return res.rowCount;
}

async function fetchRange(client, from, to) {
  const list = await client.calls(from, to);
  if (list.length < LIMIT || to - from < 2) return list;
  const mid = Math.floor((from + to) / 2);
  return [...await fetchRange(client, from, mid), ...await fetchRange(client, mid + 1, to)];
}

/** Bitta akkaunt: oxirgi yuklangan joydan hozirgacha, kunma-kun. Nechta yangi qo'ng'iroq yozilganini qaytaradi. */
export async function syncBrand(pool, brand, client, { days = 62, now = Math.floor(Date.now() / 1000) } = {}) {
  const last = (await pool.query('SELECT extract(epoch FROM synced_to)::float8 AS t FROM pbx_sync WHERE brand=$1', [brand])).rows[0]?.t;
  let added = 0;
  for (let from = Math.floor(last === undefined ? now - days * DAY : last - OVERLAP); from < now; from += DAY) {
    const to = Math.min(from + DAY, now);
    added += await saveCalls(pool, brand, (await fetchRange(client, from, to)).map(callRow).filter(Boolean));
    await pool.query('INSERT INTO pbx_sync VALUES ($1, to_timestamp($2)) ON CONFLICT (brand) DO UPDATE SET synced_to = EXCLUDED.synced_to', [brand, to]);
  }
  return added;
}

/** Operator ko'ra oladigan brendlar: o'ziga biriktirilgan va hozir ochiq yozuvlar. */
export async function ownBrands(db, userId) {
  const { rows } = await db.query(`SELECT DISTINCT brand FROM operators WHERE user_id=$1 AND (till IS NULL OR till >= (now() AT TIME ZONE '${TZ}')::date)`, [userId]);
  return rows.map((r) => r.brand);
}

/** from, to — unix soniya. brands: null bo'lsa hammasi. Reytingda faqat ismi biriktirilgan raqamlar. */
export async function operatorStats(db, { from, to, brands = null, userId }) {
  const { rows } = await db.query(
    `SELECT o.id, o.brand, o.ext, o.name, coalesce(o.user_id = $4, false) AS me,
            count(c.uuid)::int AS total,
            count(*) FILTER (WHERE c.talk > 0)::int AS talked,
            count(*) FILTER (WHERE c.talk > 0 AND NOT c.outbound)::int AS answered,
            count(*) FILTER (WHERE c.outbound)::int AS dialed,
            coalesce(sum(c.talk), 0)::int AS secs
     FROM operators o
     LEFT JOIN calls c ON c.brand = o.brand AND c.ext = o.ext
       AND c.started >= to_timestamp($1) AND c.started < to_timestamp($2) + interval '1 second'
       AND (c.started AT TIME ZONE '${TZ}')::date BETWEEN o.since AND coalesce(o.till, 'infinity')
     WHERE ($3::text[] IS NULL OR o.brand = ANY($3))
       AND o.since <= (to_timestamp($2) AT TIME ZONE '${TZ}')::date
       AND coalesce(o.till, 'infinity') >= (to_timestamp($1) AT TIME ZONE '${TZ}')::date
     GROUP BY o.id`,
    [from, to, brands, userId],
  );
  const missed = await db.query(
    `SELECT brand, count(*)::int AS n FROM calls
     WHERE NOT outbound AND talk = 0 AND started >= to_timestamp($1) AND started < to_timestamp($2) + interval '1 second' AND ($3::text[] IS NULL OR brand = ANY($3))
     GROUP BY brand`,
    [from, to, brands],
  );
  return { rows, missed: Object.fromEntries(missed.rows.map((r) => [r.brand, r.n])) };
}

export async function listOperators(db) {
  const operators = await db.query('SELECT id, brand, ext, name, user_id AS "userId", since, till FROM operators ORDER BY brand, ext, since');
  const users = await db.query(`SELECT u.id, u.login, u.name FROM access a JOIN public.users u ON u.id=a.user_id WHERE a.role='operator' AND u.active ORDER BY u.name, u.id`);
  // qo'ng'irog'i bor, lekin hozir hech kimga biriktirilmagan operator raqamlari (navbat va guruh raqamlari emas)
  const free = await db.query(
    `SELECT c.brand, c.ext, count(*)::int AS calls FROM calls c
     WHERE c.outbound AND c.ext <> '' AND c.started > now() - interval '14 days'
       AND NOT EXISTS (SELECT 1 FROM operators o WHERE o.brand=c.brand AND o.ext=c.ext AND o.till IS NULL)
     GROUP BY 1, 2 ORDER BY 1, 2`,
  );
  return { operators: operators.rows, users: users.rows, free: free.rows };
}

/** Yangi yozuv yoki o'zgartirish. Bitta raqamning davrlari ustma-ust tushmaydi. */
export function saveOperator(pool, id, b) {
  const name = b.name.trim();
  if (!name) throw new UserError('Ism kiriting', 'Введите имя');
  const since = b.since || '2000-01-01';
  const till = b.till || null;
  if (till && till < since) throw new UserError('Tugash sanasi boshlanishdan oldin bo‘lmasin', 'Дата окончания не может быть раньше начала');
  return tx(pool, async (c) => {
    await c.query('SELECT pg_advisory_xact_lock(2)');
    const clash = await c.query(
      `SELECT name FROM operators WHERE brand=$1 AND ext=$2 AND id IS DISTINCT FROM $3::int AND since <= coalesce($5::date, 'infinity') AND coalesce(till, 'infinity') >= $4::date`,
      [b.brand, b.ext, id, since, till],
    );
    if (clash.rowCount) throw new UserError(`Bu raqam shu davrda ${clash.rows[0].name} nomida: avval uning tugash sanasini qo‘ying`, `В этот период номер закреплён за: ${clash.rows[0].name}. Сначала укажите там дату окончания`);
    if (b.userId !== null && !(await c.query(`SELECT 1 FROM access WHERE user_id=$1 AND role='operator'`, [b.userId])).rowCount) throw new UserError('Operator logini topilmadi', 'Учётная запись оператора не найдена');
    const args = [b.brand, b.ext, name, b.userId, since, till];
    const res = id === null
      ? await c.query('INSERT INTO operators (brand, ext, name, user_id, since, till) VALUES ($1,$2,$3,$4,$5,$6)', args)
      : await c.query('UPDATE operators SET brand=$1, ext=$2, name=$3, user_id=$4, since=$5, till=$6 WHERE id=$7', [...args, id]);
    if (!res.rowCount) throw new UserError('Operator topilmadi', 'Оператор не найден');
  });
}
