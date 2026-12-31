// Новогоднее поздравление на весь экран (web/src/greeting). Показывается каждому один раз с 1 по 15 января 2027 года по Ташкенту.
// Адрес под /api/me: он открыт и внешним подразделениям, поздравляем всех.
import type { FastifyInstance } from 'fastify';
import { q } from '../db.js';
import { requireAuth } from '../auth.js';
import { config } from '../config.js';

export const NEW_YEAR = { key: 'ny2027', from: '2027-01-01', to: '2027-01-15' };

/** Идёт ли показ: день считается по Ташкенту, а не по часам сервера или компьютера сотрудника. */
export function greetingOn(now = new Date()): boolean {
  const day = new Intl.DateTimeFormat('en-CA', { timeZone: config.tz }).format(now);
  return day >= NEW_YEAR.from && day <= NEW_YEAR.to;
}

export async function greetingRoutes(app: FastifyInstance) {
  app.get('/api/me/greeting', { preHandler: requireAuth }, async (req) => {
    if (!greetingOn()) return { key: null };
    const seen = (await q('SELECT 1 FROM greetings_seen WHERE user_id=$1 AND key=$2', [req.user!.id, NEW_YEAR.key])).rows.length > 0;
    return { key: seen ? null : NEW_YEAR.key };
  });

  app.post('/api/me/greeting', { preHandler: requireAuth }, async (req) => {
    if (greetingOn()) await q('INSERT INTO greetings_seen(user_id,key) VALUES($1,$2) ON CONFLICT DO NOTHING', [req.user!.id, NEW_YEAR.key]);
    return { ok: true };
  });
}
