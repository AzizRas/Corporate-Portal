import type { PoolClient } from 'pg';
import { config } from './config.js';
import { pool } from './db.js';

/**
 * Guided hiring workflow: the single place that says which step a candidate can move to, who triggers it, what must be checked and what happens on the way.
 * Endpoints only authorize the caller and lock the pipeline row; the move itself always goes through transition().
 *
 *   resume ─screen/call→ phone ─phone→ interview ─submit→ decision ─approve→ ready ─onboard→ hired
 *     └──────────call_result──────────→ ┘   ↑ phone_done        └─decline→ rejected
 *   approved ─start→ ready                (approved: pipelines approved before the start date moved into the decision)
 *   resume | phone | interview ─reject→ rejected
 *   ready ─postpone→ ready (another start date)   ready ─no_show→ rejected (did not come or refused)
 */

export const STEPS = ['resume', 'review', 'phone', 'interview', 'decision', 'approved', 'ready', 'hired', 'rejected'] as const;
export type Step = (typeof STEPS)[number];
export type StageType = 'new' | 'work' | 'interview' | 'offer' | 'hired' | 'rejected';

/** Board/report stage type that mirrors each guided step (hire_statuses.type). */
export const STEP_STAGE: Record<Step, StageType> = {
  resume: 'new', review: 'new', phone: 'work', interview: 'interview', decision: 'interview',
  approved: 'offer', ready: 'offer', hired: 'hired', rejected: 'rejected',
};

/** Step names for the board columns and reports: [ru, uz]. */
export const STEP_LABELS: Record<Step, [string, string]> = {
  resume: ['Резюме', 'Rezyume'], review: ['Резюме у руководителя', 'Rezyume rahbarda'], phone: ['Звонок', 'Qo‘ng‘iroq'], interview: ['Собеседование', 'Suhbat'],
  decision: ['Решение руководителя', 'Rahbar qarori'], approved: ['Дата выхода', 'Chiqish sanasi'], ready: ['Оформление', 'Rasmiylashtirish'],
  hired: ['Принят', 'Qabul qilindi'], rejected: ['Отказ', 'Rad etildi'],
};

/** Who has to act next on each step (hire_pipeline.waiting_on). Must match the backfill in migrations/048_hire_flow_state.sql. */
export type Waiting = 'hr' | 'head' | 'admin';
export const STEP_WAITING: Record<Step, Waiting | null> = {
  resume: 'hr', review: 'head', phone: 'hr', interview: 'hr', decision: 'head', approved: 'hr', ready: 'admin', hired: null, rejected: null,
};
/** Default time on each step, in working days; overridden per step by the setting hire_sla ({ "decision": 1, ... }). */
export const DEFAULT_SLA_DAYS: Record<Step, number | null> = {
  resume: 1, review: 1, phone: 2, interview: 5, decision: 2, approved: 2, ready: 3, hired: null, rejected: null,
};

export interface WorkCal { days: Set<number>; holidays: Set<string>; sla: Record<Step, number | null>; tz: string }

const localDay = (d: Date, tz: string) => new Intl.DateTimeFormat('en-CA', { timeZone: tz }).format(d);
/** `from` plus n working days (ISO weekday in cal.days and not a holiday, by the company's local date), same time of day. n=0 → `from`. */
export function addWorkdays(from: Date, n: number, cal: Pick<WorkCal, 'days' | 'holidays' | 'tz'>): Date {
  if (n <= 0) return new Date(from);
  if (!cal.days.size) return new Date(from.getTime() + n * 864e5);       // no working days configured: plain calendar days
  let left = n, t = from.getTime();
  for (let guard = 0; left > 0 && guard < 3660; guard++) {
    t += 864e5;
    const day = localDay(new Date(t), cal.tz);
    if (cal.days.has(new Date(`${day}T00:00Z`).getUTCDay() || 7) && !cal.holidays.has(day)) left--;
  }
  return new Date(t);
}

