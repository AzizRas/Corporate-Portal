import { FlowError, transition } from '../hire-flow.js';
import type { FastifyInstance } from 'fastify';
import { requireRole } from '../auth.js';
import { q, tx } from '../db.js';
import { tzDate } from '../settings.js';

const access = { preHandler: requireRole('hr','head') };
const hr = { preHandler: requireRole('hr') };
const visible = `( $1::boolean OR ($4::boolean AND p.flow_step='ready') OR EXISTS(SELECT 1 FROM hire_vacancy_members m WHERE m.vacancy_id=p.vacancy_id AND m.user_id=$2 AND m.role='hm') )`;
export async function hireWorkflowRoutes(app: FastifyInstance) {
  app.get('/api/hire/workflow', access, async (req) => {
    const u = req.user!, all = u.roles.includes('hr'), onboardingAdmin = u.roles.includes('admin');
    const queue = all && (req.query as { scope?: string })?.scope === 'queue';
    const rows = (await q(`SELECT p.*,a.first_name,a.last_name,a.phone,CASE WHEN $5 THEN a.email ELSE '' END AS email,v.title,v.state AS vacancy_state,v.guided,
      s.type AS stage_type,s.max_days,p.queue_snoozed_until::text AS queue_date,
      CASE WHEN v.hiring_manager_id IS NULL THEN '{}'::int[] ELSE ARRAY[v.hiring_manager_id] END AS head_ids,
      h.id AS approval_id,h.status AS approval_status,h.reviewer_id,h.summary AS approval_summary,
      CASE WHEN $5 THEN NULL ELSE h.snapshot END AS snapshot,h.reason AS decision_reason,
      EXISTS(SELECT 1 FROM hire_resumes r WHERE r.applicant_id=p.applicant_id) AS has_resume,
      (SELECT ar.result->>'recommendation' FROM hire_ai_reviews ar WHERE ar.pipeline_id=p.id AND ar.result->>'kind' IS DISTINCT FROM 'screen'
        ORDER BY ar.id DESC LIMIT 1) AS ai_recommendation,
      p.ai_state='fresh' AS has_ai
      FROM hire_pipeline p JOIN hire_applicants a ON a.id=p.applicant_id JOIN hire_vacancies v ON v.id=p.vacancy_id
      JOIN hire_statuses s ON s.id=p.status_id
      LEFT JOIN LATERAL(SELECT * FROM hire_approvals WHERE pipeline_id=p.id ORDER BY id DESC LIMIT 1) h ON true
      WHERE (($5 AND v.state='open' AND (v.guided OR s.type NOT IN ('hired','rejected'))) OR (NOT $5 AND v.guided))
      AND NOT a.anonymized AND NOT a.do_not_contact AND a.user_id IS DISTINCT FROM $2 AND ${visible}
      AND ($1::boolean OR $4::boolean OR p.user_id IS NOT NULL OR NOT EXISTS(SELECT 1 FROM users cu WHERE cu.id=a.user_id AND (cu.manager_id=$2 OR cu.node_id=ANY($3::int[]))))
      ORDER BY p.created_at DESC`,[all,u.id,u.branch_nodes,onboardingAdmin,queue])).rows;
    const ids = rows.map(r=>r.id);
    const interviews = ids.length ? (await q(`SELECT i.*,a.first_name,a.last_name,v.title AS vacancy_title,
      COALESCE((SELECT json_agg(json_build_object('user_id',ip.user_id,'name',u.name,'kind',
        CASE WHEN EXISTS(SELECT 1 FROM user_roles ur WHERE ur.user_id=u.id AND ur.role='recruiter') THEN 'recruiter'
          WHEN EXISTS(SELECT 1 FROM user_roles ur WHERE ur.user_id=u.id AND ur.role='hr') THEN 'hr'
          WHEN EXISTS(SELECT 1 FROM user_roles ur WHERE ur.user_id=u.id AND ur.role IN ('manager','head')) THEN 'manager'
          ELSE 'other' END)) FROM hire_interview_people ip JOIN users u ON u.id=ip.user_id WHERE ip.interview_id=i.id),'[]'::json) AS people
      FROM hire_interviews i
      JOIN hire_pipeline p ON p.id=i.pipeline_id JOIN hire_applicants a ON a.id=p.applicant_id
      JOIN hire_vacancies v ON v.id=p.vacancy_id WHERE i.pipeline_id=ANY($1::int[]) ORDER BY i.starts_at`,[ids])).rows : [];
    const history = !queue && ids.length ? (await q(`SELECT l.*,u.name AS author FROM hire_flow_log l JOIN users u ON u.id=l.by_id
      WHERE pipeline_id=ANY($1::int[]) ORDER BY l.id DESC`,[ids])).rows : [];
    const heads = (await q(`SELECT DISTINCT u.id,u.name FROM users u JOIN user_roles r ON r.user_id=u.id AND r.role='head'
      WHERE u.active AND u.employment<>'dismissed' AND NOT u.is_system ORDER BY u.name`)).rows;
    const vacancies = all ? (await q(`SELECT id,title,node_id,state,hh_url FROM hire_vacancies
      WHERE ($1 AND state='open') OR (NOT $1 AND guided) ORDER BY created_at DESC`, [queue])).rows : [];
    return { pipelines:rows, interviews, history, heads, vacancies, today:tzDate() };
  });

  app.patch('/api/hire/workflow/:id/snooze', hr, async (req, reply) => {
    if (!req.user!.roles.includes('hr')) return reply.code(403).send({error:'forbidden'});
    const id = Number((req.params as { id: string }).id);
    const snooze = (req.body as { snooze?: boolean } | null)?.snooze;
    if (!Number.isSafeInteger(id) || id < 1 || typeof snooze !== 'boolean') return reply.code(400).send({error:'invalid'});
    const result = await q(`UPDATE hire_pipeline p SET queue_snoozed_until=CASE WHEN $2 THEN $3::date+1 ELSE NULL END
      FROM hire_vacancies v, hire_applicants a
      WHERE p.id=$1 AND p.vacancy_id=v.id AND p.applicant_id=a.id AND v.state='open'
      AND NOT a.anonymized AND NOT a.do_not_contact AND p.user_id IS NULL RETURNING p.id`, [id,snooze,tzDate()]);
    return result.rowCount ? {ok:true} : reply.code(404).send({error:'not_found'});
  });

  app.patch('/api/hire/workflow/:id/bucket',hr,async(req,reply)=>{
    const id=Number((req.params as any).id), b=(req.body??{}) as any;
    const bucket=b.bucket===null?null:String(b.bucket??'');
    if(!Number.isInteger(id)||id<1||!([null,'match','reserve'] as any[]).includes(bucket)) return reply.code(400).send({error:'invalid'});
    const r=await q(`UPDATE hire_pipeline p SET guided_bucket=$2
      FROM hire_vacancies v,hire_applicants a WHERE p.id=$1 AND v.id=p.vacancy_id AND v.guided
      AND a.id=p.applicant_id AND NOT a.do_not_contact
      AND p.flow_step NOT IN ('hired','rejected') RETURNING p.id`,[id,bucket]);
    return r.rowCount?{ok:true}:reply.code(404).send({error:'not_found'});
  });

  app.post('/api/hire/workflow/:id/do-not-contact',hr,async(req,reply)=>{
    const id=Number((req.params as any).id), b=(req.body??{}) as any;
    const reason=typeof b.reason==='string'?b.reason.trim().slice(0,1000):'';
    if(!Number.isInteger(id)||id<1||!reason) return reply.code(400).send({error:'reason_required'});
    const me=req.user!;
    const result=await tx(async c=>{
      const p=(await c.query(`SELECT p.id,p.applicant_id,p.guided_bucket,v.guided,a.do_not_contact
        FROM hire_pipeline p JOIN hire_vacancies v ON v.id=p.vacancy_id JOIN hire_applicants a ON a.id=p.applicant_id
        WHERE p.id=$1 FOR UPDATE OF p,a`,[id])).rows[0];
      if(!p?.guided) return 'not_found';
      if(p.guided_bucket!=='reserve'&&!(await c.query(`SELECT 1 FROM hire_ai_reviews ar WHERE ar.pipeline_id=$1
        AND ar.id=(SELECT max(latest.id) FROM hire_ai_reviews latest WHERE latest.pipeline_id=$1 AND latest.result->>'kind' IS DISTINCT FROM 'screen')
        AND ar.result->>'recommendation'='reserve'`,[id])).rows.length) return 'not_found';
      if(p.do_not_contact) return 'already';
      await c.query(`UPDATE hire_applicants SET do_not_contact=true,do_not_contact_reason=$2,
        do_not_contact_at=now(),do_not_contact_by=$3,updated_at=now() WHERE id=$1`,[p.applicant_id,reason,me.id]);
      await c.query(`UPDATE hire_pipeline SET guided_bucket=NULL WHERE applicant_id=$1`,[p.applicant_id]);
      await c.query(`UPDATE hire_interviews SET status='cancelled' WHERE pipeline_id IN
        (SELECT id FROM hire_pipeline WHERE applicant_id=$1) AND status='planned'`,[p.applicant_id]);
      await c.query(`UPDATE hire_approvals SET status='rejected',reason=$2,decided_at=now()
        WHERE status='pending' AND pipeline_id IN (SELECT id FROM hire_pipeline WHERE applicant_id=$1)`,[p.applicant_id,reason]);
      await c.query(`INSERT INTO hire_flow_log(pipeline_id,step,note,by_id) VALUES($1,'do_not_contact',$2,$3)`,[id,reason,me.id]);
      return null;
    });
    return result?reply.code(result==='not_found'?404:409).send({error:result}):{ok:true};
  });

  // HR moves a guided candidate one step; which moves exist and what they check lives in hire-flow.ts (FLOW).
  app.post('/api/hire/workflow/:id/action',hr,async(req,reply)=>{
    const b = (req.body ?? {}) as any, id=Number((req.params as any).id), me=req.user!;
    const note=typeof b.note==='string' ? b.note.trim().slice(0,4000) : '';
    try {
      const result=await tx(async c=>{
        const p=(await c.query(`SELECT p.*,v.guided,v.state,a.do_not_contact FROM hire_pipeline p JOIN hire_vacancies v ON v.id=p.vacancy_id
          JOIN hire_applicants a ON a.id=p.applicant_id
          WHERE p.id=$1 FOR UPDATE OF p`,[id])).rows[0];
        if(!p?.guided) return 'not_found';
        if(p.do_not_contact) return 'closed';
        if(p.user_id || p.state!=='open' || ['hired','rejected'].includes(p.flow_step)) return 'closed';
        await transition(c,id,String(b.action??''),me.id,{note,input:{start_date:b.start_date},today:tzDate(),via:'action'});
        return null;
      });
      return result ? reply.code(result==='not_found'?404:409).send({error:result}) : {ok:true};
    } catch(e) {
      if(e instanceof FlowError) return reply.code(e.status).send({error:e.code});
      throw e;
    }
  });
}
