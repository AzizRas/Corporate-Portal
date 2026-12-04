import { q } from './db.js';
import { deleteFile } from './storage.js';

/** «База кандидатов»: a candidate moved to the trash 30 days ago goes for good, with their resume files. Never one who was hired. */
export async function purgeApplicantTrash(days = 30): Promise<number> {
  const gone = (await q(`DELETE FROM hire_applicants a WHERE a.deleted_at < now() - make_interval(days => $1) AND a.user_id IS NULL
      AND NOT EXISTS(SELECT 1 FROM hire_pipeline p LEFT JOIN hire_statuses s ON s.id=p.status_id WHERE p.applicant_id=a.id AND (p.user_id IS NOT NULL OR p.flow_step='hired' OR s.type='hired'))
    RETURNING (SELECT array_agg(r.storage_key) FROM hire_resumes r WHERE r.applicant_id=a.id AND r.storage_key IS NOT NULL) AS keys`, [days])).rows;
  for (const g of gone) for (const k of (g.keys ?? []) as string[]) await deleteFile(k).catch(() => {});
  return gone.length;
}
