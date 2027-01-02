// Очередь распознавания звонков для офисных компьютеров. Компьютер сам приходит за работой, портал к нему не подключается.
// Ключей АТС на компьютере нет: портал находит запись и отдаёт только ссылку на неё.
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { q, tx } from './db.js';
import { liveBus } from './live.js';
import { getSetting, setSetting, tzDate } from './settings.js';
import { RecordingMissing } from './arizalar/pbx.js';

export const MAX_ATTEMPTS = 3;
/** Аренда звонка; компьютер продлевает её, пока работает. Выключили посреди работы — звонок вернётся в очередь. */
/** Сколько секунд ждать ответа: минута на скачивание и отправку плюс пятая часть разговора (компьютер распознаёт в 20 с лишним раз быстрее речи), не больше 10 минут. Не ответил — звонок берёт другой. */
const LEASE = 'make_interval(secs => least(600, 60 + talk * 0.2))';
/** Программа с версии 0.3 шлёт сигнал каждые 10 секунд: промолчала 40 — компьютера нет. */
const BEAT = "interval '40 seconds'";
/** Глубже звонки в очередь не добавляются: и после долгого простоя проверка остаётся быстрой. */
const LOOKBACK_DAYS = 14;
const KEY = 'call_texts';

export interface CallTextsConfig { on: boolean; since: string | null }
export interface Recorder { recording(uuid: string): Promise<string> }
export type Word = [string, number, number];

export const config = () => getSetting<CallTextsConfig>(KEY, { on: false, since: null });
/** Первое включение берёт звонки с начала сегодняшнего дня; после паузы пропущенное догоняется. */
export async function setOn(on: boolean): Promise<CallTextsConfig> {
  const c = await config();
  const next = { on, since: c.since ?? (on ? `${tzDate()}T00:00:00+05:00` : null) };
  await setSetting(KEY, next);
  changed();
  return next;
}

/* ---------- живая страница ---------- */
/** Сколько компьютер может молчать, пока считается на связи. Без работы он приходит раз в минуту. */
const ONLINE_MS = 3 * 60_000;
/** Открытые страницы «Компьютеры для звонков» перечитают состояние (SSE, только администраторам). Уведомлений и push нет. */
export const changed = () => { liveBus.emit('call_workers'); };
// выключенный компьютер сам об этом не скажет: таймер срабатывает, когда он промолчал положенное
const online = new Map<number, NodeJS.Timeout>();
function watch(id: number, leftMs: number) {
  clearTimeout(online.get(id));
  online.set(id, setTimeout(() => { online.delete(id); changed(); }, leftMs + 500).unref());
}

