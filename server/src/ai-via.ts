// Действия из карточек окна «Спросить ИИ»: отметка в журнале и защита от повторной отправки, если связь оборвалась после первой.
import type { FastifyRequest } from 'fastify';
import { audit } from './auth.js';
import { q } from './db.js';

interface Via { via?: unknown; client_id?: unknown }
const idOf = (b: Via) => (b.via === 'ai' && typeof b.client_id === 'string' ? b.client_id.slice(0, 40) : null);
/** Эта же карточка уже выполнена этим человеком. */
export async function aiSent(req: FastifyRequest, target: string, b: Via): Promise<boolean> {
  const id = idOf(b);
  return !!id && !!(await q(`SELECT 1 FROM audit_log WHERE user_id=$1 AND action='ai_action' AND target=$2 AND at > now() - interval '1 day' AND meta->>'client_id'=$3 LIMIT 1`, [req.user!.id, target, id])).rowCount;
}
export async function aiMark(req: FastifyRequest, target: string, b: Via, meta: Record<string, unknown> = {}) {
  if (b.via === 'ai') await audit(req, 'ai_action', target, { ...meta, client_id: idOf(b) });
}
