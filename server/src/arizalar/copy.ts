// Перенос данных дашборда заявок в схему arizalar. Дашборд только читается: он продолжает работать, а копию можно снимать сколько угодно раз.
//   ARIZALAR_SOURCE_URL=postgres://… npm run arizalar:copy -w server                 — только показывает, сколько места на диске базы портала нужно
//   … -- --free=4000                                                                — проба: всё копируется, сверяется и отменяется; 4000 — свободно МБ на диске
//   … -- --free=4000 --apply                                                        — записать
//   … -- --free=4000 --apply --final                                                       — последняя копия: дальше основной портал, повторный запуск запрещён
// Копия заменяет прежнюю целиком и одной транзакцией; не сошлись числа — не меняется ничего.
import pg from 'pg';
import { config } from '../config.js';
import { MAX_BYTES, NAME, isJpeg, photos } from './photos.js';
import { createArizaPool, sslFor } from './pool.js';

type Remap = 'brand' | 'region' | 'manager' | 'user';
interface Table { name: string; /** колонки источника; [колонка источника, колонка портала, пересчёт id] — если отличаются */ cols: (string | [string, string, Remap])[]; skip?: string[] }
const T = (name: string, cols: string, extra: [string, string, Remap][] = [], skip: string[] = []): Table => ({ name, cols: [...cols.split(' '), ...extra], skip });

// порядок — по внешним ключам
const TABLES: Table[] = [
  T('filials', 'name', [['region_id', 'region_id', 'region']]),
  T('history', 'request_id day received deadline kind status filial creator closed delivery product model description', [['brand_id', 'brand_id', 'brand']]),
  T('imports', 'id day at user_login total incoming closed open written'),
  T('request_phones', 'request_id hash'),
  T('request_parts', 'id request_id name qty note status created_by created_at updated_at kind url status_at reason akt_status akt_reason akt_by akt_at akt_new', [['manager_id', 'user_id', 'manager']]),
  T('part_photos', 'id part_id file created_by created_at'),
  T('eta_requests', 'id request_id requested_by requested_at note status answered_by answered_at promised_date reply_note category reminded_at auto_reminded_at due_notified_at office_skip_at manager_skip_at', [['manager_id', 'user_id', 'manager']]),
  T('eta_comments', 'id eta_id login author body created_at'),
  T('eta_seen', 'eta_id login seen_at'),
  T('drafts', 'id created_at client_type brand product model kind status amo_profile amo_lead registered sold description converted request_id closed_at cancelled cancel_reason comments'),
  T('calls', 'brand uuid ext started talk outbound'),
  T('operators', 'id brand ext name since till', [['user_id', 'user_id', 'user']]),
  T('pbx_sync', 'brand synced_to'),
  T('feedback', 'id brand chat_id msg_id author points link body at removed approved'),
  T('yearly', 'id received closed kind product brand model filial broken'),
  T('leader', 'one uploaded_at', [], ['token']),   // ссылка руководителя секретная: у портала будет своя
  T('leader_requests', 'id received brand filial region uploaded_at'),
  T('leader_incoming', 'brand region day n uploaded_at'),
  T('audit', 'id at user_login action details'),
];
/** Не копируются: сеансы, пароли и push-подписки — свои у портала; игры в дашборде больше нет. Остальные переносятся отдельно, выше общего списка. */
const NOT_COPIED = ['sessions', 'push_keys', 'push_subscriptions', 'games', 'game_players', 'schema_migrations', 'sync_inbox', 'opinions'];   // opinions — мнения клиентов: их разносит мост в обе стороны
const BY_HAND = ['brands', 'regions', 'managers', 'users', 'user_brands'];
const BATCH = 5000;

/** Открытые заявки по региону и бренду, поступления по дням загрузки: одинаковый запрос к обеим базам, поэтому расхождение видно сразу. */
const CHECKS: Record<string, string> = {
  'открытые и закрытые по регионам, брендам и статусам': `WITH cur AS (SELECT DISTINCT ON (request_id) * FROM history ORDER BY request_id, day DESC)
     SELECT COALESCE(r.name,'') || '|' || b.name || '|' || c.status || '|' || count(*) || '|' || sum(c.received - date '2020-01-01') || '|' || sum(c.deadline - date '2020-01-01') AS x
       FROM cur c JOIN brands b ON b.id=c.brand_id JOIN filials f ON f.name=c.filial LEFT JOIN regions r ON r.id=f.region_id GROUP BY r.name,b.name,c.status`,
  'история по дням': `SELECT day || '|' || count(*) || '|' || count(DISTINCT status) || '|' || sum(length(description)) AS x FROM history GROUP BY day`,
  'загрузки': `SELECT id || '|' || day || '|' || total || '|' || incoming || '|' || closed || '|' || written || '|' || open AS x FROM imports`,
  'бренды': `SELECT name || '|' || active AS x FROM brands`,
};

