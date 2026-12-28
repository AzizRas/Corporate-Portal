// Мост между дашбордом заявок и порталом на время перехода: сотрудники работают в обоих, данные одинаковые.
//   ARIZALAR_BRIDGE=1      — мост включён; нужны ARIZALAR_SOURCE_URL (база дашборда) и ARIZALAR_PHOTOS_URL (его сайт)
//   ARIZALAR_BRIDGE=final  — последний обмен, после него портал сам по себе: DCRM и АТС он опрашивает сам, дашборд можно выключать. Обратно нельзя.
// Заявки, звонки, справочники и отчёты ведёт дашборд, сюда они приходят. Запросы срока, запчасти, фото, статусы АКТ и мнения клиентов — в обе стороны.
// Сторона, где строку изменили, узнаётся по bridge_base. Изменили обе за одни и те же секунды — остаётся вариант дашборда.
// Номера не пересекаются: дашборд выдаёт нечётные, портал чётные (в дашборде — миграция 046).
import pg from 'pg';
import { config } from '../config.js';
import { guardPool } from '../db.js';
import { liveBus } from '../live.js';
import { getSetting, setSetting } from '../settings.js';
import { copyPhotos, matchDirectories, verify } from './copy.js';
import { fromBridge, type BridgeEvent } from './bridge-notices.js';
import { photos } from './photos.js';
import { sslFor } from './pool.js';

type Db = pg.ClientBase;
type Row = Record<string, string | null>;
type Kind = 'text' | 'person' | 'manager';
interface Col { d: string; p: string; kind: Kind }
interface Shared { name: string; cols: Col[]; parent?: { col: string; table: string } }

const shared = (name: string, cols: string, people: string, manager = false, parent?: Shared['parent']): Shared => ({ name, parent, cols: [
  ...cols.split(' ').map((c): Col => ({ d: c, p: c, kind: 'text' })), ...people.split(' ').map((c): Col => ({ d: c, p: c, kind: 'person' })), ...(manager ? [{ d: 'manager_id', p: 'user_id', kind: 'manager' } as Col] : []),
] });
// auto_reminded_at и due_notified_at не передаются: каждая сторона напоминает своим подписчикам
const SHARED: Shared[] = [
  shared('request_parts', 'request_id name qty note status created_at updated_at kind url status_at reason akt_status akt_reason akt_at akt_new', 'created_by akt_by', true),
  shared('part_photos', 'part_id file created_at', 'created_by', false, { col: 'part_id', table: 'request_parts' }),
  shared('eta_requests', 'request_id requested_at note status answered_at promised_date reply_note category reminded_at office_skip_at manager_skip_at', 'requested_by answered_by', true),
  shared('eta_comments', 'eta_id author body created_at', 'login', false, { col: 'eta_id', table: 'eta_requests' }),
];
/** Мнения клиентов о закрытых заявках: в дашборде таблица появилась позже (его миграция 047). Пока её там нет, остальной обмен идёт без неё. */
const OPINIONS = shared('opinions', 'request_id happy note at reply replied_at', 'login replied_by');
/** На первом обмене портал — копия дашборда, и лишнее в нём удаляется. Мнения не копировались: свои остаются. */
const copied = (t: Shared) => t !== OPINIONS;
/** Больше удалений в дашборде за один проход не бывает: значит, данные портала пропали, и повторять это в дашборде нельзя. */
const MAX_DELETES = 100;
const FULL_MS = 600_000, DRAFTS_MS = 60_000, STATUS_MS = 20_000;

interface State { on: boolean; at: string | null; error: string | null; /** с этого номера записи журнала портала — его собственные */ auditFrom: number }
export const BRIDGE_KEY = 'ariza_bridge';
export const bridgeMode = (env = process.env): 'off' | 'on' | 'final' => (env.ARIZALAR_BRIDGE === 'final' ? 'final' : env.ARIZALAR_BRIDGE === '1' ? 'on' : 'off');

/* ---------- таблицы, которые ведёт дашборд ---------- */
interface Mirror { name: string; keys: string[]; cols: string[]; /** чем заменить колонку при чтении и записи: номера брендов в базах разные */ map?: Record<string, { read: string; write: (x: string) => string }> }
const mirror = (name: string, keys: string, cols: string, map?: Mirror['map']): Mirror => ({ name, keys: keys.split(' '), cols: cols ? cols.split(' ') : [], map });
const HISTORY = mirror('history', 'request_id day', 'received deadline kind status filial creator closed delivery product model description brand_id',
  { brand_id: { read: '(SELECT lower(b.name) FROM brands b WHERE b.id=t.brand_id)', write: (x) => `(SELECT b.id FROM brands b WHERE lower(b.name)=${x})` } });
const IMPORTS = mirror('imports', 'id', 'day at user_login total incoming closed open written'), PHONES = mirror('request_phones', 'request_id hash', '');
const CALLS = mirror('calls', 'brand uuid', 'ext started talk outbound'), PBX = mirror('pbx_sync', 'brand', 'synced_to');
const DRAFTS = mirror('drafts', 'id', 'created_at client_type brand product model kind status amo_profile amo_lead registered sold description converted request_id closed_at cancelled cancel_reason comments');
const REPORTS = [
  mirror('feedback', 'id', 'brand chat_id msg_id author points link body at removed approved'), mirror('yearly', 'id', 'received closed kind product brand model filial broken'),
  mirror('leader_requests', 'brand id', 'received filial region uploaded_at'), mirror('leader_incoming', 'brand region day', 'n uploaded_at'),
];

