import { setHireStep } from '../hire-flow.js';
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
    const rows = (await q(`SELECT p.*,a.first_name,a.last_name,a.phone,v.title,v.state AS vacancy_state,
      ARRAY(SELECT r.requester_id FROM hire_requests r WHERE r.vacancy_id=p.vacancy_id AND r.status='accepted' ORDER BY r.id LIMIT 1) AS head_ids,
      h.id AS approval_id,h.status AS approval_status,h.reviewer_id,h.summary AS approval_summary,h.snapshot,h.reason AS decision_reason,
      EXISTS(SELECT 1 FROM hire_resumes r WHERE r.applicant_id=p.applicant_id) AS has_resume,
      (SELECT ar.result->>'recommendation' FROM hire_ai_reviews ar WHERE ar.pipeline_id=p.id AND ar.result->>'kind' IS DISTINCT FROM 'screen'
        ORDER BY ar.id DESC LIMIT 1) AS ai_recommendation,
      EXISTS(SELECT 1 FROM hire_ai_reviews ar WHERE ar.pipeline_id=p.id AND ar.result->>'kind' IS DISTINCT FROM 'screen'
        AND NOT EXISTS(SELECT 1 FROM hire_resumes r WHERE r.applicant_id=p.applicant_id AND r.created_at>ar.created_at)
        AND NOT EXISTS(SELECT 1 FROM hire_applicant_profile pr WHERE pr.applicant_id=p.applicant_id AND pr.updated_at>ar.created_at)) AS has_ai
      FROM hire_pipeline p JOIN hire_applicants a ON a.id=p.applicant_id JOIN hire_vacancies v ON v.id=p.vacancy_id
      LEFT JOIN LATERAL(SELECT * FROM hire_approvals WHERE pipeline_id=p.id ORDER BY id DESC LIMIT 1) h ON true
      WHERE v.guided AND NOT a.anonymized AND NOT a.do_not_contact AND a.user_id IS DISTINCT FROM $2 AND ${visible}
      AND ($1::boolean OR $4::boolean OR p.user_id IS NOT NULL OR NOT EXISTS(SELECT 1 FROM users cu WHERE cu.id=a.user_id AND (cu.manager_id=$2 OR cu.node_id=ANY($3::int[]))))
      ORDER BY p.created_at DESC`,[all,u.id,u.branch_nodes,onboardingAdmin])).rows;
    const ids = rows.map(r=>r.id);
    const interviews = ids.length ? (await q(`SELECT i.*,a.first_name,a.last_name,v.title AS vacancy_title FROM hire_interviews i
      JOIN hire_pipeline p ON p.id=i.pipeline_id JOIN hire_applicants a ON a.id=p.applicant_id
      JOIN hire_vacancies v ON v.id=p.vacancy_id WHERE i.pipeline_id=ANY($1::int[]) ORDER BY i.starts_at`,[ids])).rows : [];
    const history = ids.length ? (await q(`SELECT l.*,u.name AS author FROM hire_flow_log l JOIN users u ON u.id=l.by_id
      WHERE pipeline_id=ANY($1::int[]) ORDER BY l.id DESC`,[ids])).rows : [];
    const heads = (await q(`SELECT DISTINCT u.id,u.name FROM users u JOIN user_roles r ON r.user_id=u.id AND r.role='head'
      WHERE u.active AND u.employment<>'dismissed' AND NOT u.is_system ORDER BY u.name`)).rows;
    const vacancies = all ? (await q(`SELECT id,title,node_id,state FROM hire_vacancies
      WHERE guided ORDER BY created_at DESC`)).rows : [];
    return { pipelines:rows, interviews, history, heads, vacancies, today:tzDate() };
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

  app.post('/api/hire/workflow/:id/action',hr,async(req,reply)=>{
    const b = (req.body ?? {}) as any, id=Number((req.params as any).id), me=req.user!;
    const note=typeof b.note==='string' ? b.note.trim().slice(0,4000) : '';
    const result=await tx(async c=>{
      const p=(await c.query(`SELECT p.*,v.guided,v.state,a.do_not_contact FROM hire_pipeline p JOIN hire_vacancies v ON v.id=p.vacancy_id
        JOIN hire_applicants a ON a.id=p.applicant_id
        WHERE p.id=$1 FOR UPDATE OF p`,[id])).rows[0];
      if(!p?.guided) return 'not_found';
      if(p.do_not_contact) return 'closed';
      if(p.user_id || p.state!=='open' || ['hired','rejected'].includes(p.flow_step)) return 'closed';
      let step='';
      if(b.action==='screen' && p.flow_step==='resume') {
        const ai=(await c.query(`SELECT ar.id FROM hire_ai_reviews ar WHERE ar.pipeline_id=$1 AND ar.result->>'kind' IS DISTINCT FROM 'screen'
          AND EXISTS(SELECT 1 FROM hire_resumes r WHERE r.applicant_id=$2)
          AND NOT EXISTS(SELECT 1 FROM hire_resumes r WHERE r.applicant_id=$2 AND r.created_at>ar.created_at)
          AND NOT EXISTS(SELECT 1 FROM hire_applicant_profile pr WHERE pr.applicant_id=$2 AND pr.updated_at>ar.created_at)
          ORDER BY ar.id DESC LIMIT 1`,[id,p.applicant_id])).rows[0];
        if(!ai) return 'approval_ai_required';
        step='phone';
      } else if(b.action==='call' && p.flow_step==='resume') {
        step='phone';
      } else if(b.action==='phone' && p.flow_step==='phone') {
        if(!note) return 'reason_required';
        if ((await c.query("SELECT 1 FROM hire_interviews WHERE pipeline_id=$1 AND status='planned'",[id])).rows.length) return 'interview_pending';
        await c.query('UPDATE hire_pipeline SET phone_summary=$2 WHERE id=$1',[id,note]);
        step='interview';
      } else if(b.action==='start' && p.flow_step==='approved') {
        const date=String(b.start_date??'');
        if(!/^\d{4}-\d{2}-\d{2}$/.test(date) || Number.isNaN(Date.parse(date)) || new Date(date).toISOString().slice(0,10)!==date || date<tzDate()) return 'invalid';
        await c.query('UPDATE hire_pipeline SET start_date=$2 WHERE id=$1',[id,date]);
        await c.query(`INSERT INTO notifications(user_id,kind,title,body,link)
          SELECT u.id,'hire','Ishga chiqish / Выход сотрудника',$1,'#/team/hire?tab=ready' FROM users u
          WHERE u.active AND EXISTS(SELECT 1 FROM user_roles r WHERE r.user_id=u.id AND r.role='admin')`,[`#${id} · ${date}`]);
        step='ready';
      } else if(b.action==='reject' && ['resume','phone','interview'].includes(p.flow_step)) {
        if(!note) return 'reason_required';
        step='rejected';
        await c.query(`UPDATE hire_interviews SET status='cancelled' WHERE pipeline_id=$1 AND status='planned'`,[id]);
      } else return 'stale';
      await setHireStep(c,id,step,me.id,note);
      return null;
    });
    return result ? reply.code(result==='not_found'?404:409).send({error:result}) : {ok:true};
  });
}