/** Звонки — самая большая таблица, и меняется в ней только хвост: сравниваются с прежней копией, а не пишутся заново. */
const BY_DIFF = 'calls';

/** Свободное место на диске сервера Postgres из запроса не видно, а нехватка останавливает базу вместе с порталом. Поэтому место спрашивается у человека.
 *  Запас: новые строки рядом со старыми, временная таблица и журнал базы — вместе до четырёх размеров источника. */
export async function spaceNeeded(source: string): Promise<number> {
  const c = new pg.Client({ connectionString: source, ssl: sslFor(source), options: '-c default_transaction_read_only=on' });
  c.on('error', () => {});
  await c.connect();
  try {
    const { rows } = await c.query(`SELECT COALESCE(sum(pg_total_relation_size(c.oid)),0)::text AS n FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND c.relkind='r' AND c.relname = ANY($1)`, [[...TABLES.map((t) => t.name), ...BY_HAND]]);
    return Math.ceil(Number(rows[0].n) * 4 / 1048576) + 256;
  } finally { await c.end().catch(() => {}); }
}

/** Бренды, регионы и люди дашборда → портал. Возвращает соответствие номеров. */
export async function matchDirectories(src: pg.ClientBase, dst: pg.ClientBase, userBrands: boolean) {
  // бренды и регионы сходятся по названию: номера в базах разные
  const ids: Record<Remap, Map<string, number | null>> = { brand: new Map(), region: new Map(), manager: new Map(), user: new Map() };
  for (const b of (await src.query('SELECT id,name,active,logo,logo_at::text AS logo_at FROM brands ORDER BY id')).rows) {
    const found = (await dst.query('UPDATE brands SET name=$1,active=$2,logo=$3,logo_at=$4 WHERE lower(name)=lower($1) RETURNING id', [b.name, b.active, b.logo, b.logo_at])).rows[0]
      ?? (await dst.query('INSERT INTO brands(name,active,logo,logo_at) VALUES($1,$2,$3,$4) RETURNING id', [b.name, b.active, b.logo, b.logo_at])).rows[0];
    ids.brand.set(String(b.id), found.id);
  }
  for (const r of (await src.query('SELECT id,name,active FROM regions ORDER BY id')).rows) {
    const found = (await dst.query('INSERT INTO regions(name,active) VALUES($1,$2) ON CONFLICT (name) DO UPDATE SET active=$2 RETURNING id', [r.name, r.active])).rows[0];
    ids.region.set(String(r.id), found.id);
  }
  // люди: кто есть кто, решает администратор портала; здесь только обновляется список
  for (const m of (await src.query(`SELECT m.id,m.name,m.phone,m.active,ARRAY(SELECT r.name FROM regions r WHERE r.manager_id=m.id ORDER BY r.id) AS regions FROM managers m`)).rows) {
    const r = await dst.query(`INSERT INTO source_managers(name,phone,active,regions) VALUES($1,$2,$3,$4) ON CONFLICT (name) DO UPDATE SET phone=$2,active=$3,regions=$4 RETURNING user_id`, [m.name, m.phone, m.active, m.regions]);
    ids.manager.set(String(m.id), r.rows[0].user_id);
  }
  const brandsOf = userBrands ? `ARRAY(SELECT b.name FROM user_brands ub JOIN brands b ON b.id=ub.brand_id WHERE ub.user_id=u.id ORDER BY b.id)` : `'{}'::text[]`;
  for (const u of (await src.query(`SELECT u.id,u.login,u.role,u.active,m.name AS manager,${brandsOf} AS brands FROM users u LEFT JOIN managers m ON m.id=u.manager_id`)).rows) {
    const r = await dst.query(`INSERT INTO source_users(login,role,active,manager,brands) VALUES($1,$2,$3,$4,$5) ON CONFLICT (login) DO UPDATE SET role=$2,active=$3,manager=$4,brands=$5 RETURNING user_id`, [u.login, u.role, u.active, u.manager, u.brands]);
    ids.user.set(String(u.id), r.rows[0].user_id);
  }
  return ids;
}