/** Working calendar and SLA from the hiring settings (the same hire_workdays/hire_holidays the reports use). */
export async function slaCalendar(c: Pick<PoolClient, 'query'>): Promise<WorkCal> {
  const set = Object.fromEntries((await c.query(`SELECT key,value FROM settings WHERE key IN ('hire_workdays','hire_sla')`)).rows.map((r) => [r.key, r.value]));
  const holidays = (await c.query(`SELECT to_char(day,'YYYY-MM-DD') AS d FROM hire_holidays`)).rows.map((r) => r.d as string);
  const sla = { ...DEFAULT_SLA_DAYS };
  for (const [k, v] of Object.entries(set.hire_sla ?? {}))
    if ((STEPS as readonly string[]).includes(k) && sla[k as Step] !== null && Number.isInteger(v) && (v as number) >= 0 && (v as number) <= 60) sla[k as Step] = v as number;
  return { days: new Set(Array.isArray(set.hire_workdays) ? set.hire_workdays.map(Number) : [1, 2, 3, 4, 5]), holidays: new Set(holidays), sla, tz: config.tz };
}

/** Recompute waiting_on and due_at of these pipelines from their step and the time they entered it. Legacy (non-guided) pipelines are left empty. */
export async function refreshDue(c: Pick<PoolClient, 'query'>, ids: number[], cal?: WorkCal) {
  if (!ids.length) return;
  cal ??= await slaCalendar(c);
  const rows = (await c.query(`SELECT p.id,p.flow_step,p.step_entered_at,p.user_id,p.start_date::text AS start_date,v.guided FROM hire_pipeline p JOIN hire_vacancies v ON v.id=p.vacancy_id
    WHERE p.id=ANY($1::int[])`, [ids])).rows;
  const out = rows.map((r) => {
    const waiting = r.guided && !r.user_id ? STEP_WAITING[r.flow_step as Step] ?? null : null;
    const days = waiting ? cal!.sla[r.flow_step as Step] : null;
    let due = days == null ? null : addWorkdays(new Date(r.step_entered_at), days, cal!);
    // onboarding is not late before the person's first day (13:00Z — the end of that working day in Tashkent)
    if (due && r.flow_step === 'ready' && r.start_date) due = new Date(Math.max(due.getTime(), Date.parse(`${r.start_date}T13:00:00Z`)));
    return { id: r.id as number, waiting, due: due?.toISOString() ?? null };
  });
  await c.query(`UPDATE hire_pipeline p SET waiting_on=x.waiting, due_at=x.due
    FROM unnest($1::int[], $2::text[], $3::timestamptz[]) AS x(id, waiting, due)
    WHERE p.id=x.id AND (p.waiting_on IS DISTINCT FROM x.waiting OR p.due_at IS DISTINCT FROM x.due)`,
    [out.map((x) => x.id), out.map((x) => x.waiting), out.map((x) => x.due)]);
}

/** All open guided pipelines: at startup (fills due_at after migration 048) and after the SLA, working days or holidays change. */
export async function recomputeHireDue(): Promise<number> {
  const ids = (await pool.query(`SELECT p.id FROM hire_pipeline p JOIN hire_vacancies v ON v.id=p.vacancy_id
    WHERE v.guided AND (p.flow_step NOT IN ('hired','rejected') OR p.waiting_on IS NOT NULL OR p.due_at IS NOT NULL)`)).rows.map((r) => r.id as number);
  const cal = await slaCalendar(pool);
  for (let i = 0; i < ids.length; i += 500) await refreshDue(pool, ids.slice(i, i + 500), cal);
  return ids.length;
}

/** Thrown by transition(); the caller's transaction rolls back and the code goes to the client unchanged. */
export class FlowError extends Error {
  constructor(public code: string, public status = 409) { super(code); }
  /** Lets the app error handler answer { error: code } with this status if a caller does not catch it. */
  get statusCode() { return this.status; }
}

export interface FlowCtx {
  c: PoolClient;
  id: number;            // hire_pipeline.id
  applicantId: number;
  by: number;            // acting user
  note: string;
  input: Record<string, unknown>;
  today: string;         // YYYY-MM-DD in the company time zone
}
type Guard = (x: FlowCtx) => Promise<string | null> | string | null;
type Effect = (x: FlowCtx) => Promise<unknown>;

export interface Rule {
  from: readonly Step[];
  to: Step;
  /** 'action' — HR may call it through POST /api/hire/workflow/:id/action; 'internal' — only the endpoint that owns it (approval, interview, onboarding). */
  via: 'action' | 'internal';
  needNote?: boolean;
  guards?: readonly Guard[];
  effects?: readonly Effect[];
}

