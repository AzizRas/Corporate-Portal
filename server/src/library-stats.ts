import { q } from './db.js';
import { libraryStats } from './library-level.js';

/** Баллы и уровень сотрудника: считаются из статусов «Изучено» (library_progress). */
export async function userLibraryStats(userId: number) {
  const rows = (await q(`SELECT i.kind, count(*)::int AS n FROM library_progress pr JOIN library_items i ON i.id=pr.item_id WHERE pr.user_id=$1 AND pr.status='done' GROUP BY i.kind`, [userId])).rows;
  return libraryStats(Object.fromEntries(rows.map((r) => [r.kind, r.n])));
}
