import { setHireStep } from '../hire-flow.js';
import type { FastifyInstance } from 'fastify';
import { hasRole, requireLead, requireRole } from '../auth.js';
import { q, tx } from '../db.js';
import { tzDate } from '../settings.js';

const access = { preHandler: requireLead('hr', 'recruiter') };
const hr = { preHandler: requireRole('hr', 'recruiter') };
const recruiters = (u: Parameters<typeof hasRole>[0]) => hasRole(u, 'hr', 'recruiter');
const eligible = `u.active AND u.employment <> 'dismissed' AND NOT u.is_system AND (
  EXISTS (SELECT 1 FROM user_roles r WHERE r.user_id=u.id AND r.role IN ('manager','head'))
  OR EXISTS (SELECT 1 FROM org_nodes n WHERE n.head_user_id=u.id AND NOT n.archived))`;

// Legacy hiring stays usable; once submitted, this pipeline requires its decision.
export async function approvalBlocked(pid: number) {
  const r = (await q('SELECT status FROM hire_approvals WHERE pipeline_id=$1 ORDER BY id DESC LIMIT 1', [pid])).rows[0];
  return !!r && r.status !== 'approved';
}

export async function hireApprovalRoutes(app: FastifyInstance) {
  app.get('/api/hire/approval-reviewers', hr, async (req) => ({ reviewers: (await q(
    `SELECT u.id,u.name,u.position FROM users u WHERE ${eligible} AND u.id<>$1 ORDER BY u.name`, [req.user!.id])).rows }));

  app.get('/api/hire/approvals', access, async (req) => {
    const u = req.user!, b = req.query as { pipeline_id?: string; status?: string };
    const pid = b.pipeline_id ? Number(b.pipeline_id) : null;
    if (pid !== null && !Number.isSafeInteger(pid)) return { approvals: [] };
    return { approvals: (await q(`SELECT h.*,a.first_name,a.last_name,v.title AS vacancy_title,
      s.name AS submitted_name,r.name AS reviewer_name FROM hire_approvals h
      JOIN hire_pipeline p ON p.id=h.pipeline_id JOIN hire_applicants a ON a.id=p.applicant_id
      JOIN hire_vacancies v ON v.id=p.vacancy_id JOIN users s ON s.id=h.submitted_by JOIN users r ON r.id=h.reviewer_id
      WHERE NOT a.anonymized AND ($1::boolean OR h.reviewer_id=$2) AND a.user_id IS DISTINCT FROM $2
      AND ($3::int IS NULL OR h.pipeline_id=$3) AND ($4::text IS NULL OR h.status=$4)
      ORDER BY h.id DESC LIMIT 200`, [recruiters(u), u.id, pid, ['pending','approved','rejected'].includes(b.status ?? '') ? b.status : null])).rows };
  });

  app.post('/api/hire/pipeline/:id/approval', hr, async (req, reply) => {
    const pid = Number((req.params as any).id), b = (req.body ?? {}) as any;
    const summary = typeof b.summary === 'string' ? b.summary.trim() : '';
    const reviewer = Number(b.reviewer_id), me = req.user!.id;
    if (!Number.isSafeInteger(pid) || !Number.isSafeInteger(reviewer) || !summary || summary.length > 4000 || reviewer === me)
      return reply.code(400).send({ error: 'invalid' });
    const result = await tx(async (c) => {
      const p = (await c.query(`SELECT p.*,a.first_name,a.last_name,a.user_id AS applicant_user_id,a.anonymized,a.do_not_contact,
        v.title,v.description,v.state,v.guided,s.type,
        (SELECT CASE WHEN rq.data->>'auto_open'='true' THEN ra.reviewer_id ELSE rq.requester_id END
         FROM hire_requests rq LEFT JOIN hire_request_approvals ra ON ra.request_id=rq.id
         WHERE rq.vacancy_id=v.id AND rq.status='accepted' ORDER BY rq.id LIMIT 1) AS hiring_head_id
        FROM hire_pipeline p JOIN hire_applicants a ON a.id=p.applicant_id
        JOIN hire_vacancies v ON v.id=p.vacancy_id JOIN hire_statuses s ON s.id=p.status_id WHERE p.id=$1 FOR UPDATE OF p`, [pid])).rows[0];
      if (!p || p.anonymized) return { error: 'not_found', code: 404 };
      if (p.do_not_contact) return {error:'do_not_contact',code:409};
      if (p.guided) {
        if (!hasRole(req.user!,'hr')) return {error:'forbidden',code:403};
        if (p.flow_step !== 'interview') return {error:'guided_workflow',code:409};
        if (!(await c.query(`SELECT 1 FROM hire_interviews WHERE pipeline_id=$1 AND kind<>'phone' AND status='done' AND length(trim(outcome))>0`,[pid])).rows.length
          || (await c.query(`SELECT 1 FROM hire_interviews WHERE pipeline_id=$1 AND status='planned'`,[pid])).rows.length) return {error:'interview_required',code:409};
        if (p.hiring_head_id !== reviewer || !(await c.query(`SELECT 1 FROM user_roles r JOIN users u ON u.id=r.user_id
          WHERE r.user_id=$1 AND r.role='head' AND u.active AND u.employment<>'dismissed' AND NOT u.is_system`,[reviewer])).rows.length)
          return {error:'invalid',code:400};
        if (b.status === 'approved') {
          const start=String(b.start_date??'');
          if (!/^\d{4}-\d{2}-\d{2}$/.test(start) || Number.isNaN(Date.parse(start)) || new Date(start).toISOString().slice(0,10)!==start || start<tzDate())
            return {error:'invalid',code:400};
        }
      }
      if (p.state === 'closed' || p.user_id || p.type === 'hired') return { error: 'closed', code: 409 };
      if (p.applicant_user_id === reviewer || p.applicant_user_id === me) return { error: 'forbidden', code: 403 };
      if (!(await c.query(`SELECT 1 FROM users u WHERE u.id=$1 AND ${eligible}`, [reviewer])).rows.length)
        return { error: 'invalid', code: 400 };
      const last = (await c.query('SELECT status FROM hire_approvals WHERE pipeline_id=$1 ORDER BY id DESC LIMIT 1', [pid])).rows[0];
      if (last && last.status !== 'rejected') return { error: 'stale', code: 409 };
      const profile = (await c.query('SELECT * FROM hire_applicant_profile WHERE applicant_id=$1', [p.applicant_id])).rows[0];
      const review = (await c.query(`SELECT * FROM hire_ai_reviews WHERE pipeline_id=$1 AND result->>'kind' IS DISTINCT FROM 'screen' ORDER BY id DESC LIMIT 1`, [pid])).rows[0];
      if (!p.guided && (!profile || !review)) return { error: 'approval_ai_required', code: 409 };
      if (profile && review && (new Date(profile.updated_at) > new Date(review.created_at) || (await c.query(
        'SELECT 1 FROM hire_resumes WHERE applicant_id=$1 AND created_at>$2', [p.applicant_id, review.created_at])).rows.length))
        return { error: 'approval_ai_stale', code: 409 };
      const interviews=(await c.query("SELECT kind,starts_at,outcome FROM hire_interviews WHERE pipeline_id=$1 AND status='done' ORDER BY starts_at",[pid])).rows;
      const snapshot = { interviews, applicant_id: p.applicant_id, name: [p.last_name,p.first_name].filter(Boolean).join(' '),
        vacancy_title: p.title, requirements: p.description, profile: profile ? { data: profile.data, raw_text: profile.raw_text, source: profile.source } : null,
        review: review ? { id: review.id, result: review.result, created_at: review.created_at } : null };
      const row = (await c.query(`INSERT INTO hire_approvals(pipeline_id,submitted_by,reviewer_id,summary,snapshot)
        VALUES($1,$2,$3,$4,$5) RETURNING *`, [pid,me,reviewer,summary,JSON.stringify(snapshot)])).rows[0];
      // Portal-only notification. Never contact the applicant or invoke candidate messaging.
      await c.query(`INSERT INTO notifications(user_id,kind,title,body,link) VALUES($1,'hire',$2,$3,'#/team/hire')`,
        [reviewer,'Номзод тасдиғи / Кандидат на согласование',snapshot.name + ' · ' + p.title]);
      if (p.guided) {
        await setHireStep(c,pid,'decision',me,summary);
      }
      await c.query('UPDATE hire_offers SET token=NULL,token_expires=NULL WHERE pipeline_id=$1', [pid]);
      return { approval: row };
    });
    return 'error' in result ? reply.code(result.code!).send({ error: result.error }) : result;
  });

  app.post('/api/hire/approvals/:id/decision', access, async (req, reply) => {
    const id = Number((req.params as any).id), b = (req.body ?? {}) as any;
    const reason = typeof b.reason === 'string' ? b.reason.trim() : '';
    if (!Number.isSafeInteger(id) || !['approved','rejected'].includes(b.status) || reason.length > 2000 || (b.status === 'rejected' && !reason))
      return reply.code(400).send({ error: 'reason_required' });
    const result = await tx(async (c) => {
      const h = (await c.query(`SELECT h.*,a.user_id AS applicant_user_id,a.anonymized,a.do_not_contact,a.first_name,a.last_name,v.title,v.state,v.guided,p.flow_step FROM hire_approvals h
        JOIN hire_pipeline p ON p.id=h.pipeline_id JOIN hire_applicants a ON a.id=p.applicant_id
        JOIN hire_vacancies v ON v.id=p.vacancy_id WHERE h.id=$1 FOR UPDATE OF p,h`, [id])).rows[0];
      if (!h || h.reviewer_id !== req.user!.id || h.applicant_user_id === req.user!.id || h.anonymized) return { error: 'not_found', code: 404 };
      if (h.do_not_contact) return {error:'do_not_contact',code:409};
      if (h.guided && (!req.user!.roles.includes('head') || h.flow_step!=='decision')) return {error:'forbidden',code:403};
      if (h.status !== 'pending' || h.state === 'closed') return { error: 'stale', code: 409 };
      if (h.guided && b.status === 'approved') {
        const start=String(b.start_date??'');
        if (!/^\d{4}-\d{2}-\d{2}$/.test(start) || Number.isNaN(Date.parse(start))
          || new Date(start).toISOString().slice(0,10)!==start || start<tzDate()) return {error:'invalid',code:400};
      }
      await c.query('UPDATE hire_approvals SET status=$2,reason=$3,decided_at=now() WHERE id=$1', [id,b.status,reason]);
      if (h.guided) {
        const step=b.status==='approved'?'ready':'rejected';
        if(b.status==='approved') await c.query('UPDATE hire_pipeline SET start_date=$2 WHERE id=$1',[h.pipeline_id,String(b.start_date)]);
        await setHireStep(c,h.pipeline_id,step,req.user!.id,reason);
        if(b.status==='approved') await c.query(`INSERT INTO notifications(user_id,kind,title,body,link)
          SELECT u.id,'hire','Ishga chiqadigan nomzod / Кандидат выходит на работу',$1,'#/team/hire?tab=ready' FROM users u
          WHERE u.active AND EXISTS(SELECT 1 FROM user_roles r WHERE r.user_id=u.id AND r.role='admin')`,
          [[h.last_name,h.first_name].filter(Boolean).join(' ') + ' · ' + h.title + ' · ' + String(b.start_date)]);
      }
      if (!h.guided && b.status === 'approved') {
        const stage = (await c.query("SELECT id FROM hire_statuses WHERE active AND type='offer' ORDER BY ord,id LIMIT 1")).rows[0];
        if (stage) {
          await c.query('UPDATE hire_pipeline SET status_id=$2,reason_id=NULL,status_changed_at=now() WHERE id=$1', [h.pipeline_id,stage.id]);
          await c.query('UPDATE hire_stage_history SET left_at=now() WHERE pipeline_id=$1 AND left_at IS NULL', [h.pipeline_id]);
          await c.query('INSERT INTO hire_stage_history(pipeline_id,status_id,by_id) VALUES($1,$2,$3)', [h.pipeline_id,stage.id,req.user!.id]);
        }
      }
      await c.query(`INSERT INTO notifications(user_id,kind,title,body,link) VALUES($1,'hire',$2,$3,'#/team/hire')`,
        [h.submitted_by,b.status === 'approved' ? 'Tasdiqlandi / Кандидат согласован' : 'Rad etildi / Кандидат отклонён',h.snapshot.name]);
      return { ok: true };
    });
    return 'error' in result ? reply.code(result.code!).send({ error: result.error }) : result;
  });
}