/** YYYY-MM-DD, a real calendar date, not in the past. */
export function validStartDate(v: unknown, today: string): v is string {
  const s = String(v ?? '');
  return /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(s)) && new Date(s).toISOString().slice(0, 10) === s && s >= today;
}

// ── guards ──
// ai_state is kept by triggers (migration 048): 'fresh' — the latest review is newer than the resume and the profile
const aiReviewFresh: Guard = async ({ c, id }) =>
  (await c.query(`SELECT 1 FROM hire_pipeline p WHERE p.id=$1 AND p.ai_state='fresh'
    AND EXISTS(SELECT 1 FROM hire_resumes r WHERE r.applicant_id=p.applicant_id)`, [id])).rows.length ? null : 'approval_ai_required';
const noPlannedInterview: Guard = async ({ c, id }) =>
  (await c.query("SELECT 1 FROM hire_interviews WHERE pipeline_id=$1 AND status='planned'", [id])).rows.length ? 'interview_pending' : null;
const startDate: Guard = ({ input, today }) => (validStartDate(input.start_date, today) ? null : 'invalid');

// ── effects ──
const savePhoneSummary: Effect = ({ c, id, note }) => c.query('UPDATE hire_pipeline SET phone_summary=$2 WHERE id=$1', [id, note]);
const saveStartDate: Effect = ({ c, id, input }) => c.query('UPDATE hire_pipeline SET start_date=$2 WHERE id=$1', [id, String(input.start_date)]);
const cancelPlannedInterviews: Effect = ({ c, id }) => c.query(`UPDATE hire_interviews SET status='cancelled' WHERE pipeline_id=$1 AND status='planned'`, [id]);
// optional reason from the reject-reason list (reports group refusals by it); the free-text note stays in comment
const saveRejectReason: Effect = ({ c, id, input }) => {
  const rid = Number(input.reason_id);
  return Number.isSafeInteger(rid) && rid > 0
    ? c.query('UPDATE hire_pipeline SET reason_id=(SELECT id FROM hire_reject_reasons WHERE id=$2 AND active) WHERE id=$1', [id, rid]) : Promise.resolve();
};
const notifyAdminsStart: Effect = ({ c, id, input }) => c.query(`INSERT INTO notifications(user_id,kind,title,body,link)
  SELECT u.id,'hire','Ishga chiqish / Выход сотрудника',$1,'#/team/hire?tab=ready' FROM users u
  WHERE u.active AND EXISTS(SELECT 1 FROM user_roles r WHERE r.user_id=u.id AND r.role='admin')`, [`#${id} · ${String(input.start_date)}`]);

// another start date: the flow log keeps «old → new», the admins who onboard are told
const postponeStart: Effect = async (x) => {
  const p = (await x.c.query(`SELECT p.start_date::text AS old,concat_ws(' ',a.last_name,a.first_name) AS name FROM hire_pipeline p
    JOIN hire_applicants a ON a.id=p.applicant_id WHERE p.id=$1`, [x.id])).rows[0];
  const next = String(x.input.start_date);
  x.note = [`Дата выхода: ${p.old ?? '—'} → ${next}`, x.note].filter(Boolean).join('. ');
  await saveStartDate(x);
  await tellOnboarding(x, 'Chiqish sanasi o‘zgardi / Дата выхода перенесена', `${p.name} · ${next}`);
};
// did not come: the admins stop waiting for them and the head who approved learns why
const notifyNoShow: Effect = async (x) => {
  const p = (await x.c.query(`SELECT concat_ws(' ',a.last_name,a.first_name) AS name FROM hire_pipeline p
    JOIN hire_applicants a ON a.id=p.applicant_id WHERE p.id=$1`, [x.id])).rows[0];
  await tellOnboarding(x, 'Nomzod ishga chiqmadi / Кандидат не вышел на работу', `${p.name} · ${x.note}`.slice(0, 500));
};
/** Admins and the vacancy's head, except the person who made the move. */
const tellOnboarding = ({ c, id, by }: FlowCtx, title: string, body: string) => c.query(`INSERT INTO notifications(user_id,kind,title,body,link)
  SELECT u.id,'hire',$3,$4,'#/team/hire?tab=ready' FROM users u
  WHERE u.active AND u.id<>$2 AND (EXISTS(SELECT 1 FROM user_roles r WHERE r.user_id=u.id AND r.role='admin')
    OR u.id=(SELECT v.hiring_manager_id FROM hire_pipeline p JOIN hire_vacancies v ON v.id=p.vacancy_id WHERE p.id=$1))`, [id, by, title, body]);