const typeCache = new Map<string, Map<string, string>>();
async function typesOf(p: Db, table: string) {
  if (!typeCache.has(table)) typeCache.set(table, new Map((await p.query('SELECT attname AS c, format_type(atttypid,atttypmod) AS t FROM pg_attribute WHERE attrelid=$1::regclass AND attnum>0 AND NOT attisdropped', [`arizalar.${table}`])).rows.map((r) => [r.c, r.t])));
  return typeCache.get(table)!;
}

/** Приводит таблицу портала к таблице дашборда: сравниваются ключи и суммы строк, пишется только разница. */
export async function mirrorTable(d: Db, p: Db, t: Mirror, where = ''): Promise<number> {
  const type = await typesOf(p, t.name), read = (c: string) => `${t.map?.[c]?.read ?? `t.${c}`}::text`, all = [...t.keys, ...t.cols];
  const list = `SELECT ${t.keys.map((k) => `t.${k}::text`).join(',')}, md5(ROW(${all.map(read).join(',')})::text) FROM ${t.name} t ${where && `WHERE ${where}`}`;
  const load = async (c: Db) => new Map((await c.query({ text: list, rowMode: 'array' })).rows.map((r: string[]) => [JSON.stringify(r.slice(0, -1)), r.at(-1)!]));
  const [from, to] = [await load(d), await load(p)];
  const fresh = [...from].filter(([k, h]) => to.get(k) !== h).map(([k]) => JSON.parse(k) as string[]), gone = [...to.keys()].filter((k) => !from.has(k)).map((k) => JSON.parse(k) as string[]);
  const keyed = (rows: string[][]) => t.keys.map((_, i) => rows.map((r) => r[i])), match = `(${t.keys.map((k) => `t.${k}`).join(',')}) IN (SELECT ${t.keys.map((k, i) => `x.k${i}::${type.get(k)}`).join(',')} FROM unnest(${t.keys.map((_, i) => `$${i + 1}::text[]`).join(',')}) AS x(${t.keys.map((_, i) => `k${i}`).join(',')}))`;
  if (gone.length) await p.query(`DELETE FROM ${t.name} t WHERE ${match}`, keyed(gone));
  for (let i = 0; i < fresh.length; i += 2000) {
    const rows = (await d.query({ text: `SELECT ${all.map(read).join(',')} FROM ${t.name} t WHERE ${match}`, values: keyed(fresh.slice(i, i + 2000)), rowMode: 'array' })).rows as (string | null)[][];
    await p.query(`INSERT INTO ${t.name}(${all.join(',')}) SELECT ${all.map((c, n) => t.map?.[c]?.write(`x.c${n}`) ?? `x.c${n}::${type.get(c)}`).join(',')} FROM unnest(${all.map((_, n) => `$${n + 1}::text[]`).join(',')}) AS x(${all.map((_, n) => `c${n}`).join(',')})
      ON CONFLICT (${t.keys.join(',')}) DO ${t.cols.length ? `UPDATE SET ${t.cols.map((c) => `${c}=excluded.${c}`).join(',')}` : 'NOTHING'}`, all.map((_, n) => rows.map((r) => r[n])));
  }
  return fresh.length + gone.length;
}

async function directories(d: Db, p: Db) {
  await matchDirectories(d, p, true);
  const f = (await d.query('SELECT f.name, r.name AS region FROM filials f LEFT JOIN regions r ON r.id=f.region_id')).rows;
  await p.query(`INSERT INTO filials(name,region_id) SELECT x.n,(SELECT r.id FROM regions r WHERE r.name=x.r) FROM unnest($1::text[],$2::text[]) AS x(n,r)
    ON CONFLICT (name) DO UPDATE SET region_id=excluded.region_id WHERE filials.region_id IS DISTINCT FROM excluded.region_id`, [f.map((r) => r.name), f.map((r) => r.region)]);
}
async function reports(d: Db, p: Db) {
  const o = (await d.query('SELECT o.id,o.brand,o.ext,o.name,u.login,o.since::text AS since,o.till::text AS till FROM operators o LEFT JOIN users u ON u.id=o.user_id')).rows, col = (k: string) => o.map((r) => r[k]);
  await p.query('DELETE FROM operators WHERE NOT id=ANY($1::int[])', [col('id')]);
  await p.query(`INSERT INTO operators(id,brand,ext,name,user_id,since,till) SELECT x.id,x.brand,x.ext,x.name,(SELECT s.user_id FROM source_users s WHERE s.login=x.login),x.since,x.till
    FROM unnest($1::int[],$2::text[],$3::text[],$4::text[],$5::text[],$6::date[],$7::date[]) AS x(id,brand,ext,name,login,since,till)
    ON CONFLICT (id) DO UPDATE SET brand=excluded.brand,ext=excluded.ext,name=excluded.name,user_id=excluded.user_id,since=excluded.since,till=excluded.till`, ['id', 'brand', 'ext', 'name', 'login', 'since', 'till'].map(col));
  for (const t of REPORTS) await mirrorTable(d, p, t);
  const at = (await d.query('SELECT uploaded_at::text AS at FROM leader')).rows[0]?.at ?? null;   // ссылка руководителя у портала своя
  await p.query('INSERT INTO leader(one,uploaded_at) VALUES(true,$1) ON CONFLICT (one) DO UPDATE SET uploaded_at=excluded.uploaded_at', [at]);
}

