import pg from 'pg';
import { config } from './config.js';

const local = /localhost|127\.0\.0\.1|railway\.internal/.test(config.databaseUrl);
/** Оборванное соединение не должно ронять процесс: без обработчика событие 'error' завершает Node. Запрос на таком соединении и так получит ошибку, а пул откроет новое. */
export function guardPool<P extends pg.Pool>(p: P, name: string): P {
  p.on('connect', (c) => c.on('error', () => {}));   // соединение, взятое из пула: о разрыве сообщит сам запрос
  p.on('error', (e) => console.error(`[db] соединение оборвано (${name}):`, e.message));
  return p;
}

export const poolOptions: pg.PoolConfig = {
  connectionString: config.databaseUrl,
  ssl: local ? false : { rejectUnauthorized: false },
  connectionTimeoutMillis: 15_000,                  // свободного соединения нет: ошибка через 15 секунд, а не вечное ожидание
};

export const pool = guardPool(new pg.Pool({
  ...poolOptions,
  max: Number(process.env.DB_POOL_MAX) || 20,       // кэш пользователя (P3) снял основную нагрузку, 20 соединений хватает с запасом
}), 'портал');

// numeric → number (суммы и уровни не превышают безопасных значений)
pg.types.setTypeParser(1700, (v) => Number(v));
pg.types.setTypeParser(20, (v) => Number(v));
// date как строка YYYY-MM-DD, без сдвига по часовому поясу
pg.types.setTypeParser(1082, (v) => v);

export const q = <T extends pg.QueryResultRow = any>(text: string, params?: unknown[]) =>
  pool.query<T>(text, params as any[]);

export async function tx<T>(fn: (c: pg.PoolClient) => Promise<T>): Promise<T> {
  const c = await pool.connect();
  try {
    await c.query('BEGIN');
    const r = await fn(c);
    await c.query('COMMIT');
    return r;
  } catch (e) {
    await c.query('ROLLBACK').catch(() => {});   // соединения уже может не быть: важна исходная ошибка
    throw e;
  } finally {
    c.release();
  }
}

/** База ещё поднимается или недоступна по сети. Неверный пароль или имя базы сюда не входят: ждать их бесполезно. */
export const dbStarting = (e: any): boolean => ['57P01', '57P02', '57P03', '08006', '08001', 'ECONNREFUSED', 'ECONNRESET', 'ETIMEDOUT', 'EHOSTUNREACH', 'ENOTFOUND', 'EAI_AGAIN'].includes(e?.code)
  || /Connection terminated/.test(e?.message ?? '') || (Array.isArray(e?.errors) && e.errors.some(dbStarting));

/** Ждёт базу при запуске: после её сбоя портал поднимается сам, а не тратит перезапуски Railway. */
export async function waitForDb({ ping = () => pool.query('SELECT 1') as Promise<unknown>, limit = 240_000, pause = 2000 } = {}): Promise<void> {
  const until = Date.now() + limit;
  for (let first = true; ; first = false) {
    try { await ping(); return; } catch (e: any) {
      if (!dbStarting(e) || Date.now() + pause > until) throw e;
      if (first) console.log('[portal] база пока недоступна, жду:', e.message || e.code);
      await new Promise((r) => setTimeout(r, pause));
    }
  }
}