/** Одинаковые подсчёты в обеих базах; расхождение — ошибка. */
export async function verify(src: pg.ClientBase, dst: pg.ClientBase, log: (s: string) => void = () => {}) {
  for (const [what, sql] of Object.entries(CHECKS)) {
    const read = async (c: pg.ClientBase) => (await c.query(sql)).rows.map((r) => String(r.x)).sort();
    const [a, b] = [await read(src), await read(dst)];
    const extra = what === 'бренды' ? b.filter((x) => a.includes(x)) : b;   // бренд, которого в дашборде нет, мог появиться в портале раньше
    const bad = a.find((x, i) => x !== extra[i]);
    if (bad !== undefined || a.length !== extra.length) throw new Error(`Сверка не сошлась (${what}): ${bad ?? 'лишние строки в портале'}`);
    log(`сверено: ${what}`);
  }
}

export interface CopyResult { day: string | null; rows: Record<string, number>; missing: string[]; unmatched: { managers: string[]; users: string[] }; applied: boolean }
export interface CopyOptions { source: string; target?: string; apply?: boolean; final?: boolean; /** источник старой версии: каких таблиц в нём может не быть */ allowMissing?: boolean; log?: (s: string) => void }

export async function copyFromDashboard({ source, target = config.databaseUrl, apply = false, final = false, allowMissing = false, log = () => {} }: CopyOptions): Promise<CopyResult> {
  if (final && !apply) throw new Error('--final работает только вместе с --apply');
  const pool = createArizaPool(target);
  const src = new pg.Client({ connectionString: source, ssl: sslFor(source), options: '-c default_transaction_read_only=on' });
  src.on('error', () => {});   // о разрыве сообщит сам запрос
  await src.connect();
  const dst = await pool.connect();
  try {
    // снимок: пока идёт копирование, дашборд может загружать новые данные
    await src.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
    await dst.query('BEGIN');
    await dst.query('SELECT pg_advisory_xact_lock(2)');   // тот же замок, что у загрузки файла
    if ((await dst.query('SELECT 1 FROM copy_runs WHERE final')).rowCount) throw new Error('Последняя копия уже сделана: основной теперь портал, повторное копирование стёрло бы его данные');
    if ((await dst.query(`SELECT 1 FROM public.settings WHERE key='ariza_bridge' AND value->>'on'='true'`)).rowCount) throw new Error('Включён мост с дашбордом: данные обновляются сами, копия стёрла бы записи портала. Последний обмен — ARIZALAR_BRIDGE=final');
    if ((await dst.query('SELECT 1 FROM imports LIMIT 1')).rowCount && !(await dst.query('SELECT 1 FROM copy_runs LIMIT 1')).rowCount) throw new Error('В портале уже есть заявки, загруженные не копированием');

    const have = new Map<string, string[]>((await src.query(
      `SELECT table_name AS t, array_agg(column_name::text) AS cols FROM information_schema.columns WHERE table_schema='public' GROUP BY 1`)).rows.map((r) => [r.t, r.cols]));
    const stranger = [...have.keys()].filter((t) => !TABLES.some((x) => x.name === t) && !NOT_COPIED.includes(t) && !BY_HAND.includes(t));
    if (stranger.length) throw new Error(`В дашборде есть таблицы, о которых перенос не знает: ${stranger.join(', ')}`);
    const missing = [...TABLES.map((t) => t.name), ...BY_HAND].filter((t) => !have.has(t));
    if (missing.length && !allowMissing) throw new Error(`В источнике нет таблиц: ${missing.join(', ')} (старая версия дашборда?)`);
    for (const t of TABLES) {
      if (!have.has(t.name)) continue;
      const known = [...t.cols.map((c) => (typeof c === 'string' ? c : c[0])), ...(t.skip ?? [])], cols = have.get(t.name)!;
      const diff = [...cols.filter((c) => !known.includes(c)).map((c) => `+${c}`), ...known.filter((c) => !cols.includes(c)).map((c) => `−${c}`)];
      if (diff.length) throw new Error(`Таблица ${t.name} изменилась: ${diff.join(', ')}`);
    }

    const ids = await matchDirectories(src, dst, have.has('user_brands'));

    // ссылка руководителя создана в портале: повторная копия не должна её отключить
    const link: string | null = (await dst.query('SELECT token FROM leader')).rows[0]?.token ?? null;
    await dst.query(`TRUNCATE ${TABLES.filter((t) => t.name !== BY_DIFF).map((t) => t.name).join(',')},eta_asks,eta_promises RESTART IDENTITY`);
    const rows: Record<string, number> = {};
    for (const t of TABLES) {
      if (missing.includes(t.name)) continue;
      const from = t.cols.map((c) => (typeof c === 'string' ? c : c[0])), to = t.cols.map((c) => (typeof c === 'string' ? c : c[1]));
      const remap = t.cols.map((c) => (typeof c === 'string' ? null : ids[c[2]]));
      const type = new Map<string, string>((await dst.query(`SELECT attname AS c, format_type(atttypid,atttypmod) AS t FROM pg_attribute WHERE attrelid=$1::regclass AND attnum>0`, [t.name])).rows.map((r) => [r.c, r.t]));
      // значения идут текстом и приводятся к типу колонки: так одинаково точно переносятся даты, время, bytea и jsonb
      const diff = t.name === BY_DIFF, into = diff ? 'pg_temp.fresh' : t.name;   // временная таблица не попадает в журнал базы
      if (diff) await dst.query(`CREATE TEMP TABLE fresh (LIKE ${t.name} INCLUDING INDEXES) ON COMMIT DROP`);
      const insert = `INSERT INTO ${into}(${to.join(',')}) SELECT ${to.map((c, i) => `x.c${i}::${type.get(c)}`).join(',')} FROM unnest(${to.map((_, i) => `$${i + 1}::text[]`).join(',')}) AS x(${to.map((_, i) => `c${i}`).join(',')})`;
      await src.query(`DECLARE cur NO SCROLL CURSOR FOR SELECT ${from.map((c, i) => `${c}::text AS c${i}`).join(',')} FROM public.${t.name}`);
      let n = 0;
      for (;;) {
        const part = (await src.query({ text: `FETCH ${BATCH} FROM cur`, rowMode: 'array' })).rows as (string | null)[][];
        if (!part.length) break;
        await dst.query(insert, from.map((_, i) => part.map((row) => {
          const v = row[i], m = remap[i];
          if (!m || v === null) return v;
          if (!m.has(v)) throw new Error(`${t.name}.${from[i]}: неизвестный id ${v}`);
          const id = m.get(v); return id == null ? null : String(id);
        })));
        n += part.length;
      }
      await src.query('CLOSE cur');
      if (diff && apply) {   // проба до основной таблицы не доходит: строки уже проверены типами и ключом временной
        await dst.query('ANALYZE pg_temp.fresh');
        await dst.query(`DELETE FROM ${t.name} o WHERE NOT EXISTS (SELECT 1 FROM pg_temp.fresh f WHERE f.brand=o.brand AND f.uuid=o.uuid AND f IS NOT DISTINCT FROM o)`);
        await dst.query(`INSERT INTO ${t.name}(${to.join(',')}) SELECT ${to.join(',')} FROM pg_temp.fresh ON CONFLICT DO NOTHING`);
      }
      const kept = Number((await dst.query(`SELECT count(*) AS n FROM ${diff && !apply ? into : t.name}`)).rows[0].n);
      if (kept !== n) throw new Error(`${t.name}: прочитано ${n}, записано ${kept}`);
      if (to.includes('id') && (await dst.query('SELECT pg_get_serial_sequence($1,$2) AS s', [t.name, 'id'])).rows[0].s)
        await dst.query(`SELECT setval(pg_get_serial_sequence('${t.name}','id'), GREATEST((SELECT max(id) FROM ${t.name}),1), (SELECT count(*)>0 FROM ${t.name}))`);
      rows[t.name] = n;
      log(`${t.name}: ${n}`);
    }

    if (link) await dst.query('INSERT INTO leader(one,token) VALUES(true,$1) ON CONFLICT (one) DO UPDATE SET token=$1', [link]);

    await verify(src, dst, log);

    const day = (await dst.query('SELECT max(day) AS d FROM imports')).rows[0].d as string | null;
    await dst.query('INSERT INTO copy_runs(source_day,rows,final) VALUES($1,$2,$3)', [day, JSON.stringify(rows), final]);
    const unmatched = {
      managers: (await dst.query('SELECT name FROM source_managers WHERE active AND user_id IS NULL ORDER BY name')).rows.map((r) => r.name as string),
      users: (await dst.query('SELECT login FROM source_users WHERE active AND user_id IS NULL ORDER BY login')).rows.map((r) => r.login as string),
    };
    await dst.query(apply ? 'COMMIT' : 'ROLLBACK');
    return { day, rows, missing, unmatched, applied: apply };
  } catch (e) {
    await dst.query('ROLLBACK').catch(() => {});
    throw e;
  } finally {
    dst.release();
    await src.end().catch(() => {});
    await pool.end();
  }
}

