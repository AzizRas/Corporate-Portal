import { FlowError, UNDO_SECONDS, transition, undoMove, undoable } from '../hire-flow.js';
import type { FastifyInstance } from 'fastify';
import { requireRole } from '../auth.js';
import { q, tx } from '../db.js';
import { getSetting, setSetting, tzDate } from '../settings.js';
import { config } from '../config.js';
import { notify } from '../notify.js';
import { wallToUtc } from './hire.js';

const access = { preHandler: requireRole('hr','head') };
const hr = { preHandler: requireRole('hr') };
const visible = `( $1::boolean OR ($4::boolean AND p.flow_step='ready') OR EXISTS(SELECT 1 FROM hire_vacancy_members m WHERE m.vacancy_id=p.vacancy_id AND m.user_id=$2 AND m.role='hm') )`;

// ── HR work queue ──
// One row per candidate HR has to deal with, sorted by urgency. Buckets (first match wins):
//   today    — a planned meeting today or earlier          later  — postponed by HR (queue_snoozed_until)
//   waiting  — a planned meeting, or the head/admin acts next   review — new and missing a resume or contacts
//   overdue  — past the step deadline (guided: due_at; board vacancies: the stage's max_days)
//   today    — the step deadline is today                  new    — new candidate     work — everything else
export const QUEUE_BUCKETS = ['overdue', 'today', 'review', 'new', 'work', 'waiting', 'later'] as const;
export type QueueBucket = (typeof QUEUE_BUCKETS)[number];

const QUEUE_SQL = `WITH base AS (
  SELECT p.id,p.applicant_id,p.vacancy_id,p.flow_step,p.status_id,p.status_changed_at,p.created_at,p.phone_summary,
    p.waiting_on,p.due_at,p.step_entered_at,p.ai_state,p.queue_snoozed_until::text AS queue_date,
    a.first_name,a.last_name,a.phone,a.email,v.title,v.guided,s.type AS stage_type,s.max_days,
    CASE WHEN v.hiring_manager_id IS NULL THEN '{}'::int[] ELSE ARRAY[v.hiring_manager_id] END AS head_ids,
    COALESCE((SELECT json_agg(json_build_object('id',hu.id,'name',hu.name)) FROM users hu WHERE hu.id=v.hiring_manager_id AND hu.active
      AND hu.employment<>'dismissed' AND NOT hu.is_system AND EXISTS(SELECT 1 FROM user_roles r WHERE r.user_id=hu.id AND r.role='head')),'[]') AS heads,
    h.id AS approval_id,h.status AS approval_status,h.summary AS approval_summary,h.reason AS decision_reason,
    EXISTS(SELECT 1 FROM hire_resumes r WHERE r.applicant_id=p.applicant_id) AS has_resume,
    EXISTS(SELECT 1 FROM hire_interviews i WHERE i.pipeline_id=p.id AND i.status='done' AND i.kind<>'phone') AS completed_interview,
    COALESCE((SELECT json_agg(json_build_object('id',i.id,'starts_at',i.starts_at,'outcome',i.outcome) ORDER BY i.starts_at)
      FROM hire_interviews i WHERE i.pipeline_id=p.id AND i.outcome<>''),'[]') AS outcomes,
    m.meeting, m.starts_at AS meeting_at,
    (CASE WHEN v.guided THEN p.flow_step='resume' ELSE s.type='new' END) AS fresh,
    (CASE WHEN v.guided THEN p.due_at < now()
          ELSE s.max_days IS NOT NULL AND p.status_changed_at + s.max_days * interval '1 day' < now() END) AS overdue
  FROM hire_pipeline p JOIN hire_applicants a ON a.id=p.applicant_id JOIN hire_vacancies v ON v.id=p.vacancy_id
  JOIN hire_statuses s ON s.id=p.status_id
  LEFT JOIN LATERAL (SELECT id,status,summary,reason FROM hire_approvals WHERE pipeline_id=p.id ORDER BY id DESC LIMIT 1) h ON true
  LEFT JOIN LATERAL (SELECT json_build_object('id',i.id,'pipeline_id',i.pipeline_id,'starts_at',i.starts_at,'status',i.status,'kind',i.kind,
      'first_name',a.first_name,'last_name',a.last_name) AS meeting, i.starts_at
    FROM hire_interviews i WHERE i.pipeline_id=p.id AND i.status='planned' ORDER BY i.starts_at,i.id LIMIT 1) m ON true
  WHERE v.state='open' AND (v.guided OR s.type NOT IN ('hired','rejected')) AND NOT (v.guided AND p.flow_step IN ('hired','rejected'))
    AND p.user_id IS NULL AND NOT a.anonymized AND NOT a.do_not_contact AND a.user_id IS DISTINCT FROM $1
    AND ($2::int IS NULL OR p.vacancy_id=$2)
), q AS (
  SELECT base.*, CASE
    WHEN meeting_at IS NOT NULL AND (meeting_at AT TIME ZONE $4)::date <= $3::date THEN 'today'
    WHEN queue_date IS NOT NULL AND queue_date::date > $3::date THEN 'later'
    WHEN meeting_at IS NOT NULL OR (guided AND flow_step IN ('review','decision','ready')) THEN 'waiting'
    WHEN fresh AND (NOT has_resume OR (COALESCE(phone,'')='' AND COALESCE(email,'')='')) THEN 'review'
    WHEN overdue THEN 'overdue'
    WHEN guided AND due_at IS NOT NULL AND (due_at AT TIME ZONE $4)::date <= $3::date THEN 'today'
    WHEN fresh THEN 'new'
    ELSE 'work' END AS bucket
  FROM base
)`;
const QUEUE_ORDER = `array_position($5::text[], bucket),
  COALESCE(meeting_at, CASE WHEN bucket IN ('overdue','today') THEN due_at END, created_at), id`;