/* ---------- кто есть кто ---------- */
interface People { login: (user: string) => string | null; manager: (user: string) => string | null; user: (manager: string) => string | null; name: (user: string) => string }
async function people(d: Db, p: Db): Promise<People> {
  const managers = (await d.query('SELECT id::text AS id,name FROM managers')).rows, idOf = new Map(managers.map((m) => [m.name, m.id])), nameOf = new Map(managers.map((m) => [m.id, m.name]));
  const known = new Set((await d.query('SELECT login FROM users')).rows.map((r) => r.login));
  const sm = (await p.query('SELECT name,user_id::text AS u FROM source_managers WHERE user_id IS NOT NULL ORDER BY active DESC,name')).rows;
  // у человека может быть несколько логинов: сначала действующий с той же ролью, что в портале
  const su = (await p.query(`SELECT s.login,s.manager,COALESCE(s.user_id,m.user_id)::text AS u FROM source_users s LEFT JOIN source_managers m ON m.name=s.manager
    LEFT JOIN access a ON a.user_id=COALESCE(s.user_id,m.user_id) WHERE COALESCE(s.user_id,m.user_id) IS NOT NULL ORDER BY s.active DESC,(a.role IS NOT DISTINCT FROM s.role) DESC,(s.user_id IS NOT NULL) DESC,s.login`)).rows;
  const names = new Map((await p.query('SELECT id::text AS id,name FROM public.users')).rows.map((r) => [r.id, r.name as string]));
  return {
    login: (u) => su.find((s) => s.u === u && known.has(s.login))?.login ?? null,
    manager: (u) => idOf.get(sm.find((m) => m.u === u && idOf.has(m.name))?.name ?? su.find((s) => s.u === u && idOf.has(s.manager))?.manager) ?? null,
    user: (m) => sm.find((s) => s.name === nameOf.get(m))?.u ?? null,
    name: (u) => names.get(u) ?? `#${u}`,
  };
}
const toPortal = (c: Col, v: string | null, w: People) => (v === null || c.kind !== 'manager' ? v : w.user(v));
/** Кого в дашборде нет, записывается по имени: запись видна, хотя логином не станет. */
const toDashboard = (c: Col, v: string | null, w: People) => {
  if (v === null || c.kind === 'text') return v;
  if (c.kind === 'manager') return w.manager(v);
  const id = /^#(\d+)$/.exec(v)?.[1];
  return id ? w.login(id) ?? w.name(id) : v;
};

/* ---------- запросы срока, запчасти, фото, АКТ: в обе стороны ---------- */
interface Change { id: string; set: [Col, string | null][]; was: Row }
interface Plan { t: Shared; insD: [string, Row][]; insP: [string, Row][]; updD: Change[]; updP: Change[]; delD: string[]; delP: string[]; base: Map<string, { d: Row; p: Row }>; drop: string[]; gone: Map<string, Row> }
const readRows = async (c: Db, t: Shared, side: 'd' | 'p') => new Map<string, Row>((await c.query(`SELECT id::text AS id,${t.cols.map((x) => `${x[side]}::text AS ${x.d}`).join(',')} FROM ${t.name}`)).rows.map(({ id, ...r }) => [id, r]));

/** Что изменить на каждой стороне. Строки хранятся под именами колонок дашборда. first — первый обмен: портал был копией, верен дашборд. */
export function planTable(t: Shared, D: Map<string, Row>, P: Map<string, Row>, B: Map<string, { d: Row; p: Row }>, w: People, first: boolean): Plan {
  const plan: Plan = { t, insD: [], insP: [], updD: [], updP: [], delD: [], delP: [], base: new Map(), drop: [], gone: new Map() };
  for (const id of new Set([...D.keys(), ...P.keys(), ...B.keys()])) {
    const d = D.get(id), p = P.get(id), b = B.get(id);
    if (d && p) {
      const setD: Change['set'] = [], setP: Change['set'] = [];
      let clash = false;
      for (const c of t.cols) {
        const dv = d[c.d], pv = p[c.d], want = toPortal(c, dv, w), same = want === pv || toDashboard(c, pv, w) === dv;
        const dNew = !b || dv !== b.d[c.d], pNew = b ? pv !== b.p[c.d] : false;
        if (same) continue;
        if (dNew && pNew) clash = true;
        if (dNew) setP.push([c, want]);
        else if (pNew && c.kind === 'manager' && pv === null) continue;   // сотрудника удалили из портала: в дашборде менеджер остаётся
        else if (pNew) setD.push([c, toDashboard(c, pv, w)]);
        else if (c.kind === 'manager' && pv === null) setP.push([c, want]);   // менеджера сопоставили уже после обмена
      }
      // одну строку изменили обе стороны: половина от одного и половина от другого хуже, чем вариант дашборда целиком
      if (clash) for (const [c] of setD.splice(0)) setP.push([c, toPortal(c, d[c.d], w)]);
      const nd = { ...d }, np = { ...p };
      for (const [c, v] of setD) nd[c.d] = v;
      for (const [c, v] of setP) np[c.d] = v;
      if (setD.length) plan.updD.push({ id, set: setD, was: d });
      if (setP.length) plan.updP.push({ id, set: setP, was: p });
      if (!b || t.cols.some((c) => nd[c.d] !== b.d[c.d] || np[c.d] !== b.p[c.d])) plan.base.set(id, { d: nd, p: np });
    } else if (d) {
      if (b && !first) { plan.delD.push(id); plan.drop.push(id); plan.gone.set(id, d); }
      else { const r = Object.fromEntries(t.cols.map((c) => [c.d, toPortal(c, d[c.d], w)])); plan.insP.push([id, r]); plan.base.set(id, { d, p: r }); }
    } else if (p) {
      if (b || first) { plan.delP.push(id); plan.drop.push(id); plan.gone.set(id, p); }
      else { const r = Object.fromEntries(t.cols.map((c) => [c.d, toDashboard(c, p[c.d], w)])); plan.insD.push([id, r]); plan.base.set(id, { d: r, p }); }
    } else plan.drop.push(id);
  }
  return plan;
}