/** Файлы фото запчастей: дашборд отдаёт их по случайному имени без входа, поэтому достаточно его адреса. Уже скачанные пропускаются, повторный запуск докачивает остальное. */
export async function copyPhotos({ from, target = config.databaseUrl, get = fetch, only, log = () => {} }: { from: string; target?: string; get?: typeof fetch; /** без списка — все фото из базы */ only?: string[]; log?: (s: string) => void }): Promise<{ saved: number; kept: number; failed: string[] }> {
  const pool = createArizaPool(target), out = { saved: 0, kept: 0, failed: [] as string[] };
  try {
    const names = (only ?? (await pool.query('SELECT file FROM part_photos ORDER BY id')).rows.map((r) => r.file as string)).filter((n) => NAME.test(n));
    const one = async (name: string) => {
      if (await photos.read(name)) { out.kept++; return; }
      try {
        const r = await get(new URL(`/foto/${name}`, from), { signal: AbortSignal.timeout(20_000), redirect: 'error' });
        const buf = r.ok ? Buffer.from(await r.arrayBuffer()) : null;
        if (!buf || buf.length > MAX_BYTES || !isJpeg(buf)) throw new Error(String(r.status));
        await photos.restore(name, buf); out.saved++;
      } catch { out.failed.push(name); }
    };
    const queue = [...names];
    await Promise.all(Array.from({ length: 4 }, async () => { for (let n = queue.shift(); n; n = queue.shift()) await one(n); }));
    log(`фото: скачано ${out.saved}, уже были ${out.kept}, не удалось ${out.failed.length}`);
    return out;
  } finally { await pool.end(); }
}