/* ---------- ключи компьютеров ---------- */
const hash = (key: string) => createHash('sha256').update(key).digest();
export async function createWorker(name: string, by: number, seat: number | null = null): Promise<{ id: number; key: string }> {
  const key = `vw_${randomBytes(32).toString('base64url')}`;
  const { rows } = await q('INSERT INTO call_workers(name,key_hash,created_by,seat_id) VALUES($1,$2,$3,$4) RETURNING id', [name, hash(key), by, seat]);
  changed();
  return { id: rows[0].id, key };
}
/** Имя компьютера по столу; null — такого места нет. */
export async function seatName(seat: number): Promise<string | null> {
  const s = (await q('SELECT room,no FROM break_seats WHERE id=$1', [seat])).rows[0];
  return s ? `Зал ${s.room}, место ${s.no}` : null;
}
/** Переставить компьютер на другой стол. Стол занят — компьютеры меняются местами (у переставляемого стола не было — второй остаётся без места). */
export async function moveWorker(id: number, seat: number): Promise<boolean> {
  const ok = await tx(async (c) => {
    await c.query('LOCK TABLE call_workers IN SHARE ROW EXCLUSIVE MODE');   // две перестановки сразу не должны столкнуться на одном столе
    const w = (await c.query('SELECT seat_id FROM call_workers WHERE id=$1 AND revoked_at IS NULL', [id])).rows[0];
    if (!w) return false;
    if (w.seat_id === seat) return true;
    const other = (await c.query('UPDATE call_workers SET seat_id=NULL WHERE seat_id=$1 AND revoked_at IS NULL RETURNING id', [seat])).rows[0];
    const put = (worker: number, to: number) => c.query(`UPDATE call_workers w SET seat_id=s.id, name='Зал '||s.room||', место '||s.no FROM break_seats s WHERE w.id=$1 AND s.id=$2`, [worker, to]);
    await put(id, seat);
    if (other && w.seat_id) await put(other.id, w.seat_id);
    return true;
  });
  if (ok) changed();
  return ok;
}
/** Отзыв ключа. Незаконченный звонок сразу возвращается в очередь, попытка не засчитывается. */
export async function revokeWorker(id: number): Promise<boolean> {
  const r = await q('UPDATE call_workers SET revoked_at=now() WHERE id=$1 AND revoked_at IS NULL', [id]);
  if (!r.rowCount) return false;
  await q(`UPDATE call_texts SET status='queued', attempts=greatest(attempts-1,0), worker_id=NULL, lease=NULL, lease_until=NULL WHERE worker_id=$1 AND status='running'`, [id]);
  clearTimeout(online.get(id)); online.delete(id);
  changed();
  return true;
}
/** Компьютер по заголовку Authorization; заодно отмечает, что он на связи. */
export async function workerByKey(header: string | undefined, version: unknown): Promise<{ id: number; name: string } | null> {
  const key = /^Bearer (vw_[\w-]{43})$/.exec(header ?? '')?.[1];
  if (!key) return null;
  const v = typeof version === 'string' ? version.slice(0, 20) : null;
  const w = (await q('UPDATE call_workers SET seen_at=now(), version=coalesce($2,version) WHERE key_hash=$1 AND revoked_at IS NULL RETURNING id,name', [hash(key), v])).rows[0];
  if (!w) return null;
  const back = !online.has(w.id);
  watch(w.id, ONLINE_MS);
  if (back) changed();
  return w;
}

/* ---------- очередь ---------- */
/** Новые звонки с разговором → в очередь; брошенные после последней попытки → в ошибки. */
export async function enqueueCalls(brands: string[]): Promise<number> {
  const lost = await q(`UPDATE call_texts SET status='failed', error='lost' WHERE status='running' AND lease_until < now() AND attempts >= $1`, [MAX_ATTEMPTS]);
  if (lost.rowCount) changed();
  const c = await config();
  if (!c.on || !c.since || !brands.length) return 0;
  const r = await q(
    `INSERT INTO call_texts(brand,uuid,started,talk)
     SELECT c.brand,c.uuid,c.started,c.talk FROM arizalar.calls c
     WHERE c.talk > 0 AND c.brand = ANY($1) AND c.started >= greatest($2::timestamptz, now() - make_interval(days => $3))
       AND NOT EXISTS (SELECT 1 FROM call_texts t WHERE t.brand=c.brand AND t.uuid=c.uuid)
     ON CONFLICT DO NOTHING`, [brands, c.since, LOOKBACK_DAYS]);
  if (r.rowCount) changed();
  return r.rowCount ?? 0;
}

/** Контролёр открыл звонок: он идёт в начало очереди, а если его там не было (звонок до включения) — ставится. Возвращает текст или его состояние. */
export async function wantText(brand: string, uuid: string, brands: string[]): Promise<{ status: string; words: Word[] | null; lang: string | null } | null> {
  if ((await config()).on && brands.includes(brand)) {
    // страница спрашивает каждые несколько секунд, поэтому отметка обновляется не чаще раза в минуту
    await q(
      `INSERT INTO call_texts(brand,uuid,started,talk,wanted_at) SELECT brand,uuid,started,talk,now() FROM arizalar.calls WHERE brand=$1 AND uuid=$2 AND talk > 0
       ON CONFLICT (brand,uuid) DO UPDATE SET wanted_at=now()
         WHERE call_texts.status IN ('queued','running') AND (call_texts.wanted_at IS NULL OR call_texts.wanted_at < now() - interval '1 minute')`, [brand, uuid]);
  }
  return (await q('SELECT status,words,lang FROM call_texts WHERE brand=$1 AND uuid=$2', [brand, uuid])).rows[0] ?? null;
}