async function applyRows(c: Db, t: Shared, side: 'd' | 'p', types: Map<string, string>, upd: Change[], ins: [string, Row][]): Promise<Set<string>> {
  const missed = new Set<string>(), cast = (x: Col, n: number) => `$${n}::${types.get(x.p)}`;
  for (const u of upd) {
    // если строку успели изменить после чтения, запись пропускается: её разберёт следующий проход
    const n = u.set.length, r = await c.query(`UPDATE ${t.name} SET ${u.set.map(([x], i) => `${x[side]}=${cast(x, i + 2)}`).join(',')} WHERE id=$1::int AND ${u.set.map(([x], i) => `${x[side]} IS NOT DISTINCT FROM ${cast(x, i + 2 + n)}`).join(' AND ')}`,
      [u.id, ...u.set.map(([, v]) => v), ...u.set.map(([x]) => u.was[x.d])]);
    if (!r.rowCount) missed.add(u.id);
  }
  for (let i = 0; i < ins.length; i += 1000) {
    const part = ins.slice(i, i + 1000);
    await c.query(`INSERT INTO ${t.name}(id,${t.cols.map((x) => x[side]).join(',')}) SELECT x.id::int,${t.cols.map((x, n) => `x.c${n}::${types.get(x.p)}`).join(',')} FROM unnest($1::text[],${t.cols.map((_, n) => `$${n + 2}::text[]`).join(',')}) AS x(id,${t.cols.map((_, n) => `c${n}`).join(',')})`,
      [part.map(([id]) => id), ...t.cols.map((x) => part.map(([, r]) => r[x.d]))]);
  }
  return missed;
}

/** О чём сообщить людям на той стороне, куда пришли изменения. */
export function eventsOf(plans: Plan[], side: 'd' | 'p'): BridgeEvent[] {
  const out: BridgeEvent[] = [], quiet = { eta: new Set<number>(), parts: new Set<number>() }, akt: number[] = [], fix: number[] = [];
  for (const pl of plans) {
    const ins = side === 'd' ? pl.insD : pl.insP, upd = side === 'd' ? pl.updD : pl.updP, del = side === 'd' ? pl.delD : pl.delP;
    if (pl.t.name === 'eta_requests') {
      for (const [id, r] of ins) out.push({ kind: r.status === 'pending' ? 'asked' : 'answered', refs: [Number(id)] });
      for (const u of upd) {
        const has = (c: string) => u.set.find(([x]) => x.d === c)?.[1];
        // новая дата вместо нарушенной: статус тот же, меняется только обещанный день
        if (has('status') === 'answered' || has('promised_date')) out.push({ kind: 'answered', refs: [Number(u.id)] }); else if (has('reminded_at')) out.push({ kind: 'remind', refs: [Number(u.id)] }); else quiet.eta.add(Number(u.id));
      }
    } else if (pl.t.name === 'eta_comments') for (const [id] of ins) out.push({ kind: 'comment', refs: [Number(id)] });
    else if (pl.t.name === 'request_parts') {
      for (const [id] of ins) quiet.parts.add(Number(id));
      for (const u of upd) { const s = u.set.find(([x]) => x.d === 'akt_status'); if (s?.[1] === 'cancelled') akt.push(Number(u.id)); else if (s?.[1] === '' && u.was.akt_status === 'cancelled') fix.push(Number(u.id)); else quiet.parts.add(Number(u.id)); }
    } else if (pl.t.name === 'opinions') {
      const calm: number[] = [];
      for (const [id, r] of ins) if (r.happy === 'false' && !r.replied_at) out.push({ kind: 'unhappy', refs: [Number(id)] }); else calm.push(Number(id));
      for (const u of upd) {
        const has = (c: string) => u.set.find(([x]) => x.d === c)?.[1];
        if (has('replied_at')) out.push({ kind: 'unhappy_reply', refs: [Number(u.id)] }); else if (has('happy') === 'false') out.push({ kind: 'unhappy', refs: [Number(u.id)] }); else calm.push(Number(u.id));
      }
      if (calm.length) out.push({ kind: 'opinion', refs: calm });
    } else {
      for (const [, r] of ins) { out.push({ kind: 'photo', refs: [], file: r.file! }); quiet.parts.add(Number(r.part_id)); }
      for (const id of del) { const r = pl.gone.get(id)!; out.push({ kind: 'unphoto', refs: [], file: r.file! }); quiet.parts.add(Number(r.part_id)); }
    }
  }
  if (akt.length) out.push({ kind: 'akt', refs: akt });
  if (fix.length) out.push({ kind: 'fix', refs: fix });
  if (quiet.eta.size) out.push({ kind: 'eta', refs: [...quiet.eta] });
  if (quiet.parts.size) out.push({ kind: 'parts', refs: [...quiet.parts] });
  return out;
}

/* ---------- сам мост ---------- */
export interface BridgeOptions { source: string; site?: string; target?: string; notify?: (e: BridgeEvent[]) => Promise<unknown>; get?: typeof fetch }
const poolFor = (url: string, name: string, options: string) => guardPool(new pg.Pool({ connectionString: url, ssl: sslFor(url), max: 2, connectionTimeoutMillis: 10_000, options: `${options} -c timezone=UTC -c jit=off -c statement_timeout=120000` }), name);