export async function hireQueue(me: number, opts: { vacancy?: number | null; bucket?: string | null; limit?: number; offset?: number } = {}) {
  const limit = Math.min(Math.max(Math.trunc(opts.limit ?? 50) || 50, 1), 200), offset = Math.max(Math.trunc(opts.offset ?? 0) || 0, 0);
  const bucket = opts.bucket && (QUEUE_BUCKETS as readonly string[]).includes(opts.bucket) ? opts.bucket : null;
  const params = [me, opts.vacancy || null, tzDate(), config.tz, QUEUE_BUCKETS];
  const rows = (await q(`${QUEUE_SQL} SELECT * FROM q WHERE ($6::text IS NULL OR bucket=$6) ORDER BY ${QUEUE_ORDER} LIMIT $7 OFFSET $8`,
    [...params, bucket, limit + 1, offset])).rows;
  const counts = Object.fromEntries(QUEUE_BUCKETS.map((b) => [b, 0])) as Record<QueueBucket, number>;
  for (const r of (await q(`${QUEUE_SQL} SELECT bucket,count(*)::int AS n FROM q GROUP BY bucket`, params.slice(0, 4))).rows) counts[r.bucket as QueueBucket] = r.n;
  const more = rows.length > limit;
  return { pipelines: rows.slice(0, limit), counts, total: Object.values(counts).reduce((s, n) => s + n, 0), next_offset: more ? offset + limit : null };
}

