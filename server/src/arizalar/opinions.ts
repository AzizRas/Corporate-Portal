// Мнение клиента о закрытой заявке (таблица opinions). Записывает оператор после звонка; «недоволен» ждёт ответа менеджера региона.
import type pg from 'pg';
import { audit, IGNORED } from './data.js';
import { tx } from './db.js';
import { UserError } from './errors.js';
import { checkText, clean, where } from './eta.js';
import { ownRegions } from './parts.js';

type User = { id: number; login: string };
export interface Opinion {
  id: number; request: string; happy: boolean; note: string; by: string; userId: number | null; at: string;
  reply: string | null; repliedBy: string | null; replierId: number | null; repliedAt: string | null;
  /** недоволен, ответа менеджера ещё нет и позже клиенту не звонили */ waiting: boolean;
  filial: string; regionId: number | null; region: string | null; product: string; brand: string;
}
const SELECT = `SELECT o.id, o.request_id::text AS request, o.happy, o.note, name_of(o.login) AS by, who(o.login) AS "userId", o.at,
    o.reply, name_of(o.replied_by) AS "repliedBy", who(o.replied_by) AS "replierId", o.replied_at AS "repliedAt",
    NOT o.happy AND o.replied_at IS NULL AND NOT EXISTS (SELECT 1 FROM opinions x WHERE x.request_id = o.request_id AND (x.at, x.id) > (o.at, o.id)) AS waiting,
    h.filial, r.id AS "regionId", r.name AS region, h.product, b.name AS brand
  FROM opinions o
    JOIN LATERAL (SELECT filial, product, brand_id FROM history WHERE request_id = o.request_id ORDER BY day DESC LIMIT 1) h ON true
    JOIN brands b ON b.id = h.brand_id JOIN filials f ON f.name = h.filial LEFT JOIN regions r ON r.id = f.region_id AND r.active`;

/** «Подтвержден» и «Перезвон» — ещё не выполненная работа: спрашивать о ней нечего. */
export const canRate = (r: { open: boolean; status: string }) => !r.open && !IGNORED.includes(r.status);

export function saveOpinion(pool: pg.Pool, user: User, id: string, happy: boolean, note: string) {
  const text = clean(note);
  checkText(text, 'Izoh');
  if (!happy && !text) throw new UserError('Mijoz nimadan norozi ekanini yozing', 'Напишите, чем недоволен клиент');
  return tx(pool, async (c: pg.PoolClient) => {
    await c.query('SELECT pg_advisory_xact_lock(7, $1)', [Number(id) % 2147483647]);
    const w = await where(c, id);
    if (!canRate(w)) throw new UserError('Mijoz fikri faqat yopilgan ariza bo‘yicha yoziladi', 'Мнение клиента записывают только по закрытой заявке');
    // повторное нажатие в течение минуты — исправление той же записи, а не новый звонок
    const last = (await c.query(`SELECT id, happy FROM opinions WHERE request_id = $1 AND login = $2 AND replied_at IS NULL AND at > now() - interval '1 minute'
      AND id = (SELECT id FROM opinions WHERE request_id = $1 ORDER BY at DESC, id DESC LIMIT 1)`, [id, user.login])).rows[0];
    const oid: number = last
      ? (await c.query('UPDATE opinions SET happy = $2, note = $3 WHERE id = $1 RETURNING id', [last.id, happy, text])).rows[0].id
      : (await c.query('INSERT INTO opinions (request_id, happy, note, login) VALUES ($1,$2,$3,$4) RETURNING id', [id, happy, text, user.login])).rows[0].id;
    await audit(c, user.login, 'Mijoz fikri', `Ariza ${id}: ${happy ? 'rozi' : 'norozi'}${text ? ` (${text})` : ''}`);
    return { id: oid, request: id, regionId: w.regionId as number | null, filial: w.filial as string, note: text, /** менеджеру сообщаем один раз */ alert: !happy && (!last || last.happy) };
  });
}

/** Отвечает только менеджер этого региона и только на последнее недовольство по заявке. */
export function answerOpinion(pool: pg.Pool, user: User, oid: number, reply: string) {
  const text = clean(reply);
  checkText(text, 'Javob');
  if (!text) throw new UserError('Nima qilinganini yozing', 'Напишите, что сделано');
  return tx(pool, async (c: pg.PoolClient) => {
    await c.query('SELECT 1 FROM opinions WHERE id = $1 FOR UPDATE', [oid]);
    const o = (await c.query(`${SELECT} WHERE o.id = $1`, [oid])).rows[0] as Opinion | undefined;
    if (!o || !o.regionId || !(await ownRegions(c, user)).includes(o.regionId)) throw new UserError('Topilmadi', 'Не найдено');
    if (!o.waiting) throw new UserError('Bunga javob berilgan yoki mijoz fikri yangilangan', 'На это уже ответили или мнение клиента обновили');
    await c.query('UPDATE opinions SET reply = $2, replied_by = $3, replied_at = now() WHERE id = $1', [oid, text, user.login]);
    await audit(c, user.login, 'Norozilikka javob', `Ariza ${o.request}: ${text}`);
    return { ...o, reply: text };
  });
}

/** Недовольные, которым ещё не ответили; regions — null: все. */
export const waitingOpinions = async (pool: pg.Pool, regions: number[] | null): Promise<Opinion[]> =>
  (await pool.query(`SELECT * FROM (${SELECT} WHERE NOT o.happy AND o.replied_at IS NULL) s WHERE waiting AND ($1::int[] IS NULL OR "regionId" = ANY($1)) ORDER BY at, id LIMIT 500`, [regions])).rows;
/** Записанное сотрудником: новые сверху. */
export const myOpinions = async (pool: pg.Pool, user: User): Promise<Opinion[]> => (await pool.query(`${SELECT} WHERE who(o.login) = $1 ORDER BY o.at DESC, o.id DESC LIMIT 50`, [user.id])).rows;
/** Вся история по заявкам, новые сверху. */
export const opinionsOf = async (pool: pg.Pool, ids: string[]): Promise<Opinion[]> => (ids.length ? (await pool.query(`${SELECT} WHERE o.request_id = ANY($1::bigint[]) ORDER BY o.at DESC, o.id DESC`, [ids])).rows : []);
/** По номерам записей — для сообщений о том, что пришло из дашборда. */
export const opinionsById = async (pool: pg.Pool, ids: number[]): Promise<Opinion[]> => (await pool.query(`${SELECT} WHERE o.id = ANY($1::int[]) ORDER BY o.id`, [ids])).rows;
