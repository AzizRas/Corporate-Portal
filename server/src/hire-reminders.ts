import { q, tx } from './db.js';
import { pushTo } from './push.js';

/** Upcoming reminders only: never send thresholds that had passed when scheduling. */
export function reminderDue(start: Date, scheduled: Date, now: Date, minutes: number) {
  const due = start.getTime() - minutes * 60000;
  return scheduled.getTime() <= due && due <= now.getTime() && now < start;
}

export async function interviewReminders(now = new Date()) {
  const ids = (await q(`SELECT id FROM hire_interviews WHERE status='planned' AND starts_at>$1
    AND starts_at<=$1::timestamptz + interval '24 hours'`, [now])).rows;
  let count = 0;
  for (const { id } of ids) {
    const deliveries = await tx(async (c) => {
      // Same lock as rescheduling: cancelled/old schedules cannot win a race with dispatch.
      const i = (await c.query(`SELECT i.*,a.first_name,a.last_name,v.title FROM hire_interviews i
        JOIN hire_pipeline p ON p.id=i.pipeline_id JOIN hire_applicants a ON a.id=p.applicant_id
        JOIN hire_vacancies v ON v.id=p.vacancy_id WHERE i.id=$1 AND NOT a.anonymized FOR UPDATE OF i`, [id])).rows[0];
      if (!i || i.status !== 'planned') return [];
      const people = (await c.query(`SELECT DISTINCT u.id,u.lang FROM users u WHERE u.active AND u.employment<>'dismissed'
        AND (u.id=$2 OR EXISTS(SELECT 1 FROM hire_interview_people ip WHERE ip.interview_id=$1 AND ip.user_id=u.id))
        AND EXISTS(SELECT 1 FROM user_roles r WHERE r.user_id=u.id AND r.role IN ('hr','head','admin','recruiter','manager'))`, [id,i.created_by])).rows;
      const out: { id: number; title: string; body: string; url: string }[] = [];
      for (const minutes of [1440,30]) {
        if (minutes===1440 && now.getTime()>=new Date(i.starts_at).getTime()-30*60000) continue;
        if (!reminderDue(new Date(i.starts_at),new Date(i.scheduled_at),now,minutes)) continue;
        const claimed = await c.query(`INSERT INTO hire_interview_reminders(interview_id,version,minutes) VALUES($1,$2,$3)
          ON CONFLICT DO NOTHING RETURNING interview_id`, [id,i.reminder_version,minutes]);
        if (!claimed.rows.length) continue;
        const date = new Intl.DateTimeFormat('en-GB',{timeZone:'Asia/Tashkent',day:'2-digit',month:'2-digit',hour:'2-digit',minute:'2-digit'}).format(new Date(i.starts_at));
        for (const u of people) {
          const title = u.lang === 'uz' ? 'Suhbatni unutmang' : 'Напоминание о собеседовании';
          const body = `${date} · ${i.last_name} ${i.first_name} · ${i.title}${i.place ? ' · '+i.place : ''}`;
          const guidedUser = (await c.query(`SELECT 1 FROM user_roles WHERE user_id=$1 AND role IN ('hr','head','admin')`,[u.id])).rows.length;
          const url = guidedUser ? '#/team/hire?tab=interviews' : '#/hire/cal';
          await c.query(`INSERT INTO notifications(user_id,kind,title,body,link) VALUES($1,'hire',$2,$3,$4)`,[u.id,title,body.slice(0,400),url]);
          out.push({id:u.id,title,body,url});
        }
      }
      return out;
    });
    for (const d of deliveries) { await pushTo([d.id],d,{kind:'hire'}); count++; }
  }
  return count;
}