export class Bridge {
  private d: pg.Pool; private p: pg.Pool;
  private boot = true; private fullAt = 0; private draftsAt = 0; private statusAt = 0;
  private sign: Record<string, string> = {}; private seen = { d: '-infinity', p: '-infinity' }; private audit = { d: 0, p: 0 };
  private photosLeft = new Set<string>();
  private tables = SHARED;
  private get sequences() { return [...this.tables.map((t) => t.name), 'audit']; }
  constructor(private o: BridgeOptions) {
    this.d = poolFor(o.source, 'дашборд', ''); this.p = poolFor(o.target ?? config.databaseUrl, 'мост заявок', '-c search_path=arizalar');
  }
  close = async () => { await this.d.end(); await this.p.end(); };

  /** Один проход; при ошибке в одной части остальные всё равно выполняются. Возвращает, было ли что менять. */
  async run(final = false): Promise<boolean> {
    let state = await getSetting<State>(BRIDGE_KEY, { on: false, at: null, error: null, auditFrom: 0 });
    const errors: string[] = [];
    let busy = false;
    const step = async (what: string, fn: () => Promise<unknown>) => { try { if (await fn()) busy = true; } catch (e) { errors.push(`${what}: ${(e as Error).message}`); } };
    try {
      await this.ready(state);
      const full = this.boot || final || Date.now() - this.fullAt > FULL_MS;
      const s = await this.signs();
      await step('заявки', () => this.lead(s, full));
      if (!state.on) {
        if (errors.length) throw new Error(errors.join('; '));
        state = { ...state, auditFrom: await this.start() };
        await this.share(true);
        state.on = true; await setSetting(BRIDGE_KEY, state);
        console.log('[ariza_bridge] мост включён: дашборд и портал работают вместе');
      } else await step('запросы срока и запчасти', () => this.share(false));
      await step('прочитанное', () => this.reads());
      await step('журнал', () => this.log(state.auditFrom));
      await step('номера', () => this.numbers());
      if (!errors.length) { this.boot = false; if (full) this.fullAt = Date.now(); }
    } catch (e) { if (!errors.length) errors.push((e as Error).message); }
    void this.photosIn();
    const error = errors.join('; ') || null;
    if (error && error !== state.error) console.error('[ariza_bridge]', error);
    if (error !== state.error || Date.now() - this.statusAt > STATUS_MS) {
      const at = error ? state.at : new Date().toISOString();
      await setSetting(BRIDGE_KEY, { ...state, at, error }); this.statusAt = Date.now();
      // страницы заявок показывают эту строку: время — последнее обновление заявок дашбордом
      const load = (await this.p.query(`SELECT max(at) AS at FROM imports`)).rows[0].at;
      await setSetting('ariza_dcrm', { at: load ? new Date(load).toISOString() : null, error: error ? { ru: 'Нет обмена с дашбордом заявок', uz: 'Arizalar dashboardi bilan almashinuv yo‘q' } : null });
    }
    if (error) throw new Error(error);
    return busy;
  }

  /** Последний обмен: повторяется, пока обе стороны не совпадут, затем портал становится основным. */
  async finish(): Promise<void> {
    for (let i = 0; ; i++) { if (!(await this.run(true))) break; if (i === 20) throw new Error('дашборд всё время меняется: остановите работу в нём и повторите'); }
    this.photosAt = 0; await this.photosIn();   // чего нет и в дашборде, перехода не задерживает: причина уже в журнале
    await this.p.query(`INSERT INTO copy_runs(source_day,rows,final) SELECT max(day),'{}',true FROM imports`);
    await setSetting(BRIDGE_KEY, { ...(await getSetting<State>(BRIDGE_KEY, { on: false, at: null, error: null, auditFrom: 0 })), on: false });
    await setSetting('ariza_dcrm', { at: null, error: null });
    liveBus.emit('ariza', { kind: 'data', manager: null, to: [] });
    console.log('[ariza_bridge] последний обмен сделан: основной теперь портал');
  }

  private async ready(state: State) {
    this.tables = (await this.d.query(`SELECT to_regclass('public.opinions') IS NOT NULL AS ok`)).rows[0].ok ? [...SHARED, OPINIONS] : SHARED;
    const d = (await this.d.query(`SELECT to_regclass('public.sync_inbox') IS NOT NULL AS inbox,(SELECT count(*)::int FROM pg_sequences WHERE schemaname='public' AND increment_by=2 AND sequencename=ANY($1)) AS odd`, [this.sequences.map((s) => `${s}_id_seq`)])).rows[0];
    if (!d.inbox || d.odd !== this.sequences.length) throw new Error('дашборд старой версии: нужна его миграция 046');
    const p = (await this.p.query('SELECT EXISTS(SELECT 1 FROM copy_runs) AS copied,EXISTS(SELECT 1 FROM copy_runs WHERE final) AS final,EXISTS(SELECT 1 FROM imports) AS filled')).rows[0];
    if (p.final) throw new Error('последний обмен уже сделан, основной — портал');
    if (!p.copied) {
      if (p.filled) throw new Error('в портале уже есть заявки, загруженные не копированием');
      await this.p.query(`INSERT INTO copy_runs(rows,final) VALUES('{}',false)`);
    }
    if (state.on && !(await this.p.query('SELECT 1 FROM bridge_base LIMIT 1')).rowCount && (await this.d.query('SELECT 1 FROM eta_requests UNION ALL SELECT 1 FROM request_parts LIMIT 1')).rowCount) throw new Error('пропала таблица согласованных строк bridge_base');
  }