const requeue = (brand: string, uuid: string, lease: string, minutes: number, countAttempt: boolean, error: string) => q(
  `UPDATE call_texts SET attempts = attempts - $5::int, error=$6, lease=NULL, lease_until=NULL,
     status = CASE WHEN attempts - $5::int >= $7 THEN 'failed' ELSE 'queued' END, run_after = now() + make_interval(mins => $4)
   WHERE brand=$1 AND uuid=$2 AND lease=$3 AND status='running' RETURNING status`,
  [brand, uuid, lease, minutes, countAttempt ? 0 : 1, error, MAX_ATTEMPTS]);

export interface Job { brand: string; uuid: string; lease: string; talk: number; audio: string }
/** Следующий звонок для компьютера. Записи нет в АТС — пробуем её позже и берём следующий; не отвечает сама АТС — её бренд пропускаем, попытки не тратим. */
export async function claim(workerId: number, ats: Map<string, Recorder>, beat = false): Promise<Job | null> {
  // программа делает один звонок за раз: просит новый — значит, прежний бросила (компьютер перезагрузили). Возвращаем его сразу; попытка засчитана, чтобы запись, на которой программа падает, не ходила по кругу
  const left = await q(
    `UPDATE call_texts SET lease=NULL, lease_until=NULL, run_after=now(), error='lost', status = CASE WHEN attempts >= $2 THEN 'failed' ELSE 'queued' END WHERE worker_id=$1 AND status='running'`, [workerId, MAX_ATTEMPTS]);
  if (left.rowCount) changed();
  if (!(await config()).on) return null;
  const brands = new Set(ats.keys());
  for (let i = 0; i < 5 && brands.size; i++) {
    const lease = randomUUID();
    const row = (await q(
      `UPDATE call_texts t SET status='running', attempts=attempts+1, worker_id=$1, lease=$2, lease_until=now() + ${beat ? BEAT : LEASE}
       FROM (SELECT brand,uuid FROM call_texts
             WHERE brand = ANY($3) AND ((status='queued' AND run_after <= now()) OR (status='running' AND lease_until < now() AND attempts < $4))
             ORDER BY wanted_at DESC NULLS LAST, started LIMIT 1 FOR UPDATE SKIP LOCKED) n
       WHERE t.brand=n.brand AND t.uuid=n.uuid RETURNING t.brand,t.uuid,t.talk,t.attempts`,
      [workerId, lease, [...brands], MAX_ATTEMPTS])).rows[0];
    if (!row) return null;
    changed();
    try { return { brand: row.brand, uuid: row.uuid, lease, talk: row.talk, audio: await ats.get(row.brand)!.recording(row.uuid) }; }
    catch (e) {
      const missing = e instanceof RecordingMissing;
      await requeue(row.brand, row.uuid, lease, missing ? 10 * row.attempts : 5, missing, missing ? 'no_recording' : 'ats');
      changed();
      if (!missing) { brands.delete(row.brand); console.error(`[call-texts] ${row.brand}:`, (e as Error).message); }
    }
  }
  return null;
}

/** Кто-то сейчас распознаёт: свободному компьютеру стоит заходить чаще, чтобы быстро подхватить брошенный звонок. */
export const anyRunning = async () => (await q("SELECT 1 FROM call_texts WHERE status='running' LIMIT 1")).rows.length > 0;

export const extendLease = async (workerId: number, lease: string) =>
  !!(await q(`UPDATE call_texts SET lease_until=now() + ${BEAT} WHERE lease=$2 AND worker_id=$1 AND status='running'`, [workerId, lease])).rowCount;