if (process.argv[1] && /arizalar[\\/]copy\.(ts|js)$/.test(process.argv[1])) {
  const source = process.env.ARIZALAR_SOURCE_URL, site = process.env.ARIZALAR_PHOTOS_URL, has = (f: string) => process.argv.includes(f), log = (s: string) => console.log('[копия]', s);
  if (has('--photos')) {   // только файлы фото, база не меняется
    if (!site) { console.error('Задайте ARIZALAR_PHOTOS_URL — адрес сайта дашборда'); process.exit(1); }
    const r = await copyPhotos({ from: site, log }).catch((e) => { console.error('Фото не скопированы:', e.message); process.exit(1); });
    process.exit(r.failed.length ? 1 : 0);
  }
  if (!source) { console.error('Задайте ARIZALAR_SOURCE_URL — адрес базы дашборда (она только читается)'); process.exit(1); }
  const need = await spaceNeeded(source).catch((e) => { console.error('База дашборда недоступна:', e.message); process.exit(1); });
  const free = Number(process.argv.find((a) => a.startsWith('--free='))?.slice(7));
  if (!(free >= need)) {
    console.error(`Копии нужно около ${need} МБ свободного места на диске базы портала${free ? `, а указано ${free}` : ''}. Ничего не записано.\nПосмотрите свободное место (Railway → Postgres портала → Volume) и укажите его в мегабайтах: --free=…`);
    process.exit(1);
  }
  copyFromDashboard({ source, apply: has('--apply'), final: has('--final'), allowMissing: has('--allow-missing'), log })
    .then((r) => {
      console.log(`Данные на ${r.day ?? '—'}. ${r.applied ? 'Записано.' : 'Проба: ничего не записано, для записи добавьте --apply.'}`);
      console.log(`Не сопоставлены с портальными сотрудниками: менеджеры ${r.unmatched.managers.length}, логины ${r.unmatched.users.length}`);
    })
    .catch((e) => { console.error('Копирование отменено:', e.message); process.exit(1); });
}