  /** Дешёвые признаки того, что в дашборде что-то загрузили или настроили. */
  private async signs() {
    return (await this.d.query(`SELECT (SELECT max(id) FROM imports)::text AS imports, (SELECT string_agg(brand||synced_to::text,',' ORDER BY brand) FROM pbx_sync) AS pbx,
      (SELECT max(id) FROM audit WHERE action NOT IN ('Muddat so‘rovi','Zapchast'))::text AS setup`)).rows[0] as Record<string, string>;
  }
  private async both<T>(fn: (d: Db, p: Db) => Promise<T>): Promise<T> {
    const d = await this.d.connect();
    try {
      const p = await this.p.connect();
      try {
        await d.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY'); await p.query('BEGIN');
        const out = await fn(d, p);
        await p.query('COMMIT'); return out;
      } catch (e) { await p.query('ROLLBACK').catch(() => {}); throw e; } finally { p.release(); await d.query('ROLLBACK').catch(() => {}); }
    } finally { d.release(); }
  }

  /** То, что ведёт дашборд. */
  private async lead(s: Record<string, string>, full: boolean): Promise<boolean> {
    const news = (k: string) => full || this.sign[k] !== s[k], loads = news('imports'), setup = news('setup'), pbx = news('pbx');
    let data = 0, calls = 0;
    if (loads || setup) {
      await this.both(async (d, p) => {
        await directories(d, p);
        for (const t of [HISTORY, PHONES, IMPORTS]) data += await mirrorTable(d, p, t);
        if (setup) await reports(d, p);
        await verify(d, p);
        for (const t of ['imports', 'feedback', 'operators']) await p.query(`SELECT setval(pg_get_serial_sequence('${t}','id'), GREATEST((SELECT max(id) FROM ${t}),1))`);
      });
      if (setup) data++;
    }
    if (pbx) await this.both(async (d, p) => { calls = await mirrorTable(d, p, CALLS, full ? '' : `t.started > now() - interval '3 days'`); await mirrorTable(d, p, PBX); });
    if (loads || Date.now() - this.draftsAt > DRAFTS_MS) { await this.both((d, p) => mirrorTable(d, p, DRAFTS)); this.draftsAt = Date.now(); }
    this.sign = { ...this.sign, ...s };
    if (data) liveBus.emit('ariza', { kind: 'data', manager: null, to: [] });
    if (calls) liveBus.emit('ariza', { kind: 'calls', manager: null, to: [] });
    return data + calls > (setup ? 1 : 0);
  }

  /** Первое включение: дальше портал выдаёт чётные номера, больше всех нынешних. */
  private async start(): Promise<number> {
    let audit = 0;
    for (const t of this.sequences) {
      const max = async (c: pg.Pool) => Number((await c.query(`SELECT GREATEST((SELECT max(id) FROM ${t}),(SELECT last_value FROM ${t}_id_seq)) AS n`)).rows[0].n);
      const top = Math.max(await max(this.d), await max(this.p)), next = top + 2 - (top % 2);
      await this.p.query(`ALTER SEQUENCE ${t}_id_seq INCREMENT BY 2 RESTART WITH ${next}`);
      if (t === 'audit') audit = next;
    }
    return audit;
  }