/** Morning reminder (once a day, after 9:00 company time): HR — overdue and due today; heads — decisions waiting; admins — hires to register. */
export async function hireSlaDigest(now = new Date()): Promise<number> {
  const day = new Intl.DateTimeFormat('en-CA', { timeZone: config.tz }).format(now);
  const hour = Number(new Intl.DateTimeFormat('en-GB', { timeZone: config.tz, hour: '2-digit', hourCycle: 'h23' }).format(now));
  if (hour < 9 || (await getSetting<string>('hire_sla_digest_day', '')) === day) return 0;
  await setSetting('hire_sla_digest_day', day);
  const rows = (await q(`SELECT p.waiting_on, CASE p.waiting_on WHEN 'hr' THEN v.owner_id WHEN 'head' THEN v.hiring_manager_id END AS recipient,
      count(*) FILTER (WHERE p.due_at < $1)::int AS overdue,
      count(*) FILTER (WHERE p.due_at >= $1 AND (p.due_at AT TIME ZONE $3)::date <= $2::date)::int AS due_today,
      count(*)::int AS waiting,
      max(GREATEST(0, ($2::date - (p.step_entered_at AT TIME ZONE $3)::date)))::int AS oldest_days
    FROM hire_pipeline p JOIN hire_vacancies v ON v.id=p.vacancy_id JOIN hire_applicants a ON a.id=p.applicant_id
    WHERE v.guided AND v.state='open' AND p.waiting_on IS NOT NULL AND p.user_id IS NULL AND NOT a.anonymized AND NOT a.do_not_contact
      AND (p.queue_snoozed_until IS NULL OR p.queue_snoozed_until <= $2::date)
    GROUP BY 1,2`, [now, day, config.tz])).rows;
  const admins = (await q(`SELECT u.id FROM users u WHERE u.active AND EXISTS(SELECT 1 FROM user_roles r WHERE r.user_id=u.id AND r.role='admin')`)).rows.map((r) => r.id as number);
  let sent = 0;
  for (const r of rows) {
    if (r.waiting_on === 'hr' && r.recipient && (r.overdue || r.due_today)) {
      await notify([r.recipient], 'hire', `⏱ Yollash navbati / Очередь подбора`,
        `Muddati o‘tgan: ${r.overdue}, bugun: ${r.due_today} · Просрочено: ${r.overdue}, сегодня: ${r.due_today}`, '#/team/hire?tab=queue');
      sent++;
    } else if (r.waiting_on === 'head' && r.recipient) {
      await notify([r.recipient], 'hire', `Qaroringizni ${r.waiting} nomzod kutmoqda / Ваше решение ждут кандидаты: ${r.waiting}`,
        `Eng uzog‘i ${r.oldest_days} kun · Дольше всех: ${r.oldest_days} дн.`, '#/team/hire?tab=decisions');
      sent++;
    } else if (r.waiting_on === 'admin' && admins.length) {
      await notify(admins, 'hire', `Rasmiylashtirish kutmoqda: ${r.waiting} / Ждут оформления: ${r.waiting}`,
        r.overdue ? `Muddati o‘tgan: ${r.overdue} · Просрочено: ${r.overdue}` : '', '#/team/hire?tab=ready');
      sent++;
    }
  }
  return sent;
}