export const FLOW = {
  screen:      { from: ['resume'], to: 'phone', via: 'action', guards: [aiReviewFresh] },
  call:        { from: ['resume'], to: 'phone', via: 'action' },
  phone:       { from: ['phone'], to: 'interview', via: 'action', needNote: true, guards: [noPlannedInterview], effects: [savePhoneSummary] },
  call_result: { from: ['resume'], to: 'interview', via: 'action', needNote: true, guards: [noPlannedInterview], effects: [savePhoneSummary] },
  phone_done:  { from: ['phone', 'interview'], to: 'interview', via: 'internal', effects: [savePhoneSummary] },
  reject:      { from: ['resume', 'phone', 'interview'], to: 'rejected', via: 'action', needNote: true, effects: [cancelPlannedInterviews, saveRejectReason] },
  // the head looks at a resume before the call: invite (→ Звонок) or not (→ Отказ); sent and decided through hire-approvals
  review:      { from: ['resume'], to: 'review', via: 'internal' },
  review_ok:   { from: ['review'], to: 'phone', via: 'internal' },
  review_no:   { from: ['review'], to: 'rejected', via: 'internal', needNote: true },
  submit:      { from: ['interview'], to: 'decision', via: 'internal' },
  approve:     { from: ['decision'], to: 'ready', via: 'internal', guards: [startDate], effects: [saveStartDate] },
  decline:     { from: ['decision'], to: 'rejected', via: 'internal' },
  start:       { from: ['approved'], to: 'ready', via: 'action', guards: [startDate], effects: [saveStartDate, notifyAdminsStart] },
  onboard:     { from: ['ready'], to: 'hired', via: 'internal' },
  postpone:    { from: ['ready'], to: 'ready', via: 'action', guards: [startDate], effects: [postponeStart] },
  no_show:     { from: ['ready'], to: 'rejected', via: 'action', needNote: true, effects: [saveRejectReason, notifyNoShow] },
} as const satisfies Record<string, Rule>;
export type FlowAction = keyof typeof FLOW;

const rule = (action: string): Rule | undefined => (Object.hasOwn(FLOW, action) ? (FLOW as Record<string, Rule>)[action] : undefined);

/** Step the action leads to from this step, or null if the move is not allowed. Pure: no guards. */
export function nextStep(from: string, action: string, via: Rule['via'] = 'internal'): Step | null {
  const r = rule(action);
  if (!r || (via === 'action' && r.via !== 'action')) return null;
  return (r.from as readonly string[]).includes(from) ? r.to : null;
}

export interface BoardMove { from: Step; to: Step; action: FlowAction; note: boolean; date: boolean; reason: boolean }
/** Moves HR can make by dragging a card on the board: one action per (from, to), the one with the fewest checks
 *  (resume → phone is «call», not «screen» which needs a fresh AI review). Others (to the head, onboarding) go through their own screens. */
export function boardMoves(): BoardMove[] {
  const out = new Map<string, BoardMove & { checks: number }>();
  for (const [action, r] of Object.entries(FLOW) as [FlowAction, Rule][]) {
    if (r.via !== 'action') continue;
    for (const from of r.from) {
      const key = `${from}>${r.to}`, checks = r.guards?.length ?? 0;
      if (from === r.to || (out.has(key) && out.get(key)!.checks <= checks)) continue;
      out.set(key, { from, to: r.to, action, note: !!r.needNote, date: (r.guards ?? []).includes(startDate), reason: r.to === 'rejected', checks });
    }
  }
  return [...out.values()].map(({ checks: _, ...m }) => m);
}

/** A board move with nothing to fill in (no note, date or reason) can be taken back right after it was made. */
export const UNDO_SECONDS = 60;
export const undoable = (from: string, to: string) => boardMoves().some((m) => m.from === from && m.to === to && !m.note && !m.date && !m.reason);

/** Take back the latest move of a pipeline: only the person who made it, within UNDO_SECONDS, and only an undoable move.
 *  The step goes back and its time in the step is restored, so the deadline is the one it had before; the log keeps both entries. */
