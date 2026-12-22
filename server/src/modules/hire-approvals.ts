import { FlowError, transition, validStartDate } from '../hire-flow.js';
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

/** A refused workflow move rolls the transaction back and answers like the endpoint's own checks. */
const flowResult = <T,>(p: Promise<T>): Promise<T | { error: string; code: number }> =>
  p.catch((e) => { if (e instanceof FlowError) return { error: e.code, code: e.status }; throw e; });

// Legacy hiring stays usable; once submitted, this pipeline requires its decision.
export async function approvalBlocked(pid: number) {
  const r = (await q('SELECT status FROM hire_approvals WHERE pipeline_id=$1 ORDER BY id DESC LIMIT 1', [pid])).rows[0];
  return !!r && r.status !== 'approved';
}

export async function hireApprovalRoutes(app: FastifyInstance) {
  // «Mening qarorlarim»: everything waiting for this person's decision — vacancy requests and candidates — oldest first.
  app.get('/api/hire/decisions', access, async (req) => {
    const u = req.user!;
    const requests = (await q(`SELECT r.id, r.data, r.created_at, COALESCE(ru.name,'удалённый сотрудник') AS requester,
        d.name_ru AS dept_ru, d.name_uz AS dept_uz
      FROM hire_request_approvals ra JOIN hire_requests r ON r.id=ra.request_id LEFT JOIN users ru ON ru.id=r.requester_id
      LEFT JOIN departments d ON d.id = CASE WHEN (r.data->>'dept_id') ~ '^[0-9]+$' THEN (r.data->>'dept_id')::int END
      WHERE ra.reviewer_id=$1 AND ra.status='pending' AND r.status='new'
      ORDER BY r.created_at, r.id`, [u.id])).rows;
    // guided candidates are decided by a department head only (see the decision endpoint)
    const candidates = (await q(`SELECT h.id AS approval_id, h.kind, h.pipeline_id, h.summary, h.snapshot, h.created_at, COALESCE(sb.name,'удалённый сотрудник') AS submitted_name,
        p.applicant_id, p.vacancy_id, p.flow_step, a.first_name, a.last_name, v.title, v.guided,
        (SELECT json_build_object('id',r.id,'mime',r.mime,'filename',r.filename) FROM hire_resumes r
          WHERE r.applicant_id=p.applicant_id ORDER BY r.id DESC LIMIT 1) AS resume
      FROM hire_approvals h JOIN hire_pipeline p ON p.id=h.pipeline_id JOIN hire_applicants a ON a.id=p.applicant_id
      JOIN hire_vacancies v ON v.id=p.vacancy_id LEFT JOIN users sb ON sb.id=h.submitted_by
      WHERE h.reviewer_id=$1 AND h.status='pending' AND v.state<>'closed' AND NOT a.anonymized AND NOT a.do_not_contact
        AND a.user_id IS DISTINCT FROM $1 AND (NOT v.guided OR ($2::boolean AND p.flow_step = CASE h.kind WHEN 'resume' THEN 'review' ELSE 'decision' END))
      ORDER BY h.created_at, h.id`, [u.id, u.roles.includes('head')])).rows;
    return { requests, candidates, today: tzDate() };
  });

  app.get('/api/hire/approval-reviewers', hr, async (req) => ({ reviewers: (await q(
    `SELECT u.id,u.name,u.position FROM users u WHERE ${eligible} AND u.id<>$1 ORDER BY u.name`, [req.user!.id])).rows }));

  app.get('/api/hire/approvals', access, async (req) => {
    const u = req.user!, b = req.query as { pipeline_id?: string; status?: string };
    const pid = b.pipeline_id ? Number(b.pipeline_id) : null;
    if (pid !== null && !Number.isSafeInteger(pid)) return { approvals: [] };
    return { approvals: (await q(`SELECT h.*,a.first_name,a.last_name,v.title AS vacancy_title,
      COALESCE(s.name,'удалённый сотрудник') AS submitted_name,COALESCE(r.name,'удалённый сотрудник') AS reviewer_name FROM hire_approvals h
      JOIN hire_pipeline p ON p.id=h.pipeline_id JOIN hire_applicants a ON a.id=p.applicant_id
      JOIN hire_vacancies v ON v.id=p.vacancy_id LEFT JOIN users s ON s.id=h.submitted_by LEFT JOIN users r ON r.id=h.reviewer_id
      WHERE NOT a.anonymized AND ($1::boolean OR h.reviewer_id=$2) AND a.user_id IS DISTINCT FROM $2
      AND ($3::int IS NULL OR h.pipeline_id=$3) AND ($4::text IS NULL OR h.status=$4)
      ORDER BY h.id DESC LIMIT 200`, [recruiters(u), u.id, pid, ['pending','approved','rejected'].includes(b.status ?? '') ? b.status : null])).rows };
  });

  app.post('/api/hire/pipeline/:id/approval', hr, async (req, reply) => {
    const pid = Number((req.params as any).id), b = (req.body ?? {}) as any;
    const summary = typeof b.summary === 'string' ? b.summary.trim() : '';
    // 'resume': the head looks at the resume before the call (from «Резюме»/«Подходят»); otherwise the final decision after the interview
    const kind = b.kind === 'resume' ? 'resume' : 'hire';
    const reviewer = Number(b.reviewer_id), me = req.user!.id;
    if (!Number.isSafeInteger(pid) || !Number.isSafeInteger(reviewer) || !summary || summary.length > 4000 || reviewer === me)
      return reply.code(400).send({ error: 'invalid' });
    const result = await flowResult(tx(async (c) => {
      const p = (await c.query(`SELECT p.*,a.first_name,a.last_name,a.user_id AS applicant_user_id,a.anonymized,a.do_not_contact,
        v.title,v.description,v.state,v.guided,s.type,
        v.hiring_manager_id AS hiring_head_id
        FROM hire_pipeline p JOIN hire_applicants a ON a.id=p.applicant_id
        JOIN hire_vacancies v ON v.id=p.vacancy_id JOIN hire_statuses s ON s.id=p.status_id WHERE p.id=$1 FOR UPDATE OF p`, [pid])).rows[0];
      if (!p || p.anonymized) return { error: 'not_found', code: 404 };
      if (p.do_not_contact) return {error:'do_not_contact',code:409};
      if (p.guided) {
        if (!hasRole(req.user!,'hr')) return {error:'forbidden',code:403};
        if (p.flow_step !== (kind === 'resume' ? 'resume' : 'interview')) return {error:'guided_workflow',code:409};
        // the board's «Решение руководителя»: HR writes how the interview went in the same form — the meeting is marked held
        const ivOutcome = typeof b.interview_outcome === 'string' ? b.interview_outcome.trim().slice(0, 2000) : '';
        if (kind === 'hire' && ivOutcome) {
          const held = (await c.query(`UPDATE hire_interviews SET status='done',outcome=$2 WHERE pipeline_id=$1 AND status='planned' AND kind<>'phone' RETURNING id`, [pid, ivOutcome])).rows.length;
          if (!held) {
            const last = (await c.query(`SELECT id FROM hire_interviews WHERE pipeline_id=$1 AND status='done' AND kind<>'phone' ORDER BY starts_at DESC LIMIT 1`, [pid])).rows[0];
            if (last) await c.query('UPDATE hire_interviews SET outcome=$2 WHERE id=$1', [last.id, ivOutcome]);
            else {
              const iv = (await c.query(`INSERT INTO hire_interviews(pipeline_id,starts_at,duration_min,place,link,note,created_by,kind,status,outcome)
                VALUES($1,now(),60,'','','',$2,'office','done',$3) RETURNING id`, [pid, me, ivOutcome])).rows[0].id;
              await c.query('INSERT INTO hire_interview_people(interview_id,user_id) VALUES($1,$2)', [iv, me]);
            }
          }
          await c.query(`INSERT INTO hire_flow_log(pipeline_id,step,note,by_id) VALUES($1,'interview_done',$2,$3)`, [pid, ivOutcome, me]);
        }
        if (kind === 'hire' && (!(await c.query(`SELECT 1 FROM hire_interviews WHERE pipeline_id=$1 AND kind<>'phone' AND status='done' AND length(trim(outcome))>0`,[pid])).rows.length
          || (await c.query(`SELECT 1 FROM hire_interviews WHERE pipeline_id=$1 AND status='planned'`,[pid])).rows.length)) return {error:'interview_required',code:409};
        if (p.hiring_head_id !== reviewer || !(await c.query(`SELECT 1 FROM user_roles r JOIN users u ON u.id=r.user_id
          WHERE r.user_id=$1 AND r.role='head' AND u.active AND u.employment<>'dismissed' AND NOT u.is_system`,[reviewer])).rows.length)
          return {error:'invalid',code:400};
        if (b.status === 'approved' && !validStartDate(b.start_date, tzDate())) return {error:'invalid',code:400};
      }
      if (p.state === 'closed' || p.user_id || p.type === 'hired') return { error: 'closed', code: 409 };
      if (p.applicant_user_id === reviewer || p.applicant_user_id === me) return { error: 'forbidden', code: 403 };
      if (!(await c.query(`SELECT 1 FROM users u WHERE u.id=$1 AND ${eligible}`, [reviewer])).rows.length)
        return { error: 'invalid', code: 400 };
      const last = (await c.query('SELECT status FROM hire_approvals WHERE pipeline_id=$1 AND kind=$2 ORDER BY id DESC LIMIT 1', [pid, kind])).rows[0];
      if (last && last.status !== 'rejected') return { error: 'stale', code: 409 };
      const profile = (await c.query('SELECT * FROM hire_applicant_profile WHERE applicant_id=$1', [p.applicant_id])).rows[0];
      const review = (await c.query(`SELECT * FROM hire_ai_reviews WHERE pipeline_id=$1 AND result->>'kind' IS DISTINCT FROM 'screen' ORDER BY id DESC LIMIT 1`, [pid])).rows[0];
      if (kind === 'resume' && !p.guided) return { error: 'guided_workflow', code: 409 };
      if (!p.guided && (!profile || !review)) return { error: 'approval_ai_required', code: 409 };
      if (profile && review && (new Date(profile.updated_at) > new Date(review.created_at) || (await c.query(
        'SELECT 1 FROM hire_resumes WHERE applicant_id=$1 AND created_at>$2', [p.applicant_id, review.created_at])).rows.length))
        return { error: 'approval_ai_stale', code: 409 };
      const interviews=(await c.query("SELECT kind,starts_at,outcome FROM hire_interviews WHERE pipeline_id=$1 AND status='done' ORDER BY starts_at",[pid])).rows;
      const snapshot = { interviews, applicant_id: p.applicant_id, name: [p.last_name,p.first_name].filter(Boolean).join(' '),
        vacancy_title: p.title, requirements: p.description, profile: profile ? { data: profile.data, raw_text: profile.raw_text, source: profile.source } : null,
        review: review ? { id: review.id, result: review.result, created_at: review.created_at } : null };
      const row = (await c.query(`INSERT INTO hire_approvals(pipeline_id,submitted_by,reviewer_id,summary,snapshot,kind)
        VALUES($1,$2,$3,$4,$5,$6) RETURNING *`, [pid,me,reviewer,summary,JSON.stringify(snapshot),kind])).rows[0];
      // Portal-only notification. Never contact the applicant or invoke candidate messaging.
      await c.query(`INSERT INTO notifications(user_id,kind,title,body,link) VALUES($1,'hire',$2,$3,'#/team/hire?tab=decisions')`,
        [reviewer,kind === 'resume' ? 'Rezyume ko‘rib chiqish uchun / Резюме на просмотр' : 'Номзод тасдиғи / Кандидат на согласование',snapshot.name + ' · ' + p.title]);
      if (p.guided) {
        await transition(c,pid,kind === 'resume' ? 'review' : 'submit',me,{note:summary,today:tzDate()});
      }
      await c.query('UPDATE hire_offers SET token=NULL,token_expires=NULL WHERE pipeline_id=$1', [pid]);
      return { approval: row };
    }));
    return 'error' in result ? reply.code(result.code!).send({ error: result.error }) : result;
  });

  app.post('/api/hire/approvals/:id/decision', access, async (req, reply) => {
    const id = Number((req.params as any).id), b = (req.body ?? {}) as any;
    const reason = typeof b.reason === 'string' ? b.reason.trim() : '';
    if (!Number.isSafeInteger(id) || !['approved','rejected'].includes(b.status) || reason.length > 2000 || (b.status === 'rejected' && !reason))
      return reply.code(400).send({ error: 'reason_required' });
    const result = await flowResult(tx(async (c) => {
      const h = (await c.query(`SELECT h.*,a.user_id AS applicant_user_id,a.anonymized,a.do_not_contact,a.first_name,a.last_name,v.title,v.state,v.guided,p.flow_step FROM hire_approvals h
        JOIN hire_pipeline p ON p.id=h.pipeline_id JOIN hire_applicants a ON a.id=p.applicant_id
        JOIN hire_vacancies v ON v.id=p.vacancy_id WHERE h.id=$1 FOR UPDATE OF p,h`, [id])).rows[0];
      if (!h || h.reviewer_id !== req.user!.id || h.applicant_user_id === req.user!.id || h.anonymized) return { error: 'not_found', code: 404 };
      if (h.do_not_contact) return {error:'do_not_contact',code:409};
      const resume = h.kind === 'resume';
      if (h.guided && (!req.user!.roles.includes('head') || h.flow_step!==(resume ? 'review' : 'decision'))) return {error:'forbidden',code:403};
      if (h.status !== 'pending' || h.state === 'closed') return { error: 'stale', code: 409 };
      if (h.guided && !resume && b.status === 'approved' && !validStartDate(b.start_date, tzDate())) return {error:'invalid',code:400};
      await c.query('UPDATE hire_approvals SET status=$2,reason=$3,decided_at=now() WHERE id=$1', [id,b.status,reason]);
      if (resume) {
        // resume look: invited → HR calls (Звонок); not invited → Отказ with the head's reason
        await transition(c,h.pipeline_id,b.status==='approved'?'review_ok':'review_no',req.user!.id,{note:reason,today:tzDate()});
        await c.query(`INSERT INTO notifications(user_id,kind,title,body,link) VALUES($1,'hire',$2,$3,'#/team/hire?tab=queue')`,
          [h.submitted_by,b.status === 'approved' ? 'Rahbar suhbatga chaqirishni tasdiqladi / Руководитель: пригласить на собеседование' : 'Rahbar rezyumeni rad etdi / Руководитель отклонил резюме',
            [h.last_name,h.first_name].filter(Boolean).join(' ') + ' · ' + h.title + (reason ? ' · ' + reason : '')]);
        return { ok: true };
      }
      if (h.guided) {
        await transition(c,h.pipeline_id,b.status==='approved'?'approve':'decline',req.user!.id,{note:reason,input:{start_date:b.start_date},today:tzDate()});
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
    }));
    return 'error' in result ? reply.code(result.code!).send({ error: result.error }) : result;
  });
}