export async function hireWorkflowRoutes(app: FastifyInstance) {
  app.get('/api/hire/queue', hr, async (req, reply) => {
    if (!req.user!.roles.includes('hr')) return reply.code(403).send({ error: 'forbidden' });
    const b = (req.query ?? {}) as { vacancy?: string; bucket?: string; limit?: string; offset?: string };
    const vacancy = Number(b.vacancy) || null;
    const [queue, vacancies] = await Promise.all([
      hireQueue(req.user!.id, { vacancy, bucket: b.bucket, limit: Number(b.limit) || 50, offset: Number(b.offset) || 0 }),
      q(`SELECT id,title,node_id,state,hh_url FROM hire_vacancies WHERE state='open' ORDER BY created_at DESC`).then((r) => r.rows),
    ]);
    return { ...queue, vacancies, today: tzDate() };
  });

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
    const history = !queue && ids.length ? (await q(`SELECT l.*,COALESCE(u.name,'удалённый сотрудник') AS author FROM hire_flow_log l LEFT JOIN users u ON u.id=l.by_id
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
    // the board's move to «Собеседование» books the meeting in the same step: date and time, place or link, the head if asked
    const iv=b.interview && typeof b.interview==='object' ? b.interview : null;
    const ivStart=iv ? wallToUtc(iv.starts_local) : null;
    if(iv && (!ivStart || ivStart.getTime()<=Date.now() || (iv.link && !/^https?:\/\//i.test(String(iv.link))))) return reply.code(400).send({error:'invalid',field:'interview'});
    let booked:{people:number[]}|null=null;
    try {
      const result=await tx(async c=>{
        const p=(await c.query(`SELECT p.*,v.guided,v.state,a.do_not_contact FROM hire_pipeline p JOIN hire_vacancies v ON v.id=p.vacancy_id
          JOIN hire_applicants a ON a.id=p.applicant_id
          WHERE p.id=$1 FOR UPDATE OF p`,[id])).rows[0];
        if(!p?.guided) return 'not_found';
        if(p.do_not_contact) return 'closed';
        // a closed vacancy takes no more moves, except for a person already approved and not yet onboarded
        if(p.user_id || (p.state!=='open' && p.flow_step!=='ready') || ['hired','rejected'].includes(p.flow_step)) return 'closed';
        const to=await transition(c,id,String(b.action??''),me.id,{note,input:{start_date:b.start_date,reason_id:b.reason_id},today:tzDate(),via:'action'});
        if(iv && to==='interview'){
          const kind=iv.kind==='online' ? 'online' : 'office', dur=Math.max(5,Math.min(600,Number(iv.duration_min)||60));
          const head=iv.with_head ? (await c.query(`SELECT v.hiring_manager_id AS id FROM hire_vacancies v JOIN users u ON u.id=v.hiring_manager_id AND u.active
            WHERE v.id=$1 AND v.hiring_manager_id<>$2`,[p.vacancy_id,me.id])).rows[0]?.id : null;
          const people=[me.id,...(head ? [head as number] : [])];
          const ivId=(await c.query(`INSERT INTO hire_interviews(pipeline_id,starts_at,duration_min,place,link,note,created_by,kind) VALUES($1,$2,$3,$4,$5,'',$6,$7) RETURNING id`,
            [id,ivStart,dur,String(iv.place??'').slice(0,200),String(iv.link??'').slice(0,300),me.id,kind])).rows[0].id;
          for(const uid of people) await c.query('INSERT INTO hire_interview_people(interview_id,user_id) VALUES($1,$2)',[ivId,uid]);
          booked={people};
        }
        const log=(await c.query('SELECT max(id) AS id FROM hire_flow_log WHERE pipeline_id=$1',[id])).rows[0].id;
        return {log_id:log, undo:undoable(p.flow_step,to) ? UNDO_SECONDS : 0};
      });
      if(typeof result==='string') return reply.code(result==='not_found'?404:409).send({error:result});
      const others=(booked as {people:number[]}|null)?.people.filter(x=>x!==me.id) ?? [];
      if(others.length) await notify(others,'hire','Suhbat belgilandi / Назначена встреча',String(iv.starts_local).replace('T',' '),'#/team/hire?tab=interviews');
      return {ok:true,...result,interview:!!booked};
    } catch(e) {
      if(e instanceof FlowError) return reply.code(e.status).send({error:e.code});
      throw e;
    }
  });

  // take back a board move made by mistake (see undoMove: own move, within a minute, nothing filled in)
  app.post('/api/hire/workflow/:id/undo',hr,async(req,reply)=>{
    const id=Number((req.params as any).id), logId=Number((req.body as any)?.log_id), me=req.user!;
    if(!Number.isSafeInteger(logId)) return reply.code(400).send({error:'bad_request'});
    try {
      const step=await tx(async c=>{
        const p=(await c.query(`SELECT v.guided,v.state FROM hire_pipeline p JOIN hire_vacancies v ON v.id=p.vacancy_id WHERE p.id=$1 FOR UPDATE OF p`,[id])).rows[0];
        if(!p?.guided || p.state!=='open') throw new FlowError('undo_expired');
        return undoMove(c,id,logId,me.id);
      });
      return {ok:true,step};
    } catch(e) {
      if(e instanceof FlowError) return reply.code(e.status).send({error:e.code});
      throw e;
    }
  });

  // a note added after the move («Добавить комментарий» on the board): own entry of the last 15 minutes that has none yet
  app.patch('/api/hire/workflow/:id/log/:logId',hr,async(req,reply)=>{
    const {id,logId}=req.params as any, me=req.user!, note=String((req.body as any)?.note??'').trim().slice(0,4000);
    if(!note) return reply.code(400).send({error:'reason_required'});
    const r=await q(`UPDATE hire_flow_log SET note=$4 WHERE id=$2 AND pipeline_id=$1 AND by_id=$3 AND note='' AND created_at > now()-interval '15 minutes'`,
      [Number(id),Number(logId),me.id,note]);
    return r.rowCount ? {ok:true} : reply.code(409).send({error:'stale'});
  });
}