  private async share(first: boolean): Promise<boolean> {
    const mark = (extra = '') => `SELECT ${this.tables.map((t) => `(SELECT count(*)||':'||COALESCE(sum(hashtextextended(t::text,0)::numeric),0) FROM ${t.name} t)`).join(`||'|'||`)}${extra} AS x`;
    const now = `${(await this.d.query(mark())).rows[0].x} ${(await this.p.query(mark(`||COALESCE((SELECT string_agg(name||user_id,',' ORDER BY name) FROM source_managers WHERE user_id IS NOT NULL),'')`))).rows[0].x}`;
    if (!first && this.sign.shared === now) return false;

    const plans = await this.both(async (d, p) => {
      const w = await people(d, p), out: Plan[] = [];
      for (const t of this.tables) {
        const base = new Map((await p.query('SELECT id::text AS id,d,p FROM bridge_base WHERE tbl=$1', [t.name])).rows.map((r) => [r.id, { d: r.d as Row, p: r.p as Row }]));
        out.push(planTable(t, await readRows(d, t, 'd'), await readRows(p, t, 'p'), first && copied(t) ? new Map() : base, w, first && copied(t)));
      }
      return out;
    });
    const of = (name: string) => plans.find((x) => x.t.name === name)!;
    // об одной заявке спросили и там, и там: остаётся запрос дашборда, комментарии портального переходят к нему
    const eta = of('eta_requests'), twins: [string, string][] = [];
    for (const [id, r] of [...eta.insD]) {
      const twin = r.status === 'pending' && eta.insP.find(([, x]) => x.status === 'pending' && x.request_id === r.request_id);
      if (twin) { twins.push([id, twin[0]]); eta.insD.splice(eta.insD.findIndex(([x]) => x === id), 1); eta.base.delete(id); }
    }
    // строку удалили на одной стороне, а на другой к ней успели что-то добавить: удаление важнее
    for (const pl of plans) {
      if (!pl.t.parent) continue;
      const { col, table } = pl.t.parent, up = of(table), moved = new Set(twins.map(([x]) => x)), lost = new Set([...up.delD, ...up.delP, ...moved]);
      const keep = ([id, r]: [string, Row]) => { const ok = !lost.has(r[col]!); if (!ok) pl.base.delete(id); return ok; };
      pl.insD = pl.insD.filter(keep); pl.insP = pl.insP.filter(keep);
    }
    const deletes = plans.reduce((n, x) => n + x.delD.length, 0);
    if (deletes > MAX_DELETES) throw new Error(`в портале пропало строк: ${deletes}; в дашборде они не удаляются, проверьте базу портала`);
    if (!twins.length && plans.every((x) => ![x.insD, x.insP, x.updD, x.updP, x.delD, x.delP, x.drop].some((a) => a.length) && !x.base.size)) { this.sign.shared = now; return false; }

    const types = new Map<string, Map<string, string>>();
    const toD = eventsOf(plans, 'd'), toP = eventsOf(plans, 'p');
    const files = new Map<string, Buffer>();
    for (const e of toD) if (e.kind === 'photo') { const b = await photos.read(e.file!); if (b) files.set(e.file!, b); else console.error('[ariza_bridge] нет файла фото', e.file); }
    // сначала дашборд, потом портал вместе с bridge_base: если второе не удалось, следующий проход увидит уже одинаковые строки
    for (const t of this.tables) types.set(t.name, await typesOf(this.p as unknown as Db, t.name));
    await this.write(this.d, async (c) => {
      for (const pl of plans) for (const id of await applyRows(c, pl.t, 'd', types.get(pl.t.name)!, pl.updD, pl.insD)) pl.base.delete(id);
      for (const pl of plans) if (pl.delD.length) await c.query(`DELETE FROM ${pl.t.name} WHERE id=ANY($1::int[])`, [pl.delD]);
      for (const e of toD) await c.query('INSERT INTO sync_inbox(kind,refs,file,body) VALUES($1,$2,$3,$4)', [e.kind, e.refs, e.file ?? null, e.kind === 'photo' ? files.get(e.file!) ?? null : null]);
    });
    await this.write(this.p, async (c) => {
      for (const [mine] of twins) await c.query(`UPDATE eta_requests SET status='answered' WHERE id=$1::int`, [mine]);   // освобождает место: ждать ответа может один запрос
      if (first) for (const pl of [...plans].reverse()) if (pl.delP.length) await c.query(`DELETE FROM ${pl.t.name} WHERE id=ANY($1::int[])`, [pl.delP]);
      for (const pl of plans) for (const id of await applyRows(c, pl.t, 'p', types.get(pl.t.name)!, pl.updP, pl.insP)) pl.base.delete(id);
      for (const [mine, theirs] of twins) { await c.query('UPDATE eta_comments SET eta_id=$2::int WHERE eta_id=$1::int', [mine, theirs]); await c.query('UPDATE eta_asks SET eta_id=$2::int WHERE eta_id=$1::int', [mine, theirs]); await c.query('DELETE FROM eta_requests WHERE id=$1::int', [mine]); }
      for (const pl of plans) {
        if (pl.delP.length) await c.query(`DELETE FROM ${pl.t.name} WHERE id=ANY($1::int[])`, [pl.delP]);
        if (first) await c.query('DELETE FROM bridge_base WHERE tbl=$1', [pl.t.name]);
        if (pl.drop.length) await c.query('DELETE FROM bridge_base WHERE tbl=$1 AND id=ANY($2::int[])', [pl.t.name, pl.drop]);
        const rows = [...pl.base].map(([id, b]) => ({ id: Number(id), ...b }));
        for (let i = 0; i < rows.length; i += 1000) await c.query(`INSERT INTO bridge_base(tbl,id,d,p) SELECT $1,x.id,x.d,x.p FROM jsonb_to_recordset($2::jsonb) AS x(id int,d jsonb,p jsonb) ON CONFLICT (tbl,id) DO UPDATE SET d=excluded.d,p=excluded.p`, [pl.t.name, JSON.stringify(rows.slice(i, i + 1000))]);
      }
    });
    for (const e of toP) if (e.kind === 'photo') this.photosLeft.add(e.file!); else if (e.kind === 'unphoto') { this.photosLeft.delete(e.file!); await photos.remove([e.file!]); }
    if (!first) await (this.o.notify ?? fromBridge)(toP).catch((e) => console.error('[ariza_bridge] уведомления:', e));
    return true;
  }
  private async write(pool: pg.Pool, fn: (c: Db) => Promise<void>) {
    const c = await pool.connect();
    try { await c.query('BEGIN'); await fn(c); await c.query('COMMIT'); } catch (e) { await c.query('ROLLBACK').catch(() => {}); throw e; } finally { c.release(); }
  }

  /** Отметки «прочитано» только растут, поэтому сверять их построчно не нужно. */
  private async reads() {
    const from = `seen_at > $1::timestamptz - interval '10 seconds'`, put = (c: pg.Pool, rows: any[]) => rows.length ? c.query(`INSERT INTO eta_seen(eta_id,login,seen_at) SELECT x.e,x.l,max(x.s) FROM unnest($1::int[],$2::text[],$3::timestamptz[]) AS x(e,l,s) JOIN eta_requests r ON r.id=x.e GROUP BY 1,2
      ON CONFLICT (eta_id,login) DO UPDATE SET seen_at=excluded.seen_at WHERE excluded.seen_at > eta_seen.seen_at`, [rows.map((r) => r.eta_id), rows.map((r) => r.login), rows.map((r) => r.at)]) : null;
    const read = async (c: pg.Pool, since: string, extra = '') => (await c.query(`SELECT eta_id,login,seen_at::text AS at FROM eta_seen WHERE ${from} ${extra} ORDER BY seen_at`, [since])).rows;
    const d = await read(this.d, this.seen.d), p = await read(this.p, this.seen.p, `AND login LIKE '#%'`);
    await put(this.p, d);
    if (p.length) {
      const c = await this.d.connect(), x = await this.p.connect();
      let w: People; try { w = await people(c, x); } finally { c.release(); x.release(); }
      await put(this.d, p.map((r) => ({ ...r, login: w.login(r.login.slice(1)) })).filter((r) => r.login));
    }
    this.seen = { d: d.at(-1)?.at ?? this.seen.d, p: p.at(-1)?.at ?? this.seen.p };
  }