/** Слова от компьютера: [текст, начало, конец]. null — формат неверный. */
export function parseWords(v: unknown): Word[] | null {
  if (!Array.isArray(v) || v.length > 60_000) return null;
  const sec = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n) && n >= 0 && n < 86_400;
  for (const w of v) if (!Array.isArray(w) || w.length !== 3 || typeof w[0] !== 'string' || !w[0] || w[0].length > 200 || w[0].includes('\0') || !sec(w[1]) || !sec(w[2]) || w[2] < w[1]) return null;
  return v as Word[];
}
export interface Result { words: Word[]; lang: string; audio_s: number; work_s: number }
/** Готовый текст. Повтор того же ответа безвреден; опоздавший принимается, если звонок ещё не отдан другому. */
export async function complete(workerId: number, lease: string, r: Result): Promise<boolean> {
  const ok = !!(await q(
    `UPDATE call_texts SET status='done', words=$3, lang=$4, audio_s=$5, work_s=$6, error=NULL, lease_until=NULL, done_at=coalesce(done_at,now()) WHERE lease=$2 AND worker_id=$1`,
    [workerId, lease, JSON.stringify(r.words), r.lang, r.audio_s, r.work_s])).rowCount;
  if (ok) changed();
  return ok;
}
/** Компьютер выключается или засыпает и возвращает звонок сам: его сразу берёт другой, попытка не засчитана. */
export async function giveBack(workerId: number, lease: string): Promise<boolean> {
  const row = (await q(`SELECT brand,uuid FROM call_texts WHERE lease=$1 AND worker_id=$2 AND status='running'`, [lease, workerId])).rows[0];
  const ok = !!row && !!(await requeue(row.brand, row.uuid, lease, 0, false, 'left')).rowCount;
  if (ok) changed();
  return ok;
}
export async function fail(workerId: number, lease: string, error: string): Promise<boolean> {
  const row = (await q(`SELECT brand,uuid,attempts FROM call_texts WHERE lease=$1 AND worker_id=$2 AND status='running'`, [lease, workerId])).rows[0];
  const ok = !!row && !!(await requeue(row.brand, row.uuid, lease, 5 * row.attempts, true, error)).rowCount;
  if (ok) changed();
  return ok;
}
export async function retryFailed(): Promise<number> {
  const n = (await q(`UPDATE call_texts SET status='queued', attempts=0, run_after=now(), lease=NULL, lease_until=NULL WHERE status='failed'`)).rowCount ?? 0;
  if (n) changed();
  return n;
}

/** Состояние для страницы «Компьютеры для звонков». Сутки — по Ташкенту. */
export async function overview() {
  const day = `${tzDate()}T00:00:00+05:00`;
  const [workers, queue, today, failed, cfg, seats] = await Promise.all([
    q(`SELECT w.id,w.name,w.seat_id,w.version,w.created_at,w.seen_at, coalesce(w.seen_at > now() - interval '${ONLINE_MS} milliseconds', false) AS online,
         (extract(epoch FROM now() - w.seen_at) * 1000)::float8 AS silent,
         EXISTS (SELECT 1 FROM call_texts t WHERE t.worker_id=w.id AND t.status='running' AND t.lease_until > now()) AS working,
         d.n::int AS done_today, coalesce(d.audio,0)::float8 AS audio_today, coalesce(d.work,0)::float8 AS work_today
       FROM call_workers w CROSS JOIN LATERAL (SELECT count(*) AS n, sum(audio_s) AS audio, sum(work_s) AS work FROM call_texts t WHERE t.worker_id=w.id AND t.status='done' AND t.done_at >= $1) d
       WHERE w.revoked_at IS NULL ORDER BY w.id`, [day]),
    q(`SELECT count(*) FILTER (WHERE status='queued')::int AS queued, count(*) FILTER (WHERE status='running')::int AS running,
         coalesce(sum(talk),0)::int AS seconds, min(started) AS oldest FROM call_texts WHERE status IN ('queued','running')`),
    q(`SELECT count(*)::int AS n, coalesce(sum(audio_s),0)::float8 AS audio FROM call_texts WHERE status='done' AND done_at >= $1`, [day]),
    q(`SELECT brand,uuid,started,talk,error,count(*) OVER ()::int AS total FROM call_texts WHERE status='failed' ORDER BY started DESC LIMIT 20`),
    config(),
    q('SELECT s.id,s.room,s.no,u.name FROM break_seats s LEFT JOIN users u ON u.id=s.user_id ORDER BY s.room,s.no'),
  ]);
  // после перезапуска сервера таймеров нет: заводим их для тех, кого страница показывает на связи
  for (const w of workers.rows) if (w.online && !online.has(w.id)) watch(w.id, ONLINE_MS - w.silent);
  return { ...cfg, workers: workers.rows.map(({ silent: _, ...w }) => w), seats: seats.rows, queue: queue.rows[0], today: today.rows[0], failed: { total: failed.rows[0]?.total ?? 0, rows: failed.rows.map(({ total: _, ...r }) => r) } };
}