export async function undoMove(c: PoolClient, id: number, logId: number, by: number): Promise<Step> {
  const log = (await c.query(`SELECT id,step,by_id,created_at > now() - make_interval(secs => $2) AS recent FROM hire_flow_log
    WHERE pipeline_id=$1 ORDER BY id DESC LIMIT 1`, [id, UNDO_SECONDS])).rows[0];
  const p = (await c.query('SELECT flow_step,created_at FROM hire_pipeline WHERE id=$1', [id])).rows[0];
  if (!log || !p || log.id !== logId || log.by_id !== by || !log.recent || p.flow_step !== log.step) throw new FlowError('undo_expired');
  const prev = (await c.query('SELECT step,created_at FROM hire_flow_log WHERE pipeline_id=$1 AND id<$2 ORDER BY id DESC LIMIT 1', [id, logId])).rows[0];
  const from = (prev?.step ?? 'resume') as Step;
  if (!undoable(from, log.step)) throw new FlowError('undo_expired');
  const entered = (await c.query(`SELECT COALESCE(
      (SELECT max(created_at) FROM hire_flow_log WHERE pipeline_id=$1 AND id<$2 AND step=$3), $4::timestamptz) AS t`, [id, logId, from, p.created_at])).rows[0].t;
  await setHireStep(c, id, from, by, 'Перенос отменён');
  await c.query('UPDATE hire_pipeline SET step_entered_at=$2 WHERE id=$1', [id, entered]);
  await refreshDue(c, [id]);
  return from;
}

/** Actions available from a step (for 'action' — only those HR can call directly). */
export function actionsFrom(from: string, via: Rule['via'] = 'action'): FlowAction[] {
  return (Object.keys(FLOW) as FlowAction[]).filter((a) => nextStep(from, a, via) !== null);
}

/**
 * Move a guided pipeline. The caller has already locked the row (SELECT … FOR UPDATE) inside transaction `c` and authorized the user.
 * Order: allowed from the current step → note → guards → effects → step change and logs. Throws FlowError: 'stale', 'reason_required' or a guard's code.
 */
export async function transition(c: PoolClient, id: number, action: string, by: number,
  opts: { note?: string; input?: Record<string, unknown>; today: string; via?: Rule['via'] }): Promise<Step> {
  const r = rule(action);
  const cur = (await c.query('SELECT flow_step,applicant_id FROM hire_pipeline WHERE id=$1', [id])).rows[0];
  if (!r || !cur || nextStep(cur.flow_step, action, opts.via ?? 'internal') === null) throw new FlowError('stale');
  const ctx: FlowCtx = { c, id, applicantId: cur.applicant_id, by, note: opts.note ?? '', input: opts.input ?? {}, today: opts.today };
  if (r.needNote && !ctx.note) throw new FlowError('reason_required');
  for (const g of r.guards ?? []) { const code = await g(ctx); if (code) throw new FlowError(code); }
  for (const e of r.effects ?? []) await e(ctx);
  await setHireStep(c, id, r.to, by, ctx.note);
  return r.to;
}

/** Write the step and keep the board stage (status_id), stage history and flow log consistent. Use transition() instead of calling this directly. */
export async function setHireStep(c: PoolClient, id: number, step: Step, by: number, note = '') {
  const p = (await c.query('SELECT status_id FROM hire_pipeline WHERE id=$1', [id])).rows[0];
  const status = (await c.query('SELECT id FROM hire_statuses WHERE active AND type=$1 ORDER BY ord,id LIMIT 1', [STEP_STAGE[step]])).rows[0];
  await c.query(`UPDATE hire_pipeline SET flow_step=$2,comment=CASE WHEN $2='rejected' THEN $3 ELSE comment END,
    step_entered_at=CASE WHEN flow_step IS DISTINCT FROM $2 THEN now() ELSE step_entered_at END WHERE id=$1`, [id, step, note]);
  if (status && p.status_id !== status.id) {
    await c.query('UPDATE hire_pipeline SET status_id=$2,status_changed_at=now() WHERE id=$1', [id, status.id]);
    await c.query('UPDATE hire_stage_history SET left_at=now() WHERE pipeline_id=$1 AND left_at IS NULL', [id]);
    await c.query('INSERT INTO hire_stage_history(pipeline_id,status_id,by_id) VALUES($1,$2,$3)', [id, status.id, by]);
  }
  await c.query('INSERT INTO hire_flow_log(pipeline_id,step,note,by_id) VALUES($1,$2,$3,$4)', [id, step, note, by]);
  await refreshDue(c, [id]);
}