  /** Журнал только дописывается: свои записи каждая сторона отдаёт другой. 400 номеров назад — на случай записей, сохранённых не по порядку. */
  private async log(auditFrom: number) {
    const top = async (c: pg.Pool) => Number((await c.query('SELECT COALESCE(max(id),0) AS n FROM audit')).rows[0].n), [d, p] = [await top(this.d), await top(this.p)];
    if (d === this.audit.d && p === this.audit.p) return;
    const put = (c: pg.Pool, rows: any[]) => c.query('INSERT INTO audit(id,at,user_login,action,details) SELECT * FROM unnest($1::int[],$2::timestamptz[],$3::text[],$4::text[],$5::text[]) ON CONFLICT (id) DO NOTHING', ['id', 'at', 'user_login', 'action', 'details'].map((k) => rows.map((r) => r[k])));
    const read = async (c: pg.Pool, after: number, where: string) => (await c.query(`SELECT id,at::text AS at,user_login,action,details FROM audit WHERE id>$1 AND ${where} ORDER BY id LIMIT 20000`, [after])).rows;
    let last = this.audit.d ? this.audit.d - 400 : 0;
    for (;;) { const rows = await read(this.d, last, 'true'); if (rows.length) await put(this.p, rows); if (rows.length < 20000) break; last = rows.at(-1)!.id; }
    const mine = await read(this.p, Math.max(this.audit.p - 400, auditFrom - 1), 'id%2=0');
    if (mine.length) {
      const c = await this.d.connect(), x = await this.p.connect();
      let w: People; try { w = await people(c, x); } finally { c.release(); x.release(); }
      const who: Col = { d: 'user_login', p: 'user_login', kind: 'person' };
      await put(this.d, mine.map((r) => ({ ...r, user_login: toDashboard(who, r.user_login, w) })));
    }
    this.audit = { d: await top(this.d), p: await top(this.p) };
  }

  /** «Больший номер — новее» верно для обеих сторон: отставший счётчик догоняет другой. nextval, а не setval: назад он не пойдёт никогда. */
  private async numbers() {
    const last = (c: pg.Pool) => c.query(`SELECT ${this.sequences.map((t) => `(SELECT last_value FROM ${t}_id_seq) AS ${t}`).join(',')}`).then((r) => r.rows[0]);
    const [d, p] = [await last(this.d), await last(this.p)];
    for (const t of this.sequences) {
      const gap = Number(d[t]) - Number(p[t]), n = Math.min(Math.floor(Math.abs(gap) / 2), 10_000);
      if (n) await (gap > 0 ? this.p : this.d).query(`SELECT count(nextval('${t}_id_seq')) FROM generate_series(1,$1)`, [n]);
    }
  }

  private loading: Promise<unknown> | null = null; private swept = false; private photosAt = 0;
  /** Файлы фото докачиваются отдельно: из-за недоступного сайта обмен данными не стоит. */
  private photosIn(): Promise<unknown> {
    const site = this.o.site;
    if (!site || this.boot || Date.now() < this.photosAt) return Promise.resolve();
    if (this.swept && !this.photosLeft.size) return this.loading ?? Promise.resolve();
    return this.loading ??= (async () => {
      try {
        const only = this.swept ? [...this.photosLeft] : undefined, r = await copyPhotos({ from: site, target: this.o.target, get: this.o.get, only });
        for (const f of only ?? []) this.photosLeft.delete(f);
        for (const f of r.failed) this.photosLeft.add(f);
        this.swept = true;
        if (r.failed.length) { this.photosAt = Date.now() + 60_000; console.error(`[ariza_bridge] не скачаны фото: ${r.failed.length}, повтор через минуту`); }
        if (r.saved) liveBus.emit('ariza', { kind: 'akt', manager: null, to: [] });
      } catch (e) { console.error('[ariza_bridge] фото:', (e as Error).message); } finally { this.loading = null; }
    })();
  }
  photosDone = () => this.photosIn();
}

/** Для планировщика; null — мост не включён. */
export function bridgeJob(env = process.env): { every: number; run: () => Promise<unknown> } | null {
  const mode = bridgeMode(env);
  if (mode === 'off') return null;
  if (!env.ARIZALAR_SOURCE_URL) { console.error('[ariza_bridge] не задан ARIZALAR_SOURCE_URL: мост не работает'); return null; }
  let bridge: Bridge | null = null, done = false;
  return { every: 2000, run: async () => {
    if (done) return;
    if ((await finished())) { done = true; await bridge?.close(); return; }
    bridge ??= new Bridge({ source: env.ARIZALAR_SOURCE_URL!, site: env.ARIZALAR_PHOTOS_URL });
    try { if (mode === 'final') await bridge.finish(); else await bridge.run(); } catch (e) { if (mode === 'final') console.error('[ariza_bridge] переход не завершён:', (e as Error).message); /* иначе причина уже в журнале и на страницах заявок */ }
  } };
}
const finished = async () => (await import('./dcrm.js')).canImport();
