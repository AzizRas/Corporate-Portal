import { DEFAULT_SLA_DAYS, STEPS, STEP_LABELS, STEP_STAGE, STEP_WAITING, boardMoves, recomputeHireDue, refreshDue, slaCalendar, transition } from '../hire-flow.js';
import { orgNodes, pathName, subtreeIds, deptIdOfNode } from '../org-core.js';
import crypto from 'node:crypto';
// Найм: вакансии, воронка по этапам, кандидаты, заявки руководителей, встречи, офферы, отчёты.
// Права: рекрутер = роль recruiter или hr (и admin), заказчик = manager или head.
// Заказчик видит только свои вакансии (где он участник или автор заявки) и кандидатов на них.
import { deleteFile, getFile, putFile, storageKind } from '../storage.js';
import type { FastifyInstance } from 'fastify';
import { pool, q, tx } from '../db.js';
import { hireBus } from '../live.js';
import { audit, hasRole, requireRole, type AuthUser, isLead, requireLead } from '../auth.js';
import { config } from '../config.js';
import { notify } from '../notify.js';
import { getSetting, setSetting, tzDate } from '../settings.js';
import { POSITIONS } from '../model.js';
import { pathFor } from './path.js';
import { extractResumePhoto, extractText, resumeKind } from './hire-parse.js';
import { hasProfile, parseResume, profileForAi, type ResumeProfile } from './hire-profile.js';
import { aiDraftVacancy, aiExtractProfile, aiReviewCandidate } from '../hire-ai.js';
import { AiUnavailable, aiStatus } from '../ai.js';
import { HireInvalidResponse, HireProviderFailure, hireAvailability, type HireFailure } from '../hire-provider.js';
import { onJob } from '../jobs.js';
import { purgeApplicantTrash } from '../hire-trash.js';

const TR: Record<string, string> = { а: 'a', б: 'b', в: 'v', г: 'g', д: 'd', е: 'e', ё: 'e', ж: 'zh', з: 'z', и: 'i', й: 'y', к: 'k', л: 'l', м: 'm', н: 'n', о: 'o', п: 'p', р: 'r', с: 's', т: 't', у: 'u', ф: 'f', х: 'kh', ц: 'ts', ч: 'ch', ш: 'sh', щ: 'sch', ъ: '', ы: 'y', ь: '', э: 'e', ю: 'yu', я: 'ya', ў: 'o', қ: 'q', ғ: 'g', ҳ: 'h' };
const translit = (s: string) => String(s || '').toLowerCase().replace(/[а-яёўқғҳ]/g, (c) => TR[c] ?? c);
const nameKey = (a: { last_name: string; first_name: string; middle_name: string }) =>
  translit([a.last_name, a.first_name, a.middle_name].join(' ')).replace(/[^a-z0-9 ]/g, '').split(/\s+/).filter(Boolean).sort().join(' ');
const phoneNorm = (p: string) => { const d = String(p || '').replace(/\D/g, ''); return d.length > 9 ? d.slice(-9) : d; };
const emailNorm = (e: string) => String(e || '').trim().toLowerCase();
const S = (v: unknown, n = 200) => String(v ?? '').trim().slice(0, n);
const I = (v: unknown): number | null => { const n = Number(v); return Number.isInteger(n) ? n : null; };
const dateOnly = (v: unknown): string | null => (/^\d{4}-\d{2}-\d{2}$/.test(String(v ?? '')) ? String(v) : null);
const inList = (ids: number[]) => (ids.length ? ids.map(Number).join(',') : '0');

// доп. данные кандидата из резюме; контакты прячутся от заказчика так же, как телефон и почта
const EXTRA_KINDS = ['telegram', 'whatsapp', 'instagram', 'linkedin', 'website', 'phone2', 'email2', 'city', 'workplace', 'education', 'skills', 'languages', 'salary', 'other'];
const CONTACT_KINDS = ['telegram', 'whatsapp', 'instagram', 'linkedin', 'website', 'phone2', 'email2'];
const cleanExtras = (list: unknown) => (Array.isArray(list) ? list : []).slice(0, 40)
  .map((x: any) => ({ kind: String(x?.kind ?? ''), value: S(x?.value, 700) })).filter((x) => EXTRA_KINDS.includes(x.kind) && x.value);

function currentResumeProfile(applicantId: number) {
  return q(`SELECT p.*, NOT EXISTS (
    SELECT 1 FROM hire_resumes r WHERE r.applicant_id=p.applicant_id AND r.created_at>p.updated_at
  ) AS current_resume FROM hire_applicant_profile p WHERE p.applicant_id=$1`, [applicantId]);
}

function canReviewProfile(p: { data: ResumeProfile; raw_text: string } | undefined) {
  return !!p && (!!p.raw_text?.trim() || !!profileForAi(p.data).trim());
}

/** Разобранное резюме кандидата: структура для рекрутёра и ИИ + полный текст файла. */
async function saveProfile(applicantId: number, profile: ResumeProfile, rawText: string, source: 'rules' | 'ai' | 'manual', userId: number | null) {
  await q(`INSERT INTO hire_applicant_profile(applicant_id,data,raw_text,source,updated_by) VALUES($1,$2,$3,$4,$5)
    ON CONFLICT (applicant_id) DO UPDATE SET data=$2,raw_text=$3,source=$4,updated_by=$5,updated_at=now()`, [applicantId, JSON.stringify(profile), rawText.slice(0, 60000), source, userId]);
}

const STAGE_TYPES = ['new', 'work', 'interview', 'offer', 'hired', 'rejected'];

interface CfgDef { table: string; cols: string[]; soft?: boolean; owner?: string; pk?: string }
const CFG: Record<string, CfgDef> = {
  statuses: { table: 'hire_statuses', cols: ['name', 'name_uz', 'type', 'ord', 'color', 'max_days', 'active'], soft: true },
  reasons: { table: 'hire_reject_reasons', cols: ['name', 'name_uz', 'active'], soft: true },
  sources: { table: 'hire_sources', cols: ['name', 'active'], soft: true },
  tags: { table: 'hire_tags', cols: ['name', 'color'] },
  templates: { table: 'hire_templates', cols: ['name', 'subject', 'body'], owner: 'created_by' },
  fields: { table: 'hire_form_fields', cols: ['form', 'key', 'label', 'label_uz', 'type', 'required', 'ord', 'active'], soft: true },
  holidays: { table: 'hire_holidays', cols: ['day', 'name'], pk: 'day' },
};

// ---------- время и рабочие дни ----------
const tzOffset = (tz: string, d: Date) => {
  const f = new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' });
  const p = Object.fromEntries(f.formatToParts(d).map((x) => [x.type, x.value]));
  return Math.round((Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute, +p.second) - Math.floor(d.getTime() / 1000) * 1000) / 60000);
};
/** «2026-10-12T10:00» по часам компании → момент времени (UTC). */
export const wallToUtc = (s: unknown, tz = config.tz): Date | null => {
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/.exec(String(s ?? ''));
  if (!m) return null;
  const guess = Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5]);
  const off = tzOffset(tz, new Date(guess));
  let t = guess - off * 60000;
  const off2 = tzOffset(tz, new Date(t));
  if (off2 !== off) t = guess - off2 * 60000;
  return new Date(t);
};
interface Cal { tz: string; days: Set<number>; holidays: Set<string> }
/** Рабочих дней (дробно) в интервале с учётом будней и праздников. */
export const workDays = (a: Date, b: Date, cal: Cal) => {
  if (!(b > a)) return 0;
  const off = tzOffset(cal.tz, a) * 60000;
  const s = a.getTime() + off, e = b.getTime() + off;
  let total = 0;
  for (let day = Math.floor(s / 864e5); day <= Math.floor(e / 864e5); day++) {
    const dt = new Date(day * 864e5);
    if (!cal.days.has(dt.getUTCDay() || 7) || cal.holidays.has(dt.toISOString().slice(0, 10))) continue;
    const from = Math.max(s, day * 864e5), to = Math.min(e, (day + 1) * 864e5);
    if (to > from) total += (to - from) / 864e5;
  }
  return total;
};
const calendar = async (): Promise<Cal & { hmContacts: boolean }> => {
  const days = new Set<number>(await getSetting<number[]>('hire_workdays', [1, 2, 3, 4, 5]));
  const hol = (await q(`SELECT to_char(day,'YYYY-MM-DD') AS d FROM hire_holidays`)).rows.map((r) => r.d as string);
  return { tz: config.tz, days, holidays: new Set(hol), hmContacts: await getSetting<boolean>('hire_hm_contacts', false) };
};

// ---------- права ----------
const isRec = (u: AuthUser) => hasRole(u, 'hr', 'recruiter');
const isHm = (u: AuthUser) => isLead(u);
const role = (u: AuthUser) => (hasRole(u, 'admin') ? 'admin' : isRec(u) ? 'recruiter' : isHm(u) ? 'hm' : 'none');
const R_OR_H = { preHandler: requireLead('hr', 'recruiter') };
const R_ONLY = { preHandler: requireRole('hr', 'recruiter') };
const ADMIN = { preHandler: requireRole('admin') };
const HR_ONLY = { preHandler: async (req: import('fastify').FastifyRequest, reply: import('fastify').FastifyReply) => {
  if (!req.user) return reply.code(401).send({ error: 'auth' });
  if (!req.user.roles.includes('hr')) { await audit(req, 'access_denied', req.url); return reply.code(403).send({ error: 'forbidden' }); }
} };

export const hmVacIds = async (u: AuthUser): Promise<number[]> => {
  const a = (await q('SELECT vacancy_id FROM hire_vacancy_members WHERE user_id=$1', [u.id])).rows.map((r) => r.vacancy_id as number);
  const b = (await q('SELECT vacancy_id FROM hire_requests WHERE requester_id=$1 AND vacancy_id IS NOT NULL', [u.id])).rows.map((r) => r.vacancy_id as number);
  return [...new Set([...a, ...b])];
};
const vacVisible = async (u: AuthUser, vid: number) => isRec(u) || (await hmVacIds(u)).includes(Number(vid));
/** Внутренний кандидат скрыт от тех, кто руководит его веткой: иначе заявка на другую должность раскрывает намерение уйти. */
const hiddenFrom = async (u: AuthUser, candidateUserId: number | null) => {
  if (!candidateUserId || isRec(u)) return false;
  const e = (await q('SELECT node_id,manager_id FROM users WHERE id=$1', [candidateUserId])).rows[0];
  return !!e && (e.manager_id === u.id || (e.node_id != null && u.branch_nodes.includes(e.node_id)));
};
// hired from outside, not an employee applying inside: the account came from their own pipeline, or (older hires that did not
// record it there) was opened after the resume came in
const HIRED_OUTSIDE = `(EXISTS(SELECT 1 FROM hire_pipeline hp WHERE hp.applicant_id=a.id AND hp.user_id=a.user_id)
  OR EXISTS(SELECT 1 FROM users hu WHERE hu.id=a.user_id AND hu.created_at > a.created_at))`;
const appVisible = async (u: AuthUser, aid: number) => {
  if (isRec(u)) return true;
  const a = (await q('SELECT user_id,anonymized FROM hire_applicants WHERE id=$1', [aid])).rows[0];
  if (!a || a.anonymized) return false;
  if (!a.user_id) return true;                       // «База кандидатов»: every head sees every outside candidate
  // …and an outside candidate stays one after being hired
  if ((await q(`SELECT ${HIRED_OUTSIDE} AS h FROM hire_applicants a WHERE a.id=$1`, [aid])).rows[0]?.h) return true;

  const ids = await hmVacIds(u);
  if (!(await q(`SELECT 1 FROM hire_pipeline WHERE applicant_id=$1 AND vacancy_id IN (${inList(ids)})`, [aid])).rows.length) return false;
  return !(await hiddenFrom(u, a.user_id));
};
const pipeRow = async (u: AuthUser, pid: number) => {
  const p = (await q('SELECT * FROM hire_pipeline WHERE id=$1', [pid])).rows[0];
  if (!p) return null;
  return (await appVisible(u, p.applicant_id)) && (await vacVisible(u, p.vacancy_id)) ? p : null;
};
const stripContacts = <T extends Record<string, any>>(a: T, hmContacts: boolean, u: AuthUser): T => (isRec(u) || hmContacts ? a : { ...a, phone: '', email: '' });
const pubApplicant = (a: Record<string, any>) => { const { name_key, phone_norm, email_norm, ...rest } = a; return rest; };

interface AppIn { first_name?: unknown; last_name?: unknown; middle_name?: unknown; phone?: unknown; email?: unknown; position?: unknown; company?: unknown; birthday?: unknown; salary_expect?: unknown; source_id?: unknown }
const appFields = (b: AppIn, cur: Record<string, any> = {}) => {
  const pick = (k: keyof AppIn, n: number) => (b[k] === undefined ? (cur[k] ?? '') : S(b[k], n));
  const a: any = {
    first_name: pick('first_name', 80), last_name: pick('last_name', 80), middle_name: pick('middle_name', 80), phone: pick('phone', 40), email: pick('email', 120),
    position: pick('position', 120), company: pick('company', 120),
    birthday: b.birthday === undefined ? (cur.birthday ?? null) : dateOnly(b.birthday),
    salary_expect: b.salary_expect === undefined ? (cur.salary_expect ?? null) : (b.salary_expect === null || b.salary_expect === '' ? null : Math.max(0, I(b.salary_expect) ?? 0)),
    source_id: b.source_id === undefined ? (cur.source_id ?? null) : (I(b.source_id) || null),
  };
  a.name_key = nameKey(a); a.phone_norm = phoneNorm(a.phone); a.email_norm = emailNorm(a.email);
  return a;
};
const findDupes = async (a: any, excludeId = 0) => {
  const rows = (await q(
    `SELECT id,first_name,last_name,birthday,name_key,phone_norm,email_norm,do_not_contact FROM hire_applicants WHERE NOT anonymized AND id<>$1 AND
       ((email_norm<>'' AND email_norm=$2) OR (phone_norm<>'' AND phone_norm=$3) OR (name_key<>'' AND name_key=$4))`,
    [excludeId, a.email_norm || '', a.phone_norm || '', a.name_key || ''])).rows;
  return rows.map((r) => {
    const why: string[] = [];
    if (a.email_norm && r.email_norm === a.email_norm) why.push('email');
    if (a.phone_norm && r.phone_norm === a.phone_norm) why.push('phone');
    if (a.name_key && r.name_key === a.name_key) why.push(a.birthday && r.birthday && String(r.birthday) === String(a.birthday) ? 'name_birthday' : 'name');
    return { id: r.id, first_name: r.first_name, last_name: r.last_name, do_not_contact:r.do_not_contact, why };
  });
};

const MIME: Record<string, string> = {
  pdf: 'application/pdf', docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', odt: 'application/vnd.oasis.opendocument.text',
  doc: 'application/msword', rtf: 'application/rtf', txt: 'text/plain; charset=utf-8', image: '',
};
/** Версия поиска фото в резюме: поднять, когда алгоритм улучшится, — старые резюме пересмотрятся при показе. */
const PHOTO_VER = 2;
const sniff = (b: Buffer): string | null => {
  const k = resumeKind(b);
  if (k === 'image') return b[0] === 0xff ? 'image/jpeg' : 'image/png';
  return k === 'unknown' ? null : MIME[k];
};

/** Кандидаты, у которых этап висит дольше лимита (для сводки). */
export async function overdueByVacancy(): Promise<{ title: string; n: number; recruiters: number[] }[]> {
  const rows = (await q(
    `SELECT v.id,v.title,count(*)::int AS n FROM hire_pipeline p JOIN hire_statuses s ON s.id=p.status_id JOIN hire_vacancies v ON v.id=p.vacancy_id
      WHERE s.max_days IS NOT NULL AND s.type NOT IN ('hired','rejected') AND v.state='open' AND p.status_changed_at < now() - (s.max_days || ' days')::interval
      GROUP BY v.id,v.title`)).rows;
  const out = [];
  for (const r of rows) {
    const rec = (await q(`SELECT user_id FROM hire_vacancy_members WHERE vacancy_id=$1 AND role='recruiter'`, [r.id])).rows.map((x) => x.user_id as number);
    out.push({ title: r.title as string, n: r.n as number, recruiters: rec });
  }
  return out;
}
/** Раз в сутки: уведомление рекрутеру о просрочках. Возвращает число просроченных карточек. */
export async function hireDigest(): Promise<number> {
  const day = new Intl.DateTimeFormat('en-CA', { timeZone: config.tz }).format(new Date());
  if ((await getSetting<string>('hire_digest_day', '')) === day) return 0;
  await setSetting('hire_digest_day', day);
  const over = await overdueByVacancy();
  let total = 0;
  for (const v of over) { total += v.n; await notify(v.recruiters, 'hire', `⏱ Просрочен этап: ${v.title}`, `Кандидатов: ${v.n}`, '#/hire'); }
  return total;
}

function reviewError(status: number, error: string, reason?: string | null, failures?: HireFailure[]) {
  return { status, error: { error, ...(reason ? { reason } : {}), ...(failures?.length ? { failures } : {}) } };
}

function reviewFailure(error: unknown) {
  if (error instanceof AiUnavailable) return reviewError(503, 'ai_unavailable', error.reason);
  if (error instanceof HireProviderFailure) {
    return reviewError(502, error instanceof HireInvalidResponse ? 'ai_bad_answer' : 'ai_error', null, error.failures);
  }
  return reviewError(502, 'ai_error');
}

async function reviewInput(pid: number, userId: number) {
  const p = (await q(`SELECT p.id,p.applicant_id,p.vacancy_id,v.title,v.description,v.state AS vacancy_state,a.first_name,a.last_name,a.middle_name,a.position,a.salary_expect,a.consent,a.anonymized
      FROM hire_pipeline p JOIN hire_vacancies v ON v.id=p.vacancy_id JOIN hire_applicants a ON a.id=p.applicant_id WHERE p.id=$1`, [pid])).rows[0];
  if (!p || p.anonymized) return reviewError(404, 'not_found');
  if (p.vacancy_state === 'closed') return reviewError(409, 'vacancy_closed');
  if (!String(p.description ?? '').trim()) return reviewError(400, 'no_requirements');
  const st = await aiStatus('recruiter', userId, hireAvailability());
  if (!st.available) return reviewError(503, 'ai_unavailable', st.reason);
  const pr = (await currentResumeProfile(p.applicant_id)).rows[0];
  if (!canReviewProfile(pr)) return reviewError(400, 'no_resume');
  return { p, pr };
}

async function runHireReview(pid: number, user: Pick<AuthUser, 'id' | 'lang' | 'name'>) {
  const input = await reviewInput(pid, user.id);
  if ('error' in input) return input;
  const { p, pr } = input;
  const others = (await q("SELECT id,title,description FROM hire_vacancies WHERE state='open' AND id<>$1 ORDER BY id DESC LIMIT 12", [p.vacancy_id])).rows;
  try {
    const r = await aiReviewCandidate({ user, lang: user.lang === 'uz' ? 'uz' : 'ru', vacancy: { id: p.vacancy_id, title: p.title, description: p.description }, others, profile: pr.data, rawText: pr.raw_text,
      names: [p.first_name, p.last_name, p.middle_name], position: p.position, salaryExpect: p.salary_expect, pipelineId: pid });
    if (!r) return reviewError(502, 'ai_bad_answer');
    const row = await tx(async (c) => {
      const applicant = await c.query('SELECT id FROM hire_applicants WHERE id=$1 AND NOT anonymized FOR UPDATE', [p.applicant_id]);
      if (!applicant.rowCount) return null;
      return (await c.query('INSERT INTO hire_ai_reviews(pipeline_id,applicant_id,result,model,created_by) VALUES($1,$2,$3,$4,$5) RETURNING id,pipeline_id,result,model,created_at', [pid, p.applicant_id, JSON.stringify(r.review), r.model, user.id])).rows[0];
    });
    if (!row) return reviewError(404, 'not_found');
    await audit(null, 'hire_ai_review', String(pid), { verdict: r.review.verdict, recommendation: r.review.recommendation }, user.id);
    return { review: { ...row, by_name: user.name }, consent: p.consent, failures: r.failures };
  } catch (error) { return reviewFailure(error); }
}

export function registerHireReviewJob() {
  onJob('hire_review', async ({ pipelineId, userId }, jobId) => {
    const user = (await q(`SELECT u.id,u.lang,u.name FROM users u WHERE u.id=$1 AND u.active
      AND EXISTS (SELECT 1 FROM user_roles r WHERE r.user_id=u.id AND r.role IN ('hr','recruiter','admin'))`, [userId])).rows[0];
    const result = user ? await runHireReview(pipelineId, user) : reviewError(403, 'forbidden');
    const notice = 'error' in result ? result : { failures: result.failures };
    await q("UPDATE jobs SET payload=payload || jsonb_build_object('outcome',$2::jsonb) WHERE id=$1", [jobId, JSON.stringify(notice)]);
  });
}

export async function hireRoutes(app: FastifyInstance) {
  const err = (reply: any, code: number, error: string, extra: Record<string, unknown> = {}) => reply.code(code).send({ error, ...extra });
  // a vacancy with the full name of its unit («Компания / IT / Разработка»), archived units included
  const vacRow = async (id: number) => {
    const v = (await q('SELECT * FROM hire_vacancies WHERE id=$1', [id])).rows[0];
    return v && { ...v, node_name: v.node_id ? pathName(await orgNodes(), v.node_id) : '' };
  };

  // ===================== справочники и настройки =====================
  app.get('/api/hire/meta', R_OR_H, async (req) => {
    const u = req.user!, cal = await calendar();
    const all = async (t: string, o = 'id') => (await q(`SELECT * FROM ${t} ORDER BY ${o}`)).rows;
    return {
      role: role(u),
      statuses: await all('hire_statuses', 'ord,id'), reasons: await all('hire_reject_reasons'), sources: await all('hire_sources'), tags: await all('hire_tags'),
      fields: await all('hire_form_fields', 'form,ord,id'),
      templates: isRec(u) ? await all('hire_templates') : [],
      holidays: (await q(`SELECT to_char(day,'YYYY-MM-DD') AS day,name FROM hire_holidays ORDER BY day`)).rows,
      team: (await q(`SELECT DISTINCT u.id,u.name,u.position_code FROM users u JOIN user_roles r ON r.user_id=u.id AND r.role IN ('hr','recruiter','manager','head','admin') WHERE u.active ORDER BY u.name`)).rows,
      positions: Object.entries(POSITIONS).map(([code, p]) => ({ code, ru: p.ru, uz: p.uz })),
      departments: (await q('SELECT id,name_ru,name_uz FROM departments ORDER BY id')).rows,
      nodes: await (async () => {
        const all = await orgNodes(), byId = new Map(all.map((n) => [n.id, n]));
        // the unit's head, or the nearest head above it: the new vacancy form puts them as the deciding head
        const headOf = (id: number) => { for (let n = byId.get(id), i = 0; n && i < 50; n = n.parent_id ? byId.get(n.parent_id) : undefined, i++) if (n.head_user_id) return n.head_user_id; return null; };
        return all.filter((n) => !n.archived && n.kind !== 'root').map((n) => ({ id: n.id, name: pathName(all, n.id), head_id: headOf(n.id) }));
      })(),
      settings: { tz: cal.tz, workdays: [...cal.days], hm_contacts: cal.hmContacts, sla: (await slaCalendar(pool)).sla, sla_default: DEFAULT_SLA_DAYS },
    };
  });
  app.patch('/api/hire/settings', ADMIN, async (req, reply) => {
    const b = (req.body ?? {}) as any;
    if (typeof b.hm_contacts === 'boolean') await setSetting('hire_hm_contacts', b.hm_contacts);
    let due = false;
    if (Array.isArray(b.workdays)) {
      await setSetting('hire_workdays', b.workdays.map(Number).filter((n: number) => n >= 1 && n <= 7));
      due = true;                        // step deadlines count working days
    }
    if (b.sla && typeof b.sla === 'object') {
      // working days per guided step; only steps where someone has to act, 0–60
      const sla: Record<string, number> = {};
      for (const [k, v] of Object.entries(b.sla)) {
        if (!(STEPS as readonly string[]).includes(k) || DEFAULT_SLA_DAYS[k as keyof typeof DEFAULT_SLA_DAYS] === null) continue;
        if (!Number.isInteger(v) || (v as number) < 0 || (v as number) > 60) return reply.code(400).send({ error: 'invalid' });
        sla[k] = v as number;
      }
      await setSetting('hire_sla', sla);
      due = true;
    }
    if (due) await recomputeHireDue();
    return { ok: true };
  });

  const cfgBody = (def: CfgDef, b: Record<string, any>) => {
    const v: Record<string, unknown> = {};
    for (const c of def.cols) {
      if (b[c] === undefined) continue;
      let x = b[c];
      if (c === 'active' || c === 'required') x = !!x;
      else if (c === 'ord' || c === 'max_days') x = x === null || x === '' ? null : I(x);
      else if (c === 'day') x = dateOnly(x);
      else x = S(x, c === 'body' ? 5000 : 200);
      v[c] = x;
    }
    return v;
  };
  // holidays move step deadlines (due_at counts working days)
  app.addHook('onResponse', async (req, reply) => {
    if (req.method !== 'GET' && reply.statusCode < 300 && req.url.split('?')[0].startsWith('/api/hire/cfg/holidays')) await recomputeHireDue().catch((e) => req.log.error(e));
  });
  app.post('/api/hire/cfg/statuses/reorder', ADMIN, async (req, reply) => {
    const ids = (req.body as any)?.ids;
    if (!Array.isArray(ids)) return err(reply, 400, 'invalid');
    for (let i = 0; i < ids.length; i++) await q('UPDATE hire_statuses SET ord=$1 WHERE id=$2', [i + 1, Number(ids[i])]);
    return { ok: true };
  });
  app.post('/api/hire/cfg/:res', ADMIN, async (req, reply) => {
    const def = CFG[(req.params as any).res];
    if (!def) return err(reply, 404, 'not_found');
    const v = cfgBody(def, (req.body ?? {}) as any);
    if (def.owner) v[def.owner] = req.user!.id;
    if ((req.params as any).res === 'statuses') {
      if (!STAGE_TYPES.includes(String(v.type ?? 'work'))) return err(reply, 400, 'invalid');
      if (v.ord === undefined) v.ord = (await q('SELECT COALESCE(MAX(ord),0)+1 AS n FROM hire_statuses')).rows[0].n;
    }
    const k = Object.keys(v);
    if (!k.length) return err(reply, 400, 'invalid');
    try {
      const r = await q(`INSERT INTO ${def.table}(${k.join(',')}) VALUES(${k.map((_, i) => '$' + (i + 1)).join(',')}) RETURNING *`, k.map((c) => v[c]));
      return { item: r.rows[0] };
    } catch (e: any) { return err(reply, e.code === '23505' ? 409 : 400, e.code === '23505' ? 'exists' : 'invalid'); }
  });
  app.patch('/api/hire/cfg/:res/:id', ADMIN, async (req, reply) => {
    const p = req.params as any, def = CFG[p.res];
    if (!def) return err(reply, 404, 'not_found');
    const v = cfgBody(def, (req.body ?? {}) as any);
    delete v.day;
    const k = Object.keys(v);
    if (!k.length) return err(reply, 400, 'invalid');
    const pk = def.pk || 'id', idv = def.pk ? dateOnly(p.id) : Number(p.id);
    try {
      const r = await q(`UPDATE ${def.table} SET ${k.map((c, i) => `${c}=$${i + 1}`).join(',')} WHERE ${pk}=$${k.length + 1} RETURNING *`, [...k.map((c) => v[c]), idv]);
      return r.rows[0] ? { item: r.rows[0] } : err(reply, 404, 'not_found');
    } catch { return err(reply, 400, 'invalid'); }
  });
  app.delete('/api/hire/cfg/:res/:id', ADMIN, async (req, reply) => {
    const p = req.params as any, def = CFG[p.res];
    if (!def) return err(reply, 404, 'not_found');
    const pk = def.pk || 'id', idv = def.pk ? dateOnly(p.id) : Number(p.id);
    try { await q(`DELETE FROM ${def.table} WHERE ${pk}=$1`, [idv]); return { ok: true }; }
    catch {
      if (def.soft) { await q(`UPDATE ${def.table} SET active=false WHERE ${pk}=$1`, [idv]); return { ok: true, deactivated: true }; }
      return err(reply, 409, 'in_use');
    }
  });

  // ===================== вакансии =====================
  const stateLog = (c: any, vid: number, state: string, uid: number) => c.query('INSERT INTO hire_vacancy_states(vacancy_id,state,by_id) VALUES($1,$2,$3)', [vid, state, uid]);
  async function openRequestVacancy(c: import('pg').PoolClient, rq: any, owner: number, reviewer: number, overrides: any = {}, decidedBy = owner) {
    const d = rq.data, pos = S(overrides.position_code, 10);
    // reviewer — whoever approved or asked for the vacancy on the department's side; decides on its candidates
    const neededBy = /^\d{4}-\d{2}-\d{2}$/.test(String(d.start_date ?? '')) && !Number.isNaN(Date.parse(String(d.start_date))) ? String(d.start_date) : null;
    const vacancy = (await c.query(`INSERT INTO hire_vacancies(title,dept_id,position_code,description,quota,owner_id,node_id,salary_range,category,opening_reason,guided,hiring_manager_id,needed_by)
      VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13) RETURNING id`,
      [S(overrides.title || d.title, 120) || `Заявка №${rq.id}`, I(overrides.dept_id) || I(d.dept_id) || null, pos && POSITIONS[pos] ? pos : null,
        S(d.description, 5000), Math.max(1, I(d.quota) || 1), owner, I(overrides.node_id) || rq.node_id || null,
        S(d.salary_range, 200), S(d.category, 120), S(d.opening_reason, 500), !!d.guided, reviewer, neededBy])).rows[0].id as number;
    await c.query(`INSERT INTO hire_vacancy_members(vacancy_id,user_id,role) VALUES($1,$2,'recruiter')`, [vacancy, owner]);
    if (reviewer !== owner) await c.query(`INSERT INTO hire_vacancy_members(vacancy_id,user_id,role) VALUES($1,$2,'hm')`, [vacancy, reviewer]);
    await stateLog(c, vacancy, 'open', decidedBy);
    await c.query(`UPDATE hire_requests SET status='accepted',vacancy_id=$1,decided_by=$2,decided_at=now() WHERE id=$3`, [vacancy, decidedBy, rq.id]);
    return vacancy;
  }

  app.patch('/api/hire/vacancies/:id/posting-link', HR_ONLY, async (req, reply) => {
    const id = I((req.params as { id: string }).id), raw = S((req.body as { url?: string } | null)?.url, 2000);
    if (!id || id < 1) return err(reply,400,'invalid');
    let url: URL | null = null;
    if (raw) {
      try { url = new URL(raw); } catch { return err(reply,400,'invalid_posting_link'); }
      if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password ||
        !(url.hostname === 'hh.uz' || url.hostname.endsWith('.hh.uz'))) return err(reply,400,'invalid_posting_link');
    }
    const result = await q('UPDATE hire_vacancies SET hh_url=$2 WHERE id=$1 AND state=\'open\' RETURNING id', [id,url?.href ?? null]);
    return result.rowCount ? { ok:true } : err(reply,404,'not_found');
  });

  // live hiring screens: a ping on every change under /api/hire (no data — the screen reloads what it shows, with its own access rules)
  app.get('/api/hire/stream', R_OR_H, (req, reply) => {
    reply.hijack();
    const res = reply.raw;
    res.writeHead(200, { 'content-type': 'text/event-stream; charset=utf-8', 'cache-control': 'no-cache, no-transform', connection: 'keep-alive', 'x-accel-buffering': 'no' });
    res.write('retry: 3000\n\n');
    let t: ReturnType<typeof setTimeout> | undefined;
    const onChange = () => { if (t) return; t = setTimeout(() => { t = undefined; if (!res.writableEnded) res.write('data: change\n\n'); }, 150); };
    hireBus.on('change', onChange);
    const beat = setInterval(() => { if (!res.writableEnded) res.write(': ping\n\n'); }, 25_000);
    res.on('close', () => { clearInterval(beat); clearTimeout(t); hireBus.off('change', onChange); });
  });
  // the priority flag: HR puts a vacancy at the top of the list and takes it off again
  app.post('/api/hire/vacancies/:id/priority', R_ONLY, async (req, reply) => {
    const id = Number((req.params as any).id), on = !!(req.body as any)?.on;
    const r = (await q(`UPDATE hire_vacancies SET priority_at=CASE WHEN $2 THEN COALESCE(priority_at, now()) END WHERE id=$1 RETURNING id,priority_at`, [id, on])).rows[0];
    if (!r) return err(reply, 404, 'not_found');
    return r;
  });
  app.get('/api/hire/vacancies', R_OR_H, async (req) => {
    const u = req.user!, st = String((req.query as any).state ?? '');
    let rows = (await q('SELECT * FROM hire_vacancies ORDER BY created_at DESC,id DESC')).rows;
    if (!isRec(u)) { const ids = await hmVacIds(u); rows = rows.filter((v) => ids.includes(v.id)); }
    if (['open', 'hold', 'closed'].includes(st)) rows = rows.filter((v) => v.state === st);
    const cnt = (await q('SELECT p.vacancy_id,s.id AS status_id,s.type,count(*)::int AS n FROM hire_pipeline p JOIN hire_statuses s ON s.id=p.status_id GROUP BY p.vacancy_id,s.id,s.type')).rows;
    const mem = (await q('SELECT m.vacancy_id,m.role,u.id,u.name FROM hire_vacancy_members m JOIN users u ON u.id=m.user_id')).rows;
    const late = (await q(`SELECT p.vacancy_id,count(*)::int AS n FROM hire_pipeline p JOIN hire_statuses s ON s.id=p.status_id
      WHERE s.max_days IS NOT NULL AND s.type NOT IN ('hired','rejected')
      AND p.status_changed_at < now() - (s.max_days * interval '1 day') GROUP BY p.vacancy_id`)).rows;
    const owners = (await q(`SELECT v.id,u.name FROM hire_vacancies v JOIN users u ON u.id=v.owner_id`)).rows;
    const requestCounts = (await q(`SELECT vacancy_id,count(*)::int AS n FROM hire_requests WHERE vacancy_id IS NOT NULL GROUP BY vacancy_id`)).rows;
    // the head: candidates waiting for their decision; HR: what heads asked about the vacancy and nobody handled yet
    const awaiting = (await q(`SELECT p.vacancy_id,count(*)::int AS n FROM hire_pipeline p JOIN hire_vacancies v ON v.id=p.vacancy_id
      WHERE v.guided AND v.hiring_manager_id=$1 AND p.flow_step IN ('review','decision') AND p.user_id IS NULL GROUP BY p.vacancy_id`, [u.id])).rows;
    const asks = (await q(`SELECT vacancy_id,count(*)::int AS n FROM hire_vacancy_asks WHERE done_at IS NULL GROUP BY vacancy_id`)).rows;
    const nodes = await orgNodes();
    return {
      vacancies: rows.map((v) => {
        const c = cnt.filter((x) => x.vacancy_id === v.id);
        return { ...v, total: c.reduce((s, x) => s + x.n, 0), active: c.filter((x) => !['rejected', 'hired'].includes(x.type)).reduce((s, x) => s + x.n, 0),
          hired: c.filter((x) => x.type === 'hired').reduce((s, x) => s + x.n, 0),
          status_counts: Object.fromEntries(c.map((x) => [x.status_id, x.n])),
          late_count: Number(late.find((x) => x.vacancy_id === v.id)?.n ?? 0),
          owner_name: owners.find((x) => x.id === v.id)?.name ?? '',
          request_count: Number(requestCounts.find((x) => x.vacancy_id === v.id)?.n ?? 0),
          awaiting_me: Number(awaiting.find((x) => x.vacancy_id === v.id)?.n ?? 0),
          open_asks: Number(asks.find((x) => x.vacancy_id === v.id)?.n ?? 0),
          node_name: v.node_id ? pathName(nodes, v.node_id) : '',
          members: mem.filter((m) => m.vacancy_id === v.id) };
      }),
    };
  });
  // who can decide on candidates of a guided vacancy: an active department head (the decision endpoint checks the same)
  const DECIDERS = `SELECT u.id,u.name,u.position FROM users u WHERE u.active AND u.employment<>'dismissed' AND NOT u.is_system
    AND EXISTS (SELECT 1 FROM user_roles r WHERE r.user_id=u.id AND r.role='head')`;
  const decider = async (c: { query: typeof q }, id: unknown) => {
    const n = I(id);
    return n && (await c.query(`${DECIDERS} AND u.id=$1`, [n])).rows.length ? n : null;
  };
  app.get('/api/hire/deciders', R_ONLY, async () => ({ deciders: (await q(`${DECIDERS} ORDER BY u.name`)).rows }));

  app.post('/api/hire/vacancies', R_ONLY, async (req, reply) => {
    const b = (req.body ?? {}) as any, title = S(b.title, 120);
    if (!title) return err(reply, 400, 'invalid');
    const pos = S(b.position_code, 10) || null;
    if (pos && !POSITIONS[pos]) return err(reply, 400, 'invalid');
    // guided (the «Моя команда» screen): candidates go through the workflow steps and this head decides on them.
    // Only HR opens a vacancy at once; anyone else (a department head, also one who is an admin) sends a request that HR approves
    const guided = b.guided === true;
    if (guided && !req.user!.roles.some((r) => r === 'hr' || r === 'recruiter')) return err(reply, 403, 'hr_only');
    const head = guided ? await decider({ query: q } as any, b.hiring_manager_id) : null;
    if (guided && !head) return err(reply, 400, 'head_required');
    // the unit the vacancy hires for: required for a guided vacancy (the candidate base is filtered by it); the department follows it
    const all = await orgNodes(), node = all.find((n) => n.id === I(b.node_id) && !n.archived && n.kind !== 'root') ?? null;
    if ((guided || I(b.node_id)) && !node) return err(reply, 400, 'node_required', { field: 'node_id' });
    const dept = I(b.dept_id) || (node ? deptIdOfNode(all, node.id) : null);
    const id = await tx(async (c) => {
      const r = await c.query(`INSERT INTO hire_vacancies(title,dept_id,position_code,description,quota,owner_id,node_id,salary_range,category,opening_reason,guided,hiring_manager_id)
        VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) RETURNING id`,
        [title, dept, pos, S(b.description ?? b.requirements, 5000), Math.max(1, I(b.quota) || 1), req.user!.id, node?.id ?? null,
          S(b.salary_range, 200), S(b.category, 120), S(b.opening_reason, 500), guided, head]);
      await c.query(`INSERT INTO hire_vacancy_members(vacancy_id,user_id,role) VALUES($1,$2,'recruiter')`, [r.rows[0].id, req.user!.id]);
      // the head who decides sees the vacancy's candidates and interviews (visibility goes through members)
      if (head) await c.query(`INSERT INTO hire_vacancy_members(vacancy_id,user_id,role) VALUES($1,$2,'hm') ON CONFLICT (vacancy_id,user_id) DO NOTHING`, [r.rows[0].id, head]);
      await stateLog(c, r.rows[0].id, 'open', req.user!.id);
      return r.rows[0].id as number;
    });
    if (head && head !== req.user!.id) await notify([head], 'hire', `HR открыл вакансию: ${title}`, `Решения по кандидатам будут приходить вам в «Мои решения». Открыл(а): ${req.user!.name}`, '#/team/hire?tab=myrequests');
    return { vacancy: await vacRow(id) };
  });
  // move a board vacancy to the guided workflow: each candidate gets the step matching its stage, in the same column order
  const STAGE_STEP: Record<string, string> = { new: 'resume', work: 'phone', interview: 'interview', offer: 'approved', hired: 'hired', rejected: 'rejected' };
  app.post('/api/hire/vacancies/:id/guided', R_ONLY, async (req, reply) => {
    const id = Number((req.params as any).id), u = req.user!;
    const v = await vacRow(id);
    if (!v || !(await vacVisible(u, id))) return err(reply, 404, 'not_found');
    const result = await tx(async (c) => {
      const cur = (await c.query('SELECT guided,state FROM hire_vacancies WHERE id=$1 FOR UPDATE', [id])).rows[0];
      if (cur.guided) return 'already';
      if (cur.state === 'closed') return 'closed';
      const head = await decider(c, (req.body as any)?.hiring_manager_id);
      if (!head) return 'head_required';
      await c.query('UPDATE hire_vacancies SET guided=true,hiring_manager_id=$2 WHERE id=$1', [id, head]);
      await c.query(`INSERT INTO hire_vacancy_members(vacancy_id,user_id,role) VALUES($1,$2,'hm') ON CONFLICT (vacancy_id,user_id) DO NOTHING`, [id, head]);
      const rows = (await c.query(`SELECT p.id,p.user_id,p.status_changed_at,s.type FROM hire_pipeline p LEFT JOIN hire_statuses s ON s.id=p.status_id WHERE p.vacancy_id=$1`, [id])).rows;
      for (const p of rows) {
        const step = (STAGE_STEP[p.type] ?? 'resume') as keyof typeof STEP_WAITING;
        await c.query(`UPDATE hire_pipeline SET flow_step=$2,waiting_on=$3,step_entered_at=COALESCE($4,now()) WHERE id=$1`,
          [p.id, step, p.user_id ? null : STEP_WAITING[step], p.status_changed_at]);
        await c.query(`INSERT INTO hire_flow_log(pipeline_id,step,note,by_id) VALUES($1,$2,'Переведено на новый процесс',$3)`, [p.id, step, u.id]);
      }
      await refreshDue(c, rows.map((p) => p.id));        // after guided=true: deadlines count from the time already spent in the stage
      return null;
    });
    if (result) return err(reply, result === 'head_required' ? 400 : 409, result);
    return { ok: true, vacancy: await vacRow(id) };
  });

  const boardCol = (c: { flow_step: string; guided_bucket: string | null; ai_recommendation: string | null }) =>
    c.flow_step === 'resume' && (c.guided_bucket === 'match' || (!c.guided_bucket && c.ai_recommendation === 'advance')) ? 'match'
      : c.flow_step === 'review' ? 'decision' : c.flow_step;
  app.get('/api/hire/vacancies/:id', R_OR_H, async (req, reply) => {
    const u = req.user!, v = await vacRow(Number((req.params as any).id));
    if (!v || !(await vacVisible(u, v.id))) return err(reply, 404, 'not_found');
    const cal = await calendar();
    const statuses = (await q('SELECT * FROM hire_statuses WHERE active ORDER BY ord,id')).rows;
    const cards = (await q(
      `SELECT p.id,p.applicant_id,p.status_id,p.status_changed_at,p.comment,p.flow_step,p.due_at,p.guided_bucket,
        (SELECT ar.result->>'recommendation' FROM hire_ai_reviews ar WHERE ar.pipeline_id=p.id AND ar.result->>'kind' IS DISTINCT FROM 'screen' ORDER BY ar.id DESC LIMIT 1) AS ai_recommendation,
        a.first_name,a.last_name,a.position,a.user_id,a.phone,a.email,s.name AS source,
        (SELECT id FROM hire_resumes WHERE applicant_id=a.id ORDER BY id DESC LIMIT 1) AS resume_id,
        (SELECT mime FROM hire_resumes WHERE applicant_id=a.id ORDER BY id DESC LIMIT 1) AS resume_mime
         FROM hire_pipeline p JOIN hire_applicants a ON a.id=p.applicant_id LEFT JOIN hire_sources s ON s.id=a.source_id WHERE p.vacancy_id=$1 AND NOT a.do_not_contact ORDER BY p.status_changed_at DESC`, [v.id])).rows;
    const out: any[] = [];
    for (const c of cards) {
      if (await hiddenFrom(u, c.user_id)) continue;
      const st = statuses.find((s) => s.id === c.status_id);
      const days = (Date.now() - new Date(c.status_changed_at).getTime()) / 864e5;
      // guided: days past the step deadline (due_at); board vacancies: past the stage's max_days
      const late = v.guided ? (c.due_at && Date.now() > new Date(c.due_at).getTime() ? Math.max(1, Math.floor((Date.now() - new Date(c.due_at).getTime()) / 864e5)) : 0)
        : st?.max_days && !['hired', 'rejected'].includes(st.type) && days > st.max_days ? Math.floor(days - st.max_days) : 0;
      const o = stripContacts(c, cal.hmContacts, u);
      out.push({ id: c.id, applicant_id: c.applicant_id, status_id: c.status_id, status_changed_at: c.status_changed_at, first_name: c.first_name, last_name: c.last_name,
        position: c.position, source: c.source, resume_id: c.resume_id, resume_mime: c.resume_mime, internal: !!c.user_id, late, comment: c.comment, phone: o.phone, email: o.email,
        flow_step: c.flow_step, guided_bucket: c.guided_bucket, ai_recommendation: c.ai_recommendation, col: v.guided ? boardCol(c) : c.status_id });
    }
    // board columns: guided vacancies — the workflow steps, plus «Подходят» next to «Резюме» (AI recommends or HR marked as matching);
    // a resume with the head sits in «Решение руководителя» like a candidate after the interview (colored like the matching stage type), others — the configured stages
    const color = (type: string) => statuses.find((s) => s.type === type)?.color ?? '#8b5cf6';
    const columns = v.guided
      ? STEPS.filter((step) => step !== 'review' && (step !== 'approved' || out.some((c) => c.col === 'approved')))
        .flatMap((step) => [{ id: step, name: STEP_LABELS[step][0], name_uz: STEP_LABELS[step][1], type: STEP_STAGE[step], color: color(STEP_STAGE[step]) },
          ...(step === 'resume' ? [{ id: 'match', name: 'Подходят', name_uz: 'Mos keladiganlar', type: 'new', color: color('hired') }] : [])])
      : statuses;
    return {
      vacancy: v, statuses, cards: out, columns, moves: v.guided ? boardMoves() : null,
      // who decides on this vacancy's candidates: a drop on «Решение руководителя» sends the candidate to this head
      head: v.guided && v.hiring_manager_id ? (await q('SELECT id,name FROM users WHERE id=$1 AND active', [v.hiring_manager_id])).rows[0] ?? null : null,
      members: (await q('SELECT m.role,u.id,u.name FROM hire_vacancy_members m JOIN users u ON u.id=m.user_id WHERE m.vacancy_id=$1', [v.id])).rows,
      asks: v.guided ? (await q(`SELECT a.id,a.kind,a.text,a.created_at,a.done_at,a.outcome,a.answer,COALESCE(u.name,'удалённый сотрудник') AS author,d.name AS done_by_name FROM hire_vacancy_asks a
        LEFT JOIN users u ON u.id=a.by_id LEFT JOIN users d ON d.id=a.done_by WHERE a.vacancy_id=$1 ORDER BY a.id DESC LIMIT 20`, [v.id])).rows : [],
      reasons: (await q('SELECT * FROM hire_reject_reasons WHERE active ORDER BY id')).rows,
    };
  });
  app.get('/api/hire/vacancies/:id/ai-reviews', R_ONLY, async (req, reply) => {
    const id = Number((req.params as any).id);
    if (!Number.isSafeInteger(id) || id < 1) return err(reply, 404, 'not_found');
    const vacancy = await vacRow(id);
    if (!vacancy || !(await vacVisible(req.user!, id))) return err(reply, 404, 'not_found');
    const rows = (await q(`SELECT p.id AS pipeline_id,p.applicant_id,a.first_name,a.last_name,a.user_id,
        EXISTS(SELECT 1 FROM hire_resumes f WHERE f.applicant_id=a.id) AS has_resume,
        (pr.raw_text IS NOT NULL AND length(trim(pr.raw_text))>0) AS has_text,
        r.result,r.created_at AS reviewed_at,
        CASE WHEN r.id IS NULL THEN false ELSE
          COALESCE(pr.updated_at>r.created_at,false) OR
          EXISTS(SELECT 1 FROM hire_resumes f WHERE f.applicant_id=a.id AND f.created_at>r.created_at) OR
          v.updated_at>r.created_at END AS stale
      FROM hire_pipeline p JOIN hire_vacancies v ON v.id=p.vacancy_id
      JOIN hire_applicants a ON a.id=p.applicant_id
      LEFT JOIN hire_applicant_profile pr ON pr.applicant_id=a.id
      LEFT JOIN LATERAL (SELECT result,created_at,id FROM hire_ai_reviews
        WHERE pipeline_id=p.id AND result->>'kind' IS DISTINCT FROM 'screen' ORDER BY id DESC LIMIT 1) r ON true
      WHERE p.vacancy_id=$1 AND NOT a.anonymized AND NOT a.do_not_contact
      ORDER BY p.id`, [id])).rows;
    const reviews = [];
    for (const row of rows) {
      if (await hiddenFrom(req.user!, row.user_id)) continue;
      const { user_id: _userId, ...visible } = row;
      reviews.push(visible);
    }
    return { reviews };
  });
  app.patch('/api/hire/vacancies/:id', R_ONLY, async (req, reply) => {
    const v = await vacRow(Number((req.params as any).id));
    if (!v) return err(reply, 404, 'not_found');
    const b = (req.body ?? {}) as any;
    const pos = b.position_code === undefined ? v.position_code : (S(b.position_code, 10) || null);
    if (pos && !POSITIONS[pos]) return err(reply, 400, 'invalid');
    let nodeId = v.node_id, deptId = b.dept_id === undefined ? v.dept_id : (I(b.dept_id) || null);
    if (b.node_id !== undefined) {
      const all = await orgNodes(), node = all.find((n) => n.id === I(b.node_id) && !n.archived && n.kind !== 'root') ?? null;
      if (!node && (I(b.node_id) || v.guided)) return err(reply, 400, 'node_required', { field: 'node_id' });
      nodeId = node?.id ?? null;
      if (b.dept_id === undefined && nodeId !== v.node_id) deptId = node ? deptIdOfNode(all, node.id) : null;
    }
    const r = await q(`UPDATE hire_vacancies SET title=$1,dept_id=$2,position_code=$3,description=$4,quota=$5,node_id=$7,
      salary_range=$8,category=$9,opening_reason=$10,updated_at=now() WHERE id=$6 RETURNING *`,
      [S(b.title, 120) || v.title, deptId, pos,
        b.description === undefined ? v.description : S(b.description, 5000), Math.max(1, I(b.quota) || v.quota), v.id,
        nodeId, S(b.salary_range ?? v.salary_range, 200),
        S(b.category ?? v.category, 120), S(b.opening_reason ?? v.opening_reason, 500)]);
    return { vacancy: await vacRow(r.rows[0].id) };
  });
  app.post('/api/hire/vacancies/:id/state', R_ONLY, async (req, reply) => {
    const id = Number((req.params as any).id), b = (req.body ?? {}) as any, act = b.action;
    if (!Number.isSafeInteger(id) || id < 1) return err(reply, 400, 'invalid');
    const result = await tx(async (c) => {
      const v = (await c.query('SELECT * FROM hire_vacancies WHERE id=$1 FOR UPDATE', [id])).rows[0];
      if (!v) return { error: 'not_found' as const };
      if (v.guided && !req.user!.roles.includes('hr')) return { error: 'forbidden' as const };
      let next: string, reason: string | null = null, closeNote = '', closedAt: Date | null = null;
      if (act === 'hold' && v.state === 'open') next = 'hold';
      else if (act === 'resume' && v.state === 'hold') next = 'open';
      else if (act === 'reopen' && v.state === 'closed') next = 'open';
      else if (act === 'close' && v.state !== 'closed') {
        next = 'closed'; closedAt = new Date();
        if (v.guided) {
          const stats = (await c.query(`SELECT count(*) FILTER (WHERE p.flow_step IN ('ready','hired'))::int AS hired
            FROM hire_pipeline p WHERE p.vacancy_id=$1`, [v.id])).rows[0];
          const remaining = Math.max(0, Number(v.quota) - Number(stats.hired));
          closeNote = S(b.note, 1000);
          if (remaining > 0 && !closeNote) return { error: 'close_note_required' as const, remaining };
          reason = remaining > 0 ? 'cancelled' : 'filled';
        } else if (['filled', 'cancelled'].includes(b.reason)) reason = b.reason;
        else return { error: 'invalid' as const };
      } else return { error: 'bad_transition' as const };
      await c.query('UPDATE hire_vacancies SET state=$1,close_reason=$2,close_note=$3,closed_at=$4,updated_at=now() WHERE id=$5',
        [next, reason, closeNote, closedAt, v.id]);
      await stateLog(c, v.id, next, req.user!.id);
      const answered = next === 'closed' ? ['close'] : next === 'hold' ? ['hold'] : v.state === 'closed' ? ['reopen'] : ['resume'];
      await c.query(`UPDATE hire_vacancy_asks SET done_at=now(),done_by=$2,outcome='done' WHERE vacancy_id=$1 AND done_at IS NULL AND kind=ANY($3::text[])`, [v.id, req.user!.id, answered]);
      const reopened = v.guided && next === 'open' && v.hiring_manager_id && v.hiring_manager_id !== req.user!.id ? { head: v.hiring_manager_id as number, title: v.title as string, again: v.state === 'closed' } : null;
      return { id: v.id, reopened, told: v.guided && next === 'closed' && v.hiring_manager_id && v.hiring_manager_id !== req.user!.id ? { head: v.hiring_manager_id as number, title: v.title as string, reason, note: closeNote } : null };
    });
    if ('error' in result && result.error) {
      const code = result.error === 'not_found' ? 404 : result.error === 'forbidden' ? 403 : result.error === 'close_note_required' ? 400 : 409;
      return err(reply, code, result.error, 'remaining' in result ? { remaining: result.remaining } : {});
    }
    // the head the vacancy was opened for learns that it is closed, and why
    if ('reopened' in result && result.reopened) await notify([result.reopened.head], 'hire', `${result.reopened.again ? 'Вакансия снова открыта' : 'Вакансия возобновлена'}: ${S(result.reopened.title, 80)}`, `HR: ${req.user!.name}`, '#/team/hire?tab=myrequests');
    if (result.told) await notify([result.told.head], 'hire', `Вакансия закрыта: ${S(result.told.title, 80)}`,
      result.told.reason === 'filled' ? 'Все места заняты.' : `Причина: ${S(result.told.note, 300)}`, '#/team/hire?tab=myrequests');
    return { vacancy: await vacRow(result.id) };
  });
  // ---------- what a head asks HR about a vacancy or a request («Мои заявки», the vacancy window) ----------
  // HR closes, pauses, reopens and deletes; the head asks, with a reason. HR answers: done (or the state change does it) / declined.
  type AskKind = 'note' | 'close' | 'hold' | 'reopen' | 'resume' | 'delete';
  const ASK_TITLE: Record<AskKind, string> = {
    note: 'Сообщение руководителя по вакансии', close: 'Руководитель просит закрыть вакансию', hold: 'Руководитель просит приостановить вакансию',
    reopen: 'Руководитель просит открыть вакансию снова', resume: 'Руководитель просит возобновить вакансию', delete: 'Руководитель просит удалить',
  };
  // which asks make sense for a vacancy in this state
  const askFits = (kind: AskKind, state: string) => kind === 'delete' || (kind === 'reopen' ? state === 'closed' : kind === 'resume' ? state === 'hold'
    : kind === 'hold' ? state === 'open' : state !== 'closed');
  async function hrPeople(vacancyId: number | null, except: number) {
    let to = vacancyId ? (await q(`SELECT DISTINCT m.user_id FROM hire_vacancy_members m JOIN user_roles r ON r.user_id=m.user_id AND r.role IN ('hr','recruiter')
      JOIN users u ON u.id=m.user_id WHERE m.vacancy_id=$1 AND u.active AND m.user_id<>$2`, [vacancyId, except])).rows.map((x) => x.user_id as number) : [];
    if (!to.length) to = (await q(`SELECT DISTINCT user_id FROM user_roles WHERE role='hr' AND user_id<>$1`, [except])).rows.map((x) => x.user_id as number);
    return to;
  }
  async function createAsk(reply: import('fastify').FastifyReply, me: AuthUser, target: { vacancyId: number | null; requestId: number | null; title: string }, kind: AskKind, text: string) {
    const dup = (await q(`SELECT 1 FROM hire_vacancy_asks WHERE done_at IS NULL AND kind=$1 AND by_id=$2 AND (vacancy_id=$3 OR request_id=$4)`, [kind, me.id, target.vacancyId, target.requestId])).rows.length;
    if (dup && kind !== 'note') return err(reply, 409, 'already_asked');
    const row = (await q('INSERT INTO hire_vacancy_asks(vacancy_id,request_id,by_id,kind,text) VALUES($1,$2,$3,$4,$5) RETURNING *', [target.vacancyId, target.requestId, me.id, kind, text])).rows[0];
    await notify(await hrPeople(target.vacancyId, me.id), 'hire', `${ASK_TITLE[kind]}: ${S(target.title, 80)}`, `${me.name}: ${S(text, 300)}`,
      target.vacancyId && kind !== 'delete' ? `#/team/hire?tab=vacancies&open=${target.vacancyId}` : '#/team/hire?tab=requests');
    return { ask: row };
  }
  app.post('/api/hire/vacancies/:id/ask', R_OR_H, async (req, reply) => {
    const id = Number((req.params as any).id), b = (req.body ?? {}) as any, me = req.user!;
    const kind = (Object.keys(ASK_TITLE) as AskKind[]).find((k) => k === b.kind) ?? null, text = S(b.text, 1000);
    if (!kind || text.length < 3) return err(reply, 400, 'invalid');
    const v = (await q('SELECT id,title,state,guided,hiring_manager_id FROM hire_vacancies WHERE id=$1', [id])).rows[0];
    if (!v || !v.guided) return err(reply, 404, 'not_found');
    if (v.hiring_manager_id !== me.id) return err(reply, 403, 'forbidden');
    if (!askFits(kind, v.state)) return err(reply, 409, 'state');
    return createAsk(reply, me, { vacancyId: id, requestId: null, title: v.title }, kind, text);
  });
  // a request without a vacancy (waiting, declined, withdrawn): its author may only ask HR to delete it
  app.post('/api/hire/requests/:id/ask', R_OR_H, async (req, reply) => {
    const id = Number((req.params as any).id), b = (req.body ?? {}) as any, me = req.user!, text = S(b.text, 1000);
    if (b.kind !== 'delete' || text.length < 3) return err(reply, 400, 'invalid');
    const r = (await q('SELECT id,requester_id,vacancy_id,data FROM hire_requests WHERE id=$1', [id])).rows[0];
    if (!r) return err(reply, 404, 'not_found');
    if (r.requester_id !== me.id) return err(reply, 403, 'forbidden');
    if (r.vacancy_id) return err(reply, 409, 'has_vacancy');
    return createAsk(reply, me, { vacancyId: null, requestId: id, title: r.data?.title ?? `№${id}` }, 'delete', text);
  });
  // HR: every ask (open first); a head: their own
  app.get('/api/hire/asks', R_OR_H, async (req) => {
    const me = req.user!, hr = me.roles.includes('hr') || me.roles.includes('recruiter');
    return { asks: (await q(`SELECT a.id,a.kind,a.text,a.created_at,a.done_at,a.outcome,a.answer,a.vacancy_id,a.request_id,a.by_id,COALESCE(u.name,'удалённый сотрудник') AS author,d.name AS done_by_name,
        COALESCE(v.title, r.data->>'title') AS title, v.state AS vacancy_state
      FROM hire_vacancy_asks a LEFT JOIN users u ON u.id=a.by_id LEFT JOIN users d ON d.id=a.done_by
      LEFT JOIN hire_vacancies v ON v.id=a.vacancy_id LEFT JOIN hire_requests r ON r.id=a.request_id
      WHERE ${hr ? 'true' : 'a.by_id=$1'} ORDER BY (a.done_at IS NULL) DESC, a.id DESC LIMIT 200`, hr ? [] : [me.id])).rows };
  });
  // HR answers an ask by hand: done, or declined with an answer the head sees
  async function answerAsk(reply: import('fastify').FastifyReply, me: AuthUser, askId: number, vacancyId: number | null, outcome: 'done' | 'declined', answer: string) {
    if (outcome === 'declined' && answer.length < 3) return err(reply, 400, 'invalid');
    const r = (await q(`UPDATE hire_vacancy_asks a SET done_at=now(),done_by=$2,outcome=$3,answer=NULLIF($4,'')
      WHERE a.id=$1 AND a.done_at IS NULL AND ($5::int IS NULL OR a.vacancy_id=$5)
      RETURNING a.by_id,a.kind,COALESCE((SELECT title FROM hire_vacancies WHERE id=a.vacancy_id),(SELECT data->>'title' FROM hire_requests WHERE id=a.request_id)) AS title`,
      [askId, me.id, outcome, answer, vacancyId])).rows[0];
    if (!r) return err(reply, 404, 'not_found');
    if (outcome === 'declined') await notify([r.by_id], 'hire', `HR отклонил просьбу: ${S(r.title, 80)}`, S(answer, 300), '#/team/hire?tab=myrequests');
    return { ok: true };
  }
  app.post('/api/hire/asks/:id/answer', HR_ONLY, async (req, reply) => {
    const b = (req.body ?? {}) as any;
    return answerAsk(reply, req.user!, Number((req.params as any).id), null, b.outcome === 'declined' ? 'declined' : 'done', S(b.answer, 1000));
  });
  app.post('/api/hire/vacancies/:id/asks/:askId/done', HR_ONLY, async (req, reply) => {
    const p = req.params as any;
    return answerAsk(reply, req.user!, Number(p.askId), Number(p.id), 'done', '');
  });

  // ---------- «Мои заявки»: the head edits or withdraws a request HR has not decided yet ----------
  async function ownWaiting(reply: import('fastify').FastifyReply, me: AuthUser, id: number) {
    const r = (await q('SELECT * FROM hire_requests WHERE id=$1', [id])).rows[0];
    if (!r) return err(reply, 404, 'not_found');
    if (r.requester_id !== me.id) return err(reply, 403, 'forbidden');
    if (r.status !== 'new' || !r.data?.guided) return err(reply, 409, 'decided');
    return r;
  }
  app.patch('/api/hire/requests/:id', R_OR_H, async (req, reply) => {
    const me = req.user!, id = Number((req.params as any).id);
    const r = await ownWaiting(reply, me, id); if (reply.sent) return r;
    const data = ((req.body as any)?.data ?? {}) as Record<string, unknown>;
    const cf = await cleanRequestFields(data);
    if ('field' in cf) return err(reply, 400, 'invalid', { field: cf.field });
    const hd = await headRequestData(me.id, data, cf.clean, I((req.body as any)?.node_id) || 0);
    if ('field' in hd) return err(reply, 400, 'invalid', { field: hd.field });
    const row = (await q(`UPDATE hire_requests SET data=$2,node_id=COALESCE($3,node_id) WHERE id=$1 AND status='new' RETURNING *`, [id, JSON.stringify(cf.clean), hd.node])).rows[0];
    if (!row) return err(reply, 409, 'decided');
    await notify(await hrPeople(null, me.id), 'hire', `Заявка изменена: ${S(cf.clean.title, 80)}`, `${me.name} изменил(а) заявку — она ждёт решения`, '#/team/hire?tab=requests');
    return { request: row };
  });
  app.post('/api/hire/requests/:id/withdraw', R_OR_H, async (req, reply) => {
    const me = req.user!, id = Number((req.params as any).id);
    const r = await ownWaiting(reply, me, id); if (reply.sent) return r;
    const row = (await q(`UPDATE hire_requests SET status='withdrawn',decided_by=$2,decided_at=now(),note=$3 WHERE id=$1 AND status='new' RETURNING *`,
      [id, me.id, S((req.body as any)?.note, 500)])).rows[0];
    if (!row) return err(reply, 409, 'decided');
    await notify(await hrPeople(null, me.id), 'hire', `Заявка отозвана: ${S(r.data?.title, 80)}`, `${me.name} отозвал(а) заявку`, '#/team/hire?tab=requests');
    return { request: row };
  });

  // ---------- HR deletes a request or a vacancy, at any time ----------
  // A request and the vacancy opened from it go together. Candidates stay in the base; their way through this vacancy goes.
  async function deleteHiring(me: AuthUser, vacancyIds: number[], requestIds: number[]) {
    const told = await tx(async (c) => {
      const vs = vacancyIds.length ? (await c.query('SELECT id,title,hiring_manager_id FROM hire_vacancies WHERE id=ANY($1::int[]) FOR UPDATE', [vacancyIds])).rows : [];
      const rs = (await c.query('SELECT id,requester_id,vacancy_id,data FROM hire_requests WHERE id=ANY($1::int[]) OR vacancy_id=ANY($2::int[])', [requestIds, vacancyIds])).rows;
      const people = new Map<number, string>();
      for (const v of vs) if (v.hiring_manager_id) people.set(v.hiring_manager_id, v.title);
      for (const r of rs) people.set(r.requester_id, r.data?.title ?? `№${r.id}`);
      const vids = [...new Set([...vs.map((v) => v.id as number), ...rs.map((r) => r.vacancy_id as number).filter(Boolean)])];
      await c.query('DELETE FROM hire_requests WHERE id=ANY($1::int[])', [rs.map((r) => r.id)]);
      if (vids.length) await c.query('DELETE FROM hire_vacancies WHERE id=ANY($1::int[])', [vids]);
      return [...people].filter(([uid]) => uid !== me.id);
    });
    for (const [uid, title] of told) await notify([uid], 'hire', `HR удалил: ${S(title, 80)}`, `Удалил(а): ${me.name}`, '#/team/hire?tab=myrequests');
  }
  app.delete('/api/hire/requests/:id', HR_ONLY, async (req, reply) => {
    const id = Number((req.params as any).id);
    if (!(await q('SELECT 1 FROM hire_requests WHERE id=$1', [id])).rows.length) return err(reply, 404, 'not_found');
    await deleteHiring(req.user!, [], [id]);
    return { ok: true };
  });
  app.delete('/api/hire/vacancies/:id', HR_ONLY, async (req, reply) => {
    const id = Number((req.params as any).id);
    if (!(await q('SELECT 1 FROM hire_vacancies WHERE id=$1', [id])).rows.length) return err(reply, 404, 'not_found');
    await deleteHiring(req.user!, [id], []);
    return { ok: true };
  });
  app.put('/api/hire/vacancies/:id/members/:uid', R_ONLY, async (req, reply) => {
    const p = req.params as any, rl = (req.body as any)?.role === 'hm' ? 'hm' : 'recruiter';
    const u = (await q('SELECT id FROM users WHERE id=$1 AND active', [Number(p.uid)])).rows[0];
    if (!u || !(await vacRow(Number(p.id)))) return err(reply, 404, 'not_found');
    await q(`INSERT INTO hire_vacancy_members(vacancy_id,user_id,role) VALUES($1,$2,$3) ON CONFLICT (vacancy_id,user_id) DO UPDATE SET role=$3`, [Number(p.id), u.id, rl]);
    return { ok: true };
  });
  app.delete('/api/hire/vacancies/:id/members/:uid', R_ONLY, async (req) => {
    const p = req.params as any;
    await q('DELETE FROM hire_vacancy_members WHERE vacancy_id=$1 AND user_id=$2', [Number(p.id), Number(p.uid)]);
    return { ok: true };
  });
  // «Убрать из вакансии»: HR takes a candidate off one vacancy; the candidate stays in «База кандидатов» (still filed under the
  // vacancy's unit, with what they applied for), planned meetings and pending decisions go with the pipeline. Never one who was hired.
  app.delete('/api/hire/pipeline/:id', R_ONLY, async (req, reply) => {
    const u = req.user!, id = Number((req.params as any).id), reason = S((req.query as any)?.reason ?? (req.body as any)?.reason, 1000);
    if (!Number.isSafeInteger(id) || id < 1) return err(reply, 400, 'invalid');
    const r = await tx(async (c) => {
      const p = (await c.query(`SELECT p.*,v.title,v.hiring_manager_id,s.type AS stype FROM hire_pipeline p JOIN hire_vacancies v ON v.id=p.vacancy_id
        LEFT JOIN hire_statuses s ON s.id=p.status_id WHERE p.id=$1 FOR UPDATE OF p`, [id])).rows[0];
      if (!p) return { error: 'not_found' as const };
      if (p.user_id || ['ready', 'hired'].includes(p.flow_step) || p.stype === 'hired') return { error: 'already_hired' as const };
      const heads = (await c.query(`SELECT DISTINCT reviewer_id FROM hire_approvals WHERE pipeline_id=$1 AND status='pending' AND reviewer_id IS NOT NULL`, [id])).rows.map((x) => x.reviewer_id as number);
      const people = (await c.query(`SELECT DISTINCT ip.user_id FROM hire_interviews i JOIN hire_interview_people ip ON ip.interview_id=i.id
        WHERE i.pipeline_id=$1 AND i.status='planned' AND i.starts_at > now()`, [id])).rows.map((x) => x.user_id as number);
      await c.query(`UPDATE hire_applicant_units SET vacancy_id=NULL, vacancy_title=$3 WHERE applicant_id=$1 AND vacancy_id=$2`, [p.applicant_id, p.vacancy_id, p.title]);
      await c.query('DELETE FROM hire_pipeline WHERE id=$1', [id]);
      await c.query("INSERT INTO hire_logs(applicant_id,kind,body,author_id) VALUES($1,'note',$2,$3)",
        [p.applicant_id, `Убран из вакансии «${p.title}»${reason ? `: ${reason}` : ''}`, u.id]);
      const a = (await c.query('SELECT first_name,last_name FROM hire_applicants WHERE id=$1', [p.applicant_id])).rows[0];
      return { told: [...new Set([...heads, ...people])].filter((x) => x !== u.id), title: p.title as string, name: `${a.first_name} ${a.last_name}`.trim() };
    });
    if ('error' in r) return err(reply, r.error === 'not_found' ? 404 : 409, r.error!);
    if (r.told.length) await notify(r.told, 'hire', `Кандидат убран из вакансии: ${r.name}`, `«${r.title}» · ${u.name}${reason ? ': ' + reason : ''}`, '#/team/hire?tab=vacancies');
    await audit(req, 'hire_pipeline_remove', `${id}`);
    return { ok: true };
  });
  // подбор среди сотрудников: тех, кто нацелен на эту должность, с готовностью из «Моего пути»
  app.get('/api/hire/vacancies/:id/matches', R_ONLY, async (req, reply) => {
    const v = await vacRow(Number((req.params as any).id));
    if (!v) return err(reply, 404, 'not_found');
    const internal: any[] = [];
    if (v.position_code) {
      const us = (await q(`SELECT id,name,position_code FROM users WHERE active AND target_position_code=$1`, [v.position_code])).rows;
      for (const u of us) {
        let pct: number | null = null;
        try { pct = (await pathFor(u.id, false, { badges: false }))?.readiness ?? null; } catch { /* оценок ещё нет */ }
        const on = (await q('SELECT 1 FROM hire_pipeline p JOIN hire_applicants a ON a.id=p.applicant_id WHERE a.user_id=$1 AND p.vacancy_id=$2', [u.id, v.id])).rows.length;
        internal.push({ user: { id: u.id, name: u.name, position_code: u.position_code }, pct, on_vacancy: !!on });
      }
      internal.sort((a, b) => (b.pct ?? -1) - (a.pct ?? -1));
    }
    return { internal };
  });

  // ===================== заявки руководителей =====================
  app.get('/api/hire/requests', R_OR_H, async (req) => {
    const u = req.user!;
    // История заявки доступна HR и только её автору, включая администратора без роли HR.
    const rows = u.roles.includes('hr')
      ? (await q(`SELECT r.*,COALESCE(u.name,'удалённый сотрудник') AS requester,db.name AS decided_by_name,(SELECT name FROM users WHERE id=(r.data->>'replaces_id')::int) AS replaces_name,v.title AS vacancy_title,v.state AS vacancy_state,v.quota AS vacancy_quota,v.close_note AS vacancy_close_note,v.close_reason AS vacancy_close_reason,v.closed_at AS vacancy_closed_at,
          a.status AS approval_status,a.reviewer_id AS approval_reviewer_id,ru.name AS approval_reviewer,a.note AS approval_note,a.decided_at AS approval_decided_at,
          (SELECT count(*)::int FROM hire_pipeline p WHERE p.vacancy_id=v.id AND
            ((v.guided AND p.flow_step IN ('ready','hired')) OR (NOT v.guided AND p.status_id IN (SELECT id FROM hire_statuses WHERE type='hired')))) AS vacancy_hired
          FROM hire_requests r LEFT JOIN users u ON u.id=r.requester_id LEFT JOIN users db ON db.id=r.decided_by LEFT JOIN hire_vacancies v ON v.id=r.vacancy_id LEFT JOIN hire_request_approvals a ON a.request_id=r.id LEFT JOIN users ru ON ru.id=a.reviewer_id
          ORDER BY r.created_at DESC LIMIT 200`)).rows
      : (await q(`SELECT r.*,COALESCE(u.name,'удалённый сотрудник') AS requester,db.name AS decided_by_name,(SELECT name FROM users WHERE id=(r.data->>'replaces_id')::int) AS replaces_name,v.title AS vacancy_title,v.state AS vacancy_state,v.quota AS vacancy_quota,v.close_note AS vacancy_close_note,v.close_reason AS vacancy_close_reason,v.closed_at AS vacancy_closed_at,
          a.status AS approval_status,a.reviewer_id AS approval_reviewer_id,ru.name AS approval_reviewer,a.note AS approval_note,a.decided_at AS approval_decided_at,
          (SELECT count(*)::int FROM hire_pipeline p WHERE p.vacancy_id=v.id AND
            ((v.guided AND p.flow_step IN ('ready','hired')) OR (NOT v.guided AND p.status_id IN (SELECT id FROM hire_statuses WHERE type='hired')))) AS vacancy_hired
          FROM hire_requests r LEFT JOIN users u ON u.id=r.requester_id LEFT JOIN users db ON db.id=r.decided_by LEFT JOIN hire_vacancies v ON v.id=r.vacancy_id LEFT JOIN hire_request_approvals a ON a.request_id=r.id LEFT JOIN users ru ON ru.id=a.reviewer_id
          WHERE r.requester_id=$1 OR a.reviewer_id=$1 ORDER BY r.created_at DESC LIMIT 200`, [u.id])).rows;
    return { requests: rows };
  });
  // the head's request form: units they run and their team (for «кого заменяем»: also people who left in the last 6 months)
  async function headRequestForm(userId: number) {
    const all = await orgNodes(), mine = all.filter((n) => n.head_user_id === userId && !n.archived);
    const unitIds = [...new Set(mine.flatMap((n) => subtreeIds(all, n.id)))];
    const team = (await q(`SELECT id,name,position,employment='dismissed' AS left FROM users
      WHERE id<>$1 AND NOT is_system AND (manager_id=$1 OR node_id=ANY($2::int[]))
        AND (employment<>'dismissed' OR dismissed_at > now() - interval '6 months')
      ORDER BY (employment='dismissed') DESC, name LIMIT 500`, [userId, unitIds])).rows as { id: number; name: string; position: string | null; left: boolean }[];
    return { nodes: mine.map((n) => ({ id: n.id, name: pathName(all, n.id) })), team };
  }
  app.get('/api/hire/requests/form', R_OR_H, async (req) => headRequestForm(req.user!.id));
  // a department head: vacancies HR opened for them (they decide on the candidates) without their own request — «Мои заявки» shows them as news
  app.get('/api/hire/requests/opened-for-me', R_OR_H, async (req) => ({ vacancies: (await q(
    `SELECT v.id,v.title,v.state,v.quota,v.created_at,o.name AS opened_by FROM hire_vacancies v JOIN users o ON o.id=v.owner_id
      WHERE v.guided AND v.state<>'closed' AND v.hiring_manager_id=$1 AND v.owner_id<>$1
        AND NOT EXISTS (SELECT 1 FROM hire_requests r WHERE r.vacancy_id=v.id AND r.requester_id=$1)
      ORDER BY v.created_at DESC LIMIT 100`, [req.user!.id])).rows }));
  // the request form fields (configured by the admin): required ones filled, values trimmed
  async function cleanRequestFields(data: Record<string, unknown>): Promise<{ clean: Record<string, unknown> } | { field: string }> {
    const fields = (await q(`SELECT * FROM hire_form_fields WHERE form='request' AND active`)).rows;
    const clean: Record<string, unknown> = {};
    for (const f of fields) {
      const v = data[f.key];
      if (f.required && (v === undefined || v === null || String(v).trim() === '')) return { field: f.key };
      if (v !== undefined) clean[f.key] = f.type === 'number' ? Number(v) : S(v, 2000);
    }
    return { clean };
  }
  // a head's guided request: their own unit (and its department), requirements, who is replaced / why a new place
  async function headRequestData(userId: number, data: Record<string, unknown>, clean: Record<string, unknown>, askedNode: number): Promise<{ node: number | null } | { field: string }> {
    const form = await headRequestForm(userId);
    if (askedNode && !form.nodes.some((n) => n.id === askedNode)) return { field: 'node_id' };
    const node = askedNode || form.nodes[0]?.id || null;
    const nd = node ? (await orgNodes()).find((n) => n.id === node) : null;
    if (nd?.dept_id) clean.dept_id = nd.dept_id;
    delete clean.category;
    if (String(clean.description ?? '').trim().length < 20) return { field: 'description' };
    const rid = I(data.replaces_id);
    if (rid) { if (!form.team.some((t) => t.id === rid)) return { field: 'replaces_id' }; clean.replaces_id = rid; }
    const why = S(data.reason_note, 500);
    if (why) clean.reason_note = why;
    clean.guided = true;
    return { node };
  }
  app.post('/api/hire/requests', R_OR_H, async (req, reply) => {
    const data = ((req.body as any)?.data ?? {}) as Record<string, unknown>;
    const cf = await cleanRequestFields(data);
    if ('field' in cf) return err(reply, 400, 'invalid', { field: cf.field });
    const clean = cf.clean;
    // узел, куда нужен человек: указан в заявке или первый узел, которым руководит автор
    let node = I((req.body as any)?.node_id) || (await q('SELECT id FROM org_nodes WHERE head_user_id=$1 AND NOT archived ORDER BY id LIMIT 1', [req.user!.id])).rows[0]?.id || null;
    const deptId = I(clean.dept_id) || req.user!.dept_id || null;
    let reviewer: number | null, guidedBy: 'hr' | 'head' | null = null;
    // «Моя команда»: HR opens the vacancy at once and the department head is only told; a head's request goes to HR, who approves it
    if ((req.body as any)?.guided) {
      const autoOpen = req.user!.roles.includes('hr');
      if (!autoOpen && !req.user!.roles.includes('head')) return err(reply, 403, 'forbidden');
      clean.guided = true;
      if (autoOpen) {
        if (!I(clean.dept_id)) return err(reply,400,'department_required');
        const lead = (await q(`SELECT n.id,n.head_user_id FROM org_nodes n JOIN users u ON u.id=n.head_user_id
          WHERE n.dept_id=$1 AND n.head_user_id<>$2 AND NOT n.archived AND u.active AND u.employment<>'dismissed' AND NOT u.is_system
          AND EXISTS(SELECT 1 FROM user_roles WHERE user_id=u.id AND role='head')
          ORDER BY (n.kind='dept') DESC,n.id LIMIT 1`, [deptId,req.user!.id])).rows[0];
        if (!lead) return err(reply,409,'department_head_required');
        node = lead.id;
        reviewer = lead.head_user_id;
        guidedBy = 'hr';
      } else {
        reviewer = null; guidedBy = 'head';
        // the unit is one the head runs (asked in the form only when there are several); the department comes from it
        const hd = await headRequestData(req.user!.id, data, clean, I((req.body as any)?.node_id) || 0);
        if ('field' in hd) return err(reply, 400, 'invalid', { field: hd.field });
        node = hd.node ?? node;
      }
    }
    if (guidedBy === 'hr') {
      const head = reviewer!, me = req.user!;
      const opened = await tx(async c => {
        const row = (await c.query('INSERT INTO hire_requests(requester_id,data,node_id) VALUES($1,$2,$3) RETURNING *', [me.id, JSON.stringify(clean), node])).rows[0];
        return { row, vacancy: await openRequestVacancy(c, row, me.id, head, {}, me.id) };
      });
      await notify([head], 'hire', `HR открыл вакансию: ${S(clean.title, 80)}`, `Решения по кандидатам будут приходить вам в «Мои решения». Открыл(а): ${me.name}`, '#/team/hire?tab=myrequests');
      return { request: { ...opened.row, status: 'accepted', vacancy_id: opened.vacancy }, vacancy: await vacRow(opened.vacancy) };
    }
    if (guidedBy === 'head') {
      const row = (await q('INSERT INTO hire_requests(requester_id,data,node_id) VALUES($1,$2,$3) RETURNING *', [req.user!.id, JSON.stringify(clean), node])).rows[0];
      const hrs = (await q(`SELECT DISTINCT user_id FROM user_roles WHERE role='hr'`)).rows.map((x) => x.user_id as number);
      await notify(hrs, 'hire', `Заявка на вакансию: ${S(clean.title, 80)}`, `От руководителя: ${req.user!.name} — нужно одобрить`, '#/team/hire?tab=requests');
      return { request: row };
    }
    reviewer ??= deptId == null ? null : (await q(`SELECT n.head_user_id AS id FROM org_nodes n WHERE n.dept_id=$1 AND n.head_user_id IS NOT NULL AND n.head_user_id<>$2 AND NOT n.archived ORDER BY (n.kind='dept') DESC,n.id LIMIT 1`, [deptId, req.user!.id])).rows[0]?.id ?? null;
    const request = await tx(async c => {
      const row = (await c.query('INSERT INTO hire_requests(requester_id,data,node_id) VALUES($1,$2,$3) RETURNING *', [req.user!.id, JSON.stringify(clean), node])).rows[0];
      await c.query(`INSERT INTO hire_request_approvals(request_id,reviewer_id,status) VALUES($1,$2,$3)`, [row.id, reviewer, reviewer ? 'pending' : 'unassigned']);
      return row;
    });
    const recs = (await q(clean.guided
      ? `SELECT DISTINCT user_id FROM user_roles WHERE role='hr'`
      : `SELECT DISTINCT user_id FROM user_roles WHERE role IN ('hr','admin') OR role='recruiter'`)).rows.map((x) => x.user_id as number);
    await notify(reviewer ? [reviewer] : recs, 'hire', `📋 Заявка на подбор: ${S(clean.title, 80)}`, `От: ${req.user!.name}`,
      reviewer ? '#/team/hire?tab=decisions' : clean.guided ? '#/team/hire?tab=requests' : '#/hire/req');
    return { request };
  });
  app.post('/api/hire/requests/:id/approval', R_OR_H, async (req, reply) => {
    const id = Number((req.params as any).id), b = (req.body ?? {}) as any, u = req.user!;
    if (!Number.isSafeInteger(id) || !['approved','rejected'].includes(b.status) || (b.status === 'rejected' && !S(b.note,500).trim())) return err(reply,400,'invalid');
    const decision = await tx(async c => {
      const rq = (await c.query('SELECT * FROM hire_requests WHERE id=$1 FOR UPDATE',[id])).rows[0];
      if (!rq || rq.status !== 'new') return null;
      const result = await c.query(`UPDATE hire_request_approvals SET status=$3,note=$4,decided_at=now() WHERE request_id=$1 AND reviewer_id=$2 AND status='pending' RETURNING request_id`, [id,u.id,b.status,S(b.note,500)]);
      if (!result.rowCount) return null;
      if (rq.data.auto_open) {
        if (b.status === 'approved') await openRequestVacancy(c,rq,rq.requester_id,u.id,{},u.id);
        else await c.query(`UPDATE hire_requests SET status='declined',decided_by=$2,decided_at=now() WHERE id=$1`,[id,u.id]);
      }
      return rq;
    });
    if (!decision) return err(reply,403,'forbidden');
    const link = decision.data.guided ? '#/team/hire?tab=requests' : '#/hire/req';
    await notify([decision.requester_id],'hire',b.status==='approved'?'✅ Ariza bo‘lim rahbari tomonidan tasdiqlandi':'✖ Ariza bo‘lim rahbari tomonidan rad etildi',S(b.note,200),link);
    const hrUsers = (await q(`SELECT user_id FROM user_roles WHERE role IN ('hr','recruiter')`)).rows.map((x) => x.user_id as number);
    await notify(hrUsers.filter(x=>x!==decision.requester_id),'hire',b.status==='approved'?'✅ Bo‘lim rahbari arizani tasdiqladi':'✖ Bo‘lim rahbari arizani rad etdi',`#${id}${S(b.note,160) ? ` · ${S(b.note,160)}` : ''}`,link);
    return {ok:true};
  });
  app.post('/api/hire/requests/:id/accept', HR_ONLY, async (req, reply) => {
    const rq = (await q('SELECT * FROM hire_requests WHERE id=$1', [Number((req.params as any).id)])).rows[0];
    if (!rq) return err(reply, 404, 'not_found');
    if (rq.status !== 'new') return err(reply, 409, 'decided');
    const approval = (await q('SELECT status FROM hire_request_approvals WHERE request_id=$1',[rq.id])).rows[0];
    if (approval && ['pending','rejected'].includes(approval.status)) return err(reply,409,'department_approval_required');
    const d = rq.data as Record<string, any>, b = (req.body ?? {}) as any, me = req.user!;
    const vid = await tx(async (c) => {
      const locked = (await c.query('SELECT status FROM hire_requests WHERE id=$1 FOR UPDATE', [rq.id])).rows[0];
      if (locked?.status !== 'new') return null;
      return openRequestVacancy(c,rq,me.id,rq.requester_id,b);
    });
    if (!vid) return err(reply, 409, 'decided');
    await notify([rq.requester_id], 'hire', '✅ Заявка принята', S(d.title, 100), d.guided ? '#/team/hire?tab=myrequests' : `#/hire/v/${vid}`);
    return { vacancy: await vacRow(vid) };
  });
  app.post('/api/hire/requests/:id/decline', HR_ONLY, async (req, reply) => {
    if (!S((req.body as any)?.note,500).trim()) return err(reply,400,'reason_required');
    const request = (await q('SELECT data FROM hire_requests WHERE id=$1',[Number((req.params as any).id)])).rows[0];
    const approval = (await q('SELECT status FROM hire_request_approvals WHERE request_id=$1',[Number((req.params as any).id)])).rows[0];
    if (approval && ['pending','rejected'].includes(approval.status)) return err(reply,409,'department_approval_required');
    const r = await q(`UPDATE hire_requests SET status='declined',note=$1,decided_by=$2,decided_at=now() WHERE id=$3 AND status='new' RETURNING requester_id,data`,
      [S((req.body as any)?.note, 500), req.user!.id, Number((req.params as any).id)]);
    if (!r.rows.length) return err(reply, 409, 'decided');
    await notify([r.rows[0].requester_id], 'hire', 'Заявка отклонена', S((req.body as any)?.note, 200), request?.data.guided ? '#/team/hire?tab=myrequests' : '#/hire/req');
    return { ok: true };
  });

  // ===================== кандидаты =====================
  app.get('/api/hire/applicants/duplicates', R_ONLY, async (req) => {
    const qy = (req.query ?? {}) as any;
    return { duplicates: await findDupes(appFields(qy), Number(qy.exclude) || 0) };
  });
  app.post('/api/hire/applicants/from-user/:uid', R_ONLY, async (req, reply) => {
    const u = (await q('SELECT id,name,position_code FROM users WHERE id=$1 AND active', [Number((req.params as any).uid)])).rows[0];
    if (!u) return err(reply, 404, 'not_found');
    const ex = (await q('SELECT * FROM hire_applicants WHERE user_id=$1', [u.id])).rows[0];
    if (ex) return { applicant: pubApplicant(ex), existed: true };
    let src = (await q(`SELECT id FROM hire_sources WHERE name='Внутренний'`)).rows[0];
    if (!src) src = (await q(`INSERT INTO hire_sources(name) VALUES('Внутренний') RETURNING id`)).rows[0];
    const parts = String(u.name).split(/\s+/);
    const a = appFields({ first_name: parts[1] ?? parts[0], last_name: parts[1] ? parts[0] : '', middle_name: parts.slice(2).join(' '), position: POSITIONS[u.position_code]?.ru ?? u.position_code });
    const r = await q(`INSERT INTO hire_applicants(first_name,last_name,middle_name,position,source_id,user_id,consent,name_key,created_by) VALUES($1,$2,$3,$4,$5,$6,'given',$7,$8) RETURNING *`,
      [a.first_name, a.last_name, a.middle_name, a.position, src.id, u.id, a.name_key, req.user!.id]);
    return { applicant: pubApplicant(r.rows[0]), existed: false };
  });
  app.get('/api/hire/applicants', R_OR_H, async (req) => {
    const u = req.user!, qs = (req.query ?? {}) as any, cal = await calendar();
    const where = ['NOT a.anonymized','NOT a.do_not_contact','a.deleted_at IS NULL'], args: unknown[] = [];
    if (!isRec(u)) {
      where.push(`a.id IN (SELECT applicant_id FROM hire_pipeline WHERE vacancy_id IN (${inList(await hmVacIds(u))}))`);
      args.push(u.id, u.branch_nodes);
      where.push(`(a.user_id IS NULL OR a.user_id NOT IN (SELECT id FROM users WHERE manager_id=$${args.length - 1} OR node_id = ANY($${args.length}::int[])))`);
    }
    if (qs.q) {
      // поиск не зависит от регистра и локали БД: имя ищется по транслитерированному ключу, телефон по цифрам, почта по нижнему регистру
      const raw = S(qs.q, 80), digits = raw.replace(/\D/g, '');
      const toks = translit(raw).replace(/[^a-z0-9@._ -]/g, '').split(/\s+/).filter(Boolean);
      const parts: string[] = [];
      if (toks.length) { const conds = toks.map((t) => { args.push('%' + t + '%'); return `(a.name_key LIKE $${args.length} OR a.email_norm LIKE $${args.length})`; }); parts.push(`(${conds.join(' AND ')})`); }
      if (digits.length >= 3) { args.push('%' + digits + '%'); parts.push(`a.phone_norm LIKE $${args.length}`); }
      args.push('%' + raw + '%'); parts.push(`a.position ILIKE $${args.length}`);
      where.push(`(${parts.join(' OR ')})`);
    }
    if (I(qs.source)) where.push(`a.source_id=${I(qs.source)}`);
    if (I(qs.tag)) where.push(`a.id IN (SELECT applicant_id FROM hire_applicant_tags WHERE tag_id=${I(qs.tag)})`);
    if (I(qs.vacancy)) where.push(`a.id IN (SELECT applicant_id FROM hire_pipeline WHERE vacancy_id=${I(qs.vacancy)})`);
    const page = Math.max(1, I(qs.page) || 1);
    const total = (await q(`SELECT count(*)::int AS n FROM hire_applicants a WHERE ${where.join(' AND ')}`, args)).rows[0].n;
    const rows = (await q(`SELECT a.*,s.name AS source FROM hire_applicants a LEFT JOIN hire_sources s ON s.id=a.source_id WHERE ${where.join(' AND ')} ORDER BY a.created_at DESC,a.id DESC LIMIT 30 OFFSET ${(page - 1) * 30}`, args)).rows;
    const tags = rows.length ? (await q(`SELECT x.applicant_id,t.id,t.name,t.color FROM hire_applicant_tags x JOIN hire_tags t ON t.id=x.tag_id WHERE x.applicant_id IN (${inList(rows.map((r) => r.id))})`)).rows : [];
    return { total, page, applicants: rows.map((r) => ({ ...pubApplicant(stripContacts(r, cal.hmContacts, u)), tags: tags.filter((t) => t.applicant_id === r.id) })) };
  });
  app.post('/api/hire/applicants', R_ONLY, async (req, reply) => {
    const b = (req.body ?? {}) as any, a = appFields(b);
    if (!a.first_name) return err(reply, 400, 'invalid');
    const dupes = await findDupes(a);
    if (dupes.some((d:any)=>d.do_not_contact&&d.why.some((x:string)=>['phone','email','name_birthday'].includes(x)))) return err(reply,409,'do_not_contact');
    if (dupes.length && !b.force) return err(reply, 409, 'duplicates', { duplicates: dupes });
    const r = await q(`INSERT INTO hire_applicants(first_name,last_name,middle_name,phone,email,birthday,position,company,salary_expect,source_id,name_key,phone_norm,email_norm,created_by)
      VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14) RETURNING *`,
      [a.first_name, a.last_name, a.middle_name, a.phone, a.email, a.birthday, a.position, a.company, a.salary_expect, a.source_id, a.name_key, a.phone_norm, a.email_norm, req.user!.id]);
    // то, что рекрутер разложил из резюме по полям: доп. данные и заметка
    const aid = r.rows[0].id as number;
    for (const x of cleanExtras(b.extras)) await q('INSERT INTO hire_applicant_extra(applicant_id,kind,value,created_by) VALUES($1,$2,$3,$4)', [aid, x.kind, x.value, req.user!.id]);
    const note = S(b.note, 3000);
    if (note) await q("INSERT INTO hire_logs(applicant_id,kind,body,author_id) VALUES($1,'note',$2,$3)", [aid, note, req.user!.id]);
    const resumeText = String(b.resume_text ?? '').slice(0, 60000);
    if (resumeText.trim().length >= 30) await saveProfile(aid, parseResume(resumeText).profile, resumeText, 'rules', req.user!.id);
    // «База кандидатов»: a resume put in the base for a unit, without a vacancy
    const unit = I(b.node_id) && (await orgNodes()).find((n) => n.id === I(b.node_id) && !n.archived);
    if (unit) await q('INSERT INTO hire_applicant_units(applicant_id,node_id) VALUES($1,$2)', [aid, unit.id]);
    return { applicant: pubApplicant(r.rows[0]), duplicates: dupes };
  });
  // ===================== «База кандидатов» =====================
  // Every resume ever uploaded, closed and deleted vacancies included; HR and every head see it (not employees applying inside).
  // The head of a unit the candidate is filed under archives them or moves them to the trash (restorable for 30 days);
  // HR and other heads ask that head. A candidate filed under no unit is handled by HR and by any head.
  const IN_PROCESS = `(a.user_id IS NOT NULL OR EXISTS(SELECT 1 FROM hire_pipeline p JOIN hire_vacancies v ON v.id=p.vacancy_id JOIN hire_statuses s ON s.id=p.status_id
      WHERE p.applicant_id=a.id AND (p.user_id IS NOT NULL OR p.flow_step='hired' OR s.type='hired'
        OR (v.state<>'closed' AND (p.flow_step IN ('interview','decision','approved','ready') OR (NOT v.guided AND s.type IN ('interview','offer'))))
        OR EXISTS(SELECT 1 FROM hire_interviews i WHERE i.pipeline_id=p.id AND i.status='planned'))))`;
  const BASE_STATUS = `CASE WHEN a.user_id IS NOT NULL OR EXISTS(SELECT 1 FROM hire_pipeline p JOIN hire_statuses s ON s.id=p.status_id WHERE p.applicant_id=a.id AND (p.flow_step='hired' OR s.type='hired')) THEN 'hired'
      WHEN ${IN_PROCESS} THEN 'process'
      WHEN EXISTS(SELECT 1 FROM hire_pipeline p WHERE p.applicant_id=a.id AND p.guided_bucket='match') THEN 'match'
      WHEN EXISTS(SELECT 1 FROM hire_pipeline p WHERE p.applicant_id=a.id AND p.guided_bucket='reserve') THEN 'reserve'
      WHEN EXISTS(SELECT 1 FROM hire_pipeline p WHERE p.applicant_id=a.id) THEN
        CASE WHEN NOT EXISTS(SELECT 1 FROM hire_pipeline p JOIN hire_statuses s ON s.id=p.status_id WHERE p.applicant_id=a.id AND p.flow_step IS DISTINCT FROM 'rejected' AND s.type<>'rejected') THEN 'rejected' ELSE 'active' END
      ELSE 'none' END`;
  // the heads a candidate's units answer to (nearest head up the structure)
  async function unitHeads(aid: number): Promise<number[]> {
    const all = await orgNodes(), byId = new Map(all.map((n) => [n.id, n]));
    const nodes = (await q('SELECT DISTINCT node_id FROM hire_applicant_units WHERE applicant_id=$1', [aid])).rows.map((r) => r.node_id as number);
    const heads = new Set<number>();
    for (const id of nodes) for (let n = byId.get(id), i = 0; n && i < 50; n = n.parent_id ? byId.get(n.parent_id) : undefined, i++) if (n.head_user_id) { heads.add(n.head_user_id); break; }
    return [...heads];
  }
  async function baseManages(u: AuthUser, aid: number) {
    const nodes = (await q('SELECT DISTINCT node_id FROM hire_applicant_units WHERE applicant_id=$1', [aid])).rows.map((r) => r.node_id as number);
    return nodes.length ? nodes.some((n) => u.branch_nodes.includes(n)) : true;   // under no unit: HR and every head (the routes are HR-or-head only)
  }
  const baseHr = (u: AuthUser) => u.roles.includes('hr') || u.roles.includes('recruiter');

  app.get('/api/hire/base', R_OR_H, async (req) => {
    const u = req.user!, qs = (req.query ?? {}) as any, hr = baseHr(u), cal = await calendar();
    const view = ['archive', 'trash'].includes(qs.view) ? qs.view : 'active';
    const where = ['NOT a.anonymized'], args: unknown[] = [u.id];
    where.push(view === 'trash' ? 'a.deleted_at IS NOT NULL' : view === 'archive' ? 'a.deleted_at IS NULL AND a.archived_at IS NOT NULL' : 'a.deleted_at IS NULL AND a.archived_at IS NULL');
    // employees applying inside stay out of heads' sight; a candidate hired from outside does not
    if (!hr) where.push(`(a.user_id IS NULL OR ${HIRED_OUTSIDE})`);
    if (qs.q) {
      // name / phone / e-mail / position / company — and the resume's own text («python», «1С», «английский»)
      const raw = S(qs.q, 80), digits = raw.replace(/\D/g, '');
      const toks = translit(raw).replace(/[^a-z0-9@._ -]/g, '').split(/\s+/).filter(Boolean);
      const parts: string[] = [];
      if (toks.length) { const conds = toks.map((t) => { args.push('%' + t + '%'); return `(a.name_key LIKE $${args.length} OR a.email_norm LIKE $${args.length})`; }); parts.push(`(${conds.join(' AND ')})`); }
      if (digits.length >= 3) { args.push('%' + digits + '%'); parts.push(`a.phone_norm LIKE $${args.length}`); }
      args.push('%' + raw + '%');
      parts.push(`a.position ILIKE $${args.length}`, `a.company ILIKE $${args.length}`,
        `EXISTS(SELECT 1 FROM hire_applicant_profile pr WHERE pr.applicant_id=a.id AND (pr.raw_text ILIKE $${args.length} OR pr.data::text ILIKE $${args.length}))`);
      where.push(`(${parts.join(' OR ')})`);
    }
    if (I(qs.node)) { args.push(subtreeIds(await orgNodes(), I(qs.node)!)); where.push(`EXISTS(SELECT 1 FROM hire_applicant_units x WHERE x.applicant_id=a.id AND x.node_id=ANY($${args.length}::int[]))`); }
    if (I(qs.vacancy)) { args.push(I(qs.vacancy)); where.push(`(EXISTS(SELECT 1 FROM hire_pipeline p WHERE p.applicant_id=a.id AND p.vacancy_id=$${args.length}) OR EXISTS(SELECT 1 FROM hire_applicant_units x WHERE x.applicant_id=a.id AND x.vacancy_id=$${args.length}))`); }
    if (I(qs.source)) { args.push(I(qs.source)); where.push(`a.source_id=$${args.length}`); }
    if (qs.starred === '1') where.push('EXISTS(SELECT 1 FROM hire_applicant_stars st WHERE st.applicant_id=a.id AND st.user_id=$1)');
    const status = ['hired', 'process', 'match', 'reserve', 'rejected', 'active', 'none'].includes(qs.status) ? qs.status : '';
    if (status) { args.push(status); where.push(`(${BASE_STATUS})=$${args.length}`); }
    const page = Math.max(1, I(qs.page) || 1), per = 40;
    const rows = (await q(`SELECT a.id,a.first_name,a.last_name,a.middle_name,a.position,a.company,a.phone,a.email,a.created_at,a.archived_at,a.deleted_at,a.do_not_contact,
        s.name AS source, count(*) OVER() AS total, (${BASE_STATUS}) AS status, ${IN_PROCESS} AS in_process,
        EXISTS(SELECT 1 FROM hire_applicant_stars st WHERE st.applicant_id=a.id AND st.user_id=$1) AS starred,
        (SELECT json_agg(json_build_object('id',r.id,'filename',r.filename,'mime',r.mime,'photo',CASE WHEN r.photo_ver>=${PHOTO_VER} THEN r.photo IS NOT NULL END) ORDER BY r.id DESC) FROM hire_resumes r WHERE r.applicant_id=a.id) AS resumes,
        (SELECT json_agg(json_build_object('id',v.id,'pid',p.id,'title',v.title,'state',v.state,'step',p.flow_step,'stage',st2.type,'bucket',p.guided_bucket) ORDER BY p.created_at DESC)
           FROM hire_pipeline p JOIN hire_vacancies v ON v.id=p.vacancy_id JOIN hire_statuses st2 ON st2.id=p.status_id WHERE p.applicant_id=a.id) AS vacancies,
        (SELECT json_agg(json_build_object('title',x.vacancy_title,'node_id',x.node_id)) FROM hire_applicant_units x WHERE x.applicant_id=a.id AND x.vacancy_id IS NULL AND x.vacancy_title<>'') AS gone,
        (SELECT array_agg(DISTINCT x.node_id) FROM hire_applicant_units x WHERE x.applicant_id=a.id) AS node_ids,
        (SELECT count(*)::int FROM hire_applicant_asks k WHERE k.applicant_id=a.id AND k.done_at IS NULL) AS open_asks
      FROM hire_applicants a LEFT JOIN hire_sources s ON s.id=a.source_id
      WHERE ${where.join(' AND ')} ORDER BY a.created_at DESC, a.id DESC LIMIT ${per} OFFSET ${(page - 1) * per}`, args)).rows;
    const nodes = await orgNodes();
    return {
      total: Number(rows[0]?.total ?? 0), page, per,
      candidates: rows.map(({ total, ...r }) => {
        const ids: number[] = r.node_ids ?? [];
        return { ...stripContacts(r, cal.hmContacts, u), units: ids.map((id) => ({ id, name: pathName(nodes, id) })),
          manage: ids.length ? ids.some((id) => u.branch_nodes.includes(id)) : true };
      }),
    };
  });
  app.post('/api/hire/base/:id/star', R_OR_H, async (req, reply) => {
    const id = Number((req.params as any).id), on = !!(req.body as any)?.on;
    if (!(await appVisible(req.user!, id))) return err(reply, 404, 'not_found');
    if (on) await q('INSERT INTO hire_applicant_stars(user_id,applicant_id) VALUES($1,$2) ON CONFLICT DO NOTHING', [req.user!.id, id]);
    else await q('DELETE FROM hire_applicant_stars WHERE user_id=$1 AND applicant_id=$2', [req.user!.id, id]);
    return { starred: on };
  });
  // archive / trash / restore: the unit's head (HR only for a candidate under no unit; HR may also take one back from the trash)
  app.post('/api/hire/base/:id/:act', R_OR_H, async (req, reply) => {
    const u = req.user!, p = req.params as any, id = Number(p.id), act = String(p.act);
    if (!['archive', 'unarchive', 'trash', 'restore', 'purge'].includes(act)) return err(reply, 404, 'not_found');
    const a = (await q('SELECT id,first_name,last_name,deleted_at,archived_at FROM hire_applicants WHERE id=$1 AND NOT anonymized', [id])).rows[0];
    if (!a || !(await appVisible(u, id))) return err(reply, 404, 'not_found');
    if (!(await baseManages(u, id)) && !((act === 'restore' || act === 'purge') && baseHr(u))) return err(reply, 403, 'ask_head');
    // «Удалить навсегда»: only from the trash, with the resume files; never one who was hired
    if (act === 'purge') {
      if (!a.deleted_at) return err(reply, 409, 'not_in_trash');
      if (!(await purgeApplicantTrash(0, id))) return err(reply, 409, 'already_hired');
      await audit(req, 'hire_base_purge', `${id} ${a.first_name} ${a.last_name}`.trim());
      return { ok: true };
    }
    if (act === 'trash') {
      if ((await q(`SELECT ${IN_PROCESS} AS busy FROM hire_applicants a WHERE a.id=$1`, [id])).rows[0].busy) return err(reply, 409, 'in_process');
      await q('UPDATE hire_applicants SET deleted_at=now(),deleted_by=$2 WHERE id=$1', [id, u.id]);
    } else if (act === 'restore') await q('UPDATE hire_applicants SET deleted_at=NULL,deleted_by=NULL WHERE id=$1', [id]);
    else if (act === 'archive') await q('UPDATE hire_applicants SET archived_at=now(),archived_by=$2 WHERE id=$1', [id, u.id]);
    else await q('UPDATE hire_applicants SET archived_at=NULL,archived_by=NULL WHERE id=$1', [id]);
    // what HR asked for is done
    const kind = act === 'trash' ? 'delete' : act === 'archive' ? 'archive' : null;
    if (kind) {
      const done = (await q(`UPDATE hire_applicant_asks SET done_at=now(),done_by=$2,outcome='done' WHERE applicant_id=$1 AND kind=$3 AND done_at IS NULL RETURNING by_id`, [id, u.id, kind])).rows;
      const who = [...new Set(done.map((r) => r.by_id as number))].filter((x) => x !== u.id);
      if (who.length) await notify(who, 'hire', `${kind === 'delete' ? 'Кандидат удалён в корзину' : 'Кандидат в архиве'}: ${a.first_name} ${a.last_name}`.trim(), `Сделал(а): ${u.name}`, '#/team/hire?tab=candidates');
    }
    await audit(req, `hire_base_${act}`, String(id));
    return { ok: true };
  });
  // HR → the unit's head: archive / delete; the head → HR: «Предложить в мою вакансию»
  app.post('/api/hire/base/:id/ask', R_OR_H, async (req, reply) => {
    const u = req.user!, id = Number((req.params as any).id), b = (req.body ?? {}) as any, kind = String(b.kind), text = S(b.text, 1000);
    if (!['archive', 'delete', 'propose'].includes(kind)) return err(reply, 400, 'invalid');
    const a = (await q('SELECT id,first_name,last_name FROM hire_applicants WHERE id=$1 AND deleted_at IS NULL AND NOT anonymized', [id])).rows[0];
    if (!a || !(await appVisible(u, id))) return err(reply, 404, 'not_found');
    const name = `${a.first_name} ${a.last_name}`.trim();
    let to: number[] = [], vacancyId: number | null = null;
    if (kind === 'propose') {
      if (I(b.vacancy_id)) {
        const mine = await hmVacIds(u);
        const v = (await q(`SELECT id,state FROM hire_vacancies WHERE id=$1`, [I(b.vacancy_id)])).rows[0];
        if (!v || !(mine.includes(v.id) || baseHr(u)) || v.state === 'closed') return err(reply, 400, 'invalid', { field: 'vacancy_id' });
        vacancyId = v.id;
      }
      to = await hrPeople(vacancyId, u.id);
    } else {
      if (text.length < 3) return err(reply, 400, 'invalid');
      to = (await unitHeads(id)).filter((x) => x !== u.id);
      if (!to.length) return err(reply, 409, 'no_head');       // under no unit (or no head there): whoever asks handles it directly
    }
    if ((await q(`SELECT 1 FROM hire_applicant_asks WHERE applicant_id=$1 AND kind=$2 AND by_id=$3 AND done_at IS NULL`, [id, kind, u.id])).rows.length) return err(reply, 409, 'already_asked');
    const row = (await q(`INSERT INTO hire_applicant_asks(applicant_id,kind,by_id,vacancy_id,text) VALUES($1,$2,$3,$4,$5) RETURNING *`, [id, kind, u.id, vacancyId, text])).rows[0];
    const title = kind === 'propose' ? `Руководитель предлагает кандидата: ${name}` : kind === 'delete' ? `Просят удалить кандидата: ${name}` : `Просят архивировать кандидата: ${name}`;
    await notify(to, 'hire', title, `${u.name}${text ? ': ' + S(text, 300) : ''}`, '#/team/hire?tab=candidates');
    return { ask: row };
  });
  // asks about candidates: what I asked, and what is asked of me (HR: proposals; a head: archive / delete of candidates in their units)
  app.get('/api/hire/base-asks', R_OR_H, async (req) => {
    const u = req.user!, hr = baseHr(u);
    const rows = (await q(`SELECT k.*,a.first_name,a.last_name,b.name AS author,d.name AS done_by_name,v.title AS vacancy_title,
        ARRAY(SELECT DISTINCT x.node_id FROM hire_applicant_units x WHERE x.applicant_id=k.applicant_id) AS node_ids
      FROM hire_applicant_asks k JOIN hire_applicants a ON a.id=k.applicant_id JOIN users b ON b.id=k.by_id
      LEFT JOIN users d ON d.id=k.done_by LEFT JOIN hire_vacancies v ON v.id=k.vacancy_id
      WHERE k.done_at IS NULL OR k.done_at > now() - interval '30 days' ORDER BY (k.done_at IS NULL) DESC, k.id DESC LIMIT 300`)).rows;
    return { asks: rows.filter((k) => k.by_id === u.id || (k.kind === 'propose' ? hr : (k.node_ids as number[]).some((n) => u.branch_nodes.includes(n))))
      .map(({ node_ids, ...k }) => ({ ...k, mine: k.by_id === u.id })) };
  });
  app.post('/api/hire/base-asks/:id/answer', R_OR_H, async (req, reply) => {
    const u = req.user!, id = Number((req.params as any).id), b = (req.body ?? {}) as any, answer = S(b.answer, 1000);
    const k = (await q(`SELECT k.*,a.first_name,a.last_name FROM hire_applicant_asks k JOIN hire_applicants a ON a.id=k.applicant_id WHERE k.id=$1 AND k.done_at IS NULL`, [id])).rows[0];
    if (!k) return err(reply, 404, 'not_found');
    if (k.kind === 'propose' ? !baseHr(u) : !(await baseManages(u, k.applicant_id))) return err(reply, 403, 'forbidden');
    if (answer.length < 3) return err(reply, 400, 'invalid');
    await q(`UPDATE hire_applicant_asks SET done_at=now(),done_by=$2,outcome='declined',answer=$3 WHERE id=$1`, [id, u.id, answer]);
    await notify([k.by_id], 'hire', `Просьба отклонена: ${`${k.first_name} ${k.last_name}`.trim()}`, `${u.name}: ${S(answer, 300)}`, '#/team/hire?tab=candidates');
    return { ok: true };
  });

  app.get('/api/hire/applicants/:id', R_OR_H, async (req, reply) => {
    const u = req.user!, id = Number((req.params as any).id), cal = await calendar();
    const a = (await q('SELECT a.*,s.name AS source FROM hire_applicants a LEFT JOIN hire_sources s ON s.id=a.source_id WHERE a.id=$1', [id])).rows[0];
    if (!a || a.do_not_contact || !(await appVisible(u, id))) return err(reply, 404, 'not_found');
    const rec = isRec(u), vis = rec ? null : await hmVacIds(u);
    let pipes = (await q(
      `SELECT p.*,v.title AS vacancy_title,v.state AS vacancy_state,v.guided,s.name AS status_name,s.name_uz AS status_name_uz,s.type AS status_type,s.color AS status_color,rr.name AS reason
         FROM hire_pipeline p JOIN hire_vacancies v ON v.id=p.vacancy_id JOIN hire_statuses s ON s.id=p.status_id LEFT JOIN hire_reject_reasons rr ON rr.id=p.reason_id
        WHERE p.applicant_id=$1 ORDER BY p.created_at DESC`, [id])).rows;
    if (vis) pipes = pipes.filter((p) => vis.includes(p.vacancy_id));
    const pids = pipes.map((p) => p.id);
    const logs = (await q('SELECT l.*,u.name AS author FROM hire_logs l JOIN users u ON u.id=l.author_id WHERE l.applicant_id=$1', [id])).rows.filter((l) => rec || l.kind === 'note');
    const hist = pids.length ? (await q(`SELECT h.entered_at,h.pipeline_id,s.name,s.color,s.type FROM hire_stage_history h JOIN hire_statuses s ON s.id=h.status_id WHERE h.pipeline_id IN (${inList(pids)})`)).rows : [];
    const itv = pids.length ? (await q(`SELECT * FROM hire_interviews WHERE pipeline_id IN (${inList(pids)})`)).rows : [];
    const timeline = [
      ...logs.map((l) => ({ kind: l.kind, at: l.created_at, text: l.body, author: l.author })),
      ...hist.map((h) => ({ kind: 'stage', at: h.entered_at, text: h.name, color: h.color, type: h.type, pipeline_id: h.pipeline_id })),
      ...itv.map((i) => ({ kind: 'interview', at: i.created_at, text: `${i.status}: ${new Date(i.starts_at).toISOString()}`, starts_at: i.starts_at })),
    ].sort((x, y) => +new Date(y.at) - +new Date(x.at));
    const resumes = (await q(`SELECT id,filename,mime,size,created_at FROM hire_resumes WHERE applicant_id=$1 ORDER BY id DESC`, [id])).rows;
    const tags = (await q('SELECT t.id,t.name,t.color FROM hire_applicant_tags x JOIN hire_tags t ON t.id=x.tag_id WHERE x.applicant_id=$1', [id])).rows;
    const extras = (await q('SELECT id,kind,value FROM hire_applicant_extra WHERE applicant_id=$1 ORDER BY id', [id])).rows.filter((x) => rec || cal.hmContacts || !CONTACT_KINDS.includes(x.kind));
    const pr = (await currentResumeProfile(id)).rows[0];
    // заказчику не отдаём личные признаки и исходный текст (в нём телефон и почта)
    const profile = pr ? { data: rec ? pr.data : { ...pr.data, personal: { gender: '', age: '', birthday: '', location: '' } }, raw_text: rec ? pr.raw_text : '', source: pr.source, updated_at: pr.updated_at, current_resume: pr.current_resume, review_ready: rec && canReviewProfile(pr) } : null;
    const reviews = rec ? (await q(
      `SELECT r.id,r.pipeline_id,r.result,r.model,r.created_at,u.name AS by_name FROM hire_ai_reviews r LEFT JOIN users u ON u.id=r.created_by WHERE r.applicant_id=$1 ORDER BY r.id DESC LIMIT 20`, [id])).rows : [];
    return { applicant: pubApplicant(stripContacts(a, cal.hmContacts, u)), pipelines: pipes, timeline, resumes, tags, extras, profile, reviews,
      interviews: itv.filter((i) => i.status === 'planned').map((i) => ({ pipeline_id: i.pipeline_id, starts_at: i.starts_at, duration_min: i.duration_min, place: i.place, link: i.link })) };
  });
  app.patch('/api/hire/applicants/:id', R_ONLY, async (req, reply) => {
    const cur = (await q('SELECT * FROM hire_applicants WHERE id=$1', [Number((req.params as any).id)])).rows[0];
    if (!cur) return err(reply, 404, 'not_found');
    const a = appFields((req.body ?? {}) as any, cur);
    if (!a.first_name) return err(reply, 400, 'invalid');
    const r = await q(`UPDATE hire_applicants SET first_name=$1,last_name=$2,middle_name=$3,phone=$4,email=$5,birthday=$6,position=$7,company=$8,salary_expect=$9,source_id=$10,name_key=$11,phone_norm=$12,email_norm=$13,updated_at=now() WHERE id=$14 RETURNING *`,
      [a.first_name, a.last_name, a.middle_name, a.phone, a.email, a.birthday, a.position, a.company, a.salary_expect, a.source_id, a.name_key, a.phone_norm, a.email_norm, cur.id]);
    return { applicant: pubApplicant(r.rows[0]) };
  });
  // стереть персональные данные, оставив обезличенные записи для статистики
  app.post('/api/hire/applicants/:id/anonymize', ADMIN, async (req, reply) => {
    const id = Number((req.params as any).id);
    if (!(await q('SELECT 1 FROM hire_applicants WHERE id=$1', [id])).rows.length) return err(reply, 404, 'not_found');
    const keys = (await q('SELECT storage_key FROM hire_resumes WHERE applicant_id=$1 AND storage_key IS NOT NULL', [id])).rows.map((r) => r.storage_key as string);
    await tx(async (c) => {
      await c.query('SELECT id FROM hire_pipeline WHERE applicant_id=$1 ORDER BY id FOR UPDATE', [id]);
      await c.query('SELECT id FROM hire_applicants WHERE id=$1 FOR UPDATE', [id]);
      await c.query('DELETE FROM hire_approvals WHERE pipeline_id IN (SELECT id FROM hire_pipeline WHERE applicant_id=$1)',[id]);
      await c.query('DELETE FROM hire_flow_log WHERE pipeline_id IN (SELECT id FROM hire_pipeline WHERE applicant_id=$1)',[id]);
      await c.query("UPDATE hire_interviews SET outcome='',status=CASE WHEN status='planned' THEN 'cancelled' ELSE status END WHERE pipeline_id IN (SELECT id FROM hire_pipeline WHERE applicant_id=$1)",[id]);
      await c.query("UPDATE hire_pipeline SET phone_summary='',flow_step=CASE WHEN flow_step='hired' THEN flow_step ELSE 'rejected' END WHERE applicant_id=$1",[id]);
      await c.query('DELETE FROM hire_resumes WHERE applicant_id=$1', [id]);
      await c.query('DELETE FROM hire_logs WHERE applicant_id=$1', [id]);
      await c.query('DELETE FROM hire_applicant_tags WHERE applicant_id=$1', [id]);
      await c.query('DELETE FROM hire_applicant_extra WHERE applicant_id=$1', [id]);
      await c.query('DELETE FROM hire_applicant_profile WHERE applicant_id=$1', [id]);
      await c.query('DELETE FROM hire_ai_reviews WHERE applicant_id=$1', [id]);
      await c.query(`UPDATE hire_applicants SET first_name='Удалён',last_name='',middle_name='',phone='',email='',birthday=NULL,position='',company='',salary_expect=NULL,
        name_key='',phone_norm='',email_norm='',user_id=NULL,consent='none',consent_at=NULL,anonymized=true,updated_at=now() WHERE id=$1`, [id]);
    });
    for (const k of keys) await deleteFile(k);          // и файлы резюме в хранилище
    await audit(req, 'hire_anonymize', String(id));
    return { ok: true };
  });
  // immediate full delete: admin only. In everyday work the unit's head moves a candidate to the trash («База кандидатов»)
  app.delete('/api/hire/applicants/:id', ADMIN, async (req, reply) => {
    const id = Number((req.params as any).id);
    if (!Number.isSafeInteger(id) || id < 1) return err(reply, 400, 'invalid');
    const result = await tx(async (c) => {
      const applicant = (await c.query('SELECT id,user_id FROM hire_applicants WHERE id=$1 FOR UPDATE', [id])).rows[0];
      if (!applicant) return { error: 'not_found' as const };
      if (applicant.user_id || (await c.query(`SELECT 1 FROM hire_pipeline p LEFT JOIN hire_statuses s ON s.id=p.status_id
        WHERE p.applicant_id=$1 AND (p.user_id IS NOT NULL OR p.flow_step='hired' OR s.type='hired') LIMIT 1`, [id])).rows.length)
        return { error: 'already_hired' as const };
      await c.query('SELECT id FROM hire_pipeline WHERE applicant_id=$1 ORDER BY id FOR UPDATE', [id]);
      const keys = (await c.query('SELECT storage_key FROM hire_resumes WHERE applicant_id=$1 AND storage_key IS NOT NULL', [id])).rows.map((r) => r.storage_key as string);
      await c.query('DELETE FROM hire_applicants WHERE id=$1', [id]);
      return { keys };
    });
    if ('error' in result && result.error) return err(reply, result.error === 'not_found' ? 404 : 409, result.error);
    for (const key of result.keys) await deleteFile(key); // удалить файлы из S3/диска вместе с резюме в БД
    await audit(req, 'hire_delete_applicant', String(id));
    return { ok: true };
  });
  app.put('/api/hire/applicants/:id/tags', R_ONLY, async (req, reply) => {
    const id = Number((req.params as any).id);
    const ids = [...new Set((((req.body as any)?.tag_ids ?? []) as unknown[]).map(Number).filter(Boolean))];
    if (!(await q('SELECT 1 FROM hire_applicants WHERE id=$1', [id])).rows.length) return err(reply, 404, 'not_found');
    await tx(async (c) => {
      await c.query('DELETE FROM hire_applicant_tags WHERE applicant_id=$1', [id]);
      for (const t of ids) await c.query('INSERT INTO hire_applicant_tags(applicant_id,tag_id) VALUES($1,$2)', [id, t]);
    });
    return { ok: true };
  });
  app.post('/api/hire/applicants/:id/consent', R_ONLY, async (req, reply) => {
    const st = (req.body as any)?.state;
    if (!['none', 'pending', 'given'].includes(st)) return err(reply, 400, 'invalid');
    const r = await q('UPDATE hire_applicants SET consent=$1,consent_at=$2 WHERE id=$3 RETURNING id', [st, st === 'given' ? new Date() : null, Number((req.params as any).id)]);
    return r.rows.length ? { ok: true } : err(reply, 404, 'not_found');
  });
  // резюме: файл в базе до 5 МБ, тип по первым байтам (не по расширению)
  app.post('/api/hire/applicants/:id/resume', R_ONLY, async (req, reply) => {
    const id = Number((req.params as any).id);
    if (!(await q('SELECT 1 FROM hire_applicants WHERE id=$1', [id])).rows.length) return err(reply, 404, 'not_found');
    const file = await (req as any).file().catch(() => undefined);
    if (!file) return err(reply, 400, 'empty');
    const buf: Buffer = await file.toBuffer();
    if (!buf.length) return err(reply, 400, 'empty');
    if (buf.length > 5 * 1024 * 1024) return err(reply, 413, 'too_big');
    const mime = sniff(buf);
    if (!mime) return err(reply, 415, 'bad_type');
    const name = S(file.filename || 'resume', 120).replace(/[\\/\r\n"]/g, '_');
    // в режиме S3 файл уходит в хранилище, в базе остаётся ключ; иначе файл лежит в базе, как раньше
    const key = storageKind() === 's3' ? `resume/${crypto.randomUUID()}` : null;
    if (key) { try { await putFile(key, buf, mime); } catch (e) { req.log.error(e); return err(reply, 502, 'storage'); } }
    const r = await q('INSERT INTO hire_resumes(applicant_id,filename,mime,size,data,storage_key,created_by) VALUES($1,$2,$3,$4,$5,$6,$7) RETURNING id,filename,mime,size,created_at', [id, name, mime, buf.length, key ? null : buf, key, req.user!.id]).catch(async (e) => { if (key) await deleteFile(key); throw e; });
    const [{ text }, photo] = await Promise.all([extractText(buf), extractResumePhoto(buf).catch(() => null)]);
    await q('UPDATE hire_resumes SET photo=$2,photo_mime=$3,photo_ver=$4 WHERE id=$1', [r.rows[0].id, photo?.data ?? null, photo?.mime ?? null, PHOTO_VER]);
    const textReady = text.trim().length >= 30;
    if (textReady) await saveProfile(id, parseResume(text, name).profile, text, 'rules', req.user!.id);
    return { resume: { ...r.rows[0], has_photo: !!photo }, text_ready: textReady };
  });
  // импорт резюме: файл → текст → поля формы (ничего не сохраняется, рекрутер проверяет и создаёт кандидата сам)
  app.post('/api/hire/import', R_ONLY, async (req, reply) => {
    const file = await (req as any).file().catch(() => undefined);
    if (!file) return err(reply, 400, 'empty');
    const buf: Buffer = await file.toBuffer();
    if (!buf.length) return err(reply, 400, 'empty');
    if (file.file?.truncated || buf.length > 5 * 1024 * 1024) return err(reply, 413, 'too_big');
    if (!sniff(buf)) return err(reply, 415, 'bad_type');
    const [{ kind, text }, ph] = await Promise.all([extractText(buf), extractResumePhoto(buf).catch(() => null)]);
    const fields = parseResume(text, String(file.filename ?? ''));
    // найденное фото показываем в форме сразу; сохранится вместе с файлом резюме
    const photo = ph && ph.data.length <= 700 * 1024 ? `data:${ph.mime};base64,${ph.data.toString('base64')}` : null;
    const a = appFields(fields as any);
    const dupes = fields.first_name || fields.phone || fields.email ? await findDupes(a) : [];
    return { kind, chars: text.length, fields, duplicates: dupes, text, photo };
  });
  app.get('/api/hire/resumes/:rid/file', R_OR_H, async (req, reply) => {
    const f = (await q('SELECT * FROM hire_resumes WHERE id=$1', [Number((req.params as any).rid)])).rows[0];
    if (!f || !(await appVisible(req.user!, f.applicant_id))) return err(reply, 404, 'not_found');
    await audit(req, 'hire_resume_view', String(f.applicant_id));
    const body = f.storage_key ? await getFile(f.storage_key).catch(() => null) : f.data;
    if (!body) return err(reply, 404, 'not_found');
    const inline = (req.query as any)?.inline === '1' && (f.mime === 'application/pdf' || String(f.mime).startsWith('image/'));
    reply.header('content-type', f.mime).header('content-disposition', `${inline ? 'inline' : 'attachment'}; filename*=UTF-8''${encodeURIComponent(f.filename)}`)
      .header('content-security-policy', "default-src 'none'; img-src 'self' data:").header('cache-control', 'private, no-store');
    return reply.send(body);
  });
  // фото из резюме для аватара: вынимается один раз и хранится рядом с файлом; старые резюме — при первом показе
  app.get('/api/hire/resumes/:rid/photo', R_OR_H, async (req, reply) => {
    const rid = I((req.params as any).rid);
    const f = rid ? (await q('SELECT id,applicant_id,storage_key,photo,photo_mime,photo_ver FROM hire_resumes WHERE id=$1', [rid])).rows[0] : null;
    if (!f || !(await appVisible(req.user!, f.applicant_id))) return err(reply, 404, 'not_found');
    let photo: { data: Buffer; mime: string } | null = f.photo ? { data: f.photo, mime: f.photo_mime } : null;
    if (f.photo_ver < PHOTO_VER) {
      const body = f.storage_key ? await getFile(f.storage_key).catch(() => null) : (await q('SELECT data FROM hire_resumes WHERE id=$1', [rid])).rows[0]?.data;
      if (!body) return err(reply, 404, 'not_found');
      photo = await extractResumePhoto(body as Buffer).catch(() => null);
      await q('UPDATE hire_resumes SET photo=$2,photo_mime=$3,photo_ver=$4 WHERE id=$1', [rid, photo?.data ?? null, photo?.mime ?? null, PHOTO_VER]);
    }
    // ответ «фото нет» тоже кэшируется браузером, чтобы списки не спрашивали заново
    reply.header('cache-control', 'private, max-age=3600');
    if (!photo) return err(reply, 404, 'no_photo');
    reply.header('content-type', photo.mime).header('content-disposition', 'inline').header('content-security-policy', "default-src 'none'; img-src 'self'");
    return reply.send(photo.data);
  });
  // профиль резюме: правка исходного текста и повторный разбор; разбор ИИ для нестандартных резюме
  app.put('/api/hire/applicants/:id/profile', R_ONLY, async (req, reply) => {
    const id = Number((req.params as any).id), text = String((req.body as any)?.text ?? '').slice(0, 60000);
    if (!(await q('SELECT 1 FROM hire_applicants WHERE id=$1 AND NOT anonymized', [id])).rows.length) return err(reply, 404, 'not_found');
    if (text.trim().length < 10) return err(reply, 400, 'invalid');
    await saveProfile(id, parseResume(text).profile, text, 'manual', req.user!.id);
    await audit(req, 'hire_profile_edit', String(id));
    return { ok: true };
  });
  app.post('/api/hire/applicants/:id/profile/ai', R_ONLY, async (req, reply) => {
    const id = Number((req.params as any).id);
    const a = (await q('SELECT first_name,last_name,middle_name FROM hire_applicants WHERE id=$1 AND NOT anonymized', [id])).rows[0];
    const pr = (await currentResumeProfile(id)).rows[0];
    if (!a) return err(reply, 404, 'not_found');
    if (!pr?.current_resume || !pr.raw_text?.trim()) return err(reply, 400, 'no_resume');
    try {
      const result = await aiExtractProfile(pr.raw_text, req.user!, [a.first_name, a.last_name, a.middle_name]);
      if (!result || !hasProfile(result.profile)) return err(reply, 502, 'ai_bad_answer');
      await saveProfile(id, result.profile, pr.raw_text, 'ai', req.user!.id);
      return { ok: true, failures: result.failures };
    } catch (error) {
      const failure = reviewFailure(error);
      return reply.code(failure.status).send(failure.error);
    }
  });
  app.get('/api/hire/ai/status', R_ONLY, async (req) => { const s = await aiStatus('recruiter', req.user!.id, hireAvailability()); return { available: s.available, reason: s.reason }; });
  // «✨ Заполнить с ИИ»: a draft of duties / requirements / conditions for the new vacancy form; HR edits it before saving
  app.post('/api/hire/vacancies/draft', R_OR_H, async (req, reply) => {
    const b = (req.body ?? {}) as any, title = S(b.title, 120);
    if (title.length < 2) return err(reply, 400, 'title_required');
    const st = await aiStatus('recruiter', req.user!.id, hireAvailability());
    if (!st.available) return reply.code(503).send({ error: 'ai_unavailable', ...(st.reason ? { reason: st.reason } : {}) });
    const nodes = await orgNodes(), node = I(b.node_id) ? pathName(nodes, I(b.node_id)) : '';
    try {
      const description = await aiDraftVacancy({ title, unit: node, position: S(b.position, 120), salary: S(b.salary_range, 200), quota: Math.max(0, I(b.quota) || 0), lang: req.user!.lang === 'uz' ? 'uz' : 'ru' }, req.user!);
      if (!description) return err(reply, 502, 'ai_bad_answer');
      return { description };
    } catch (e) { const f = reviewFailure(e); return reply.code(f.status).send(f.error); }
  });
  app.post('/api/hire/pipeline/:id/ai-review', R_ONLY, async (req, reply) => {
    const pid = I((req.params as any).id);
    if (!pid || pid < 1 || pid > 2147483647) return err(reply, 404, 'not_found');
    const user = req.user!;
    if ((req.query as any).background === '1') {
      const input = await reviewInput(pid, user.id);
      if ('error' in input) return reply.code(input.status).send(input.error);
      const job = await tx(async (c) => {
        await c.query('SELECT pg_advisory_xact_lock(190414, $1)', [pid]);
        const existing = (await c.query(`SELECT id FROM jobs WHERE kind='hire_review' AND payload @> $1::jsonb
          AND (status='queued' OR (status='running' AND started_at > now() - interval '8 minutes')) ORDER BY id DESC LIMIT 1`,
        [JSON.stringify({ pipelineId: pid, userId: user.id })])).rows[0];
        if (existing) return existing.id;
        return (await c.query("INSERT INTO jobs(kind,payload) VALUES('hire_review',$1) RETURNING id",
          [JSON.stringify({ pipelineId: pid, userId: user.id })])).rows[0].id;
      });
      return reply.code(202).send({ job_id: String(job) });
    }
    const result = await runHireReview(pid, user);
    return 'error' in result ? reply.code(result.status).send(result.error) : result;
  });
  app.get('/api/hire/ai-review-jobs/:id', R_ONLY, async (req, reply) => {
    const id = String((req.params as any).id);
    if (!/^\d{1,18}$/.test(id)) return err(reply, 404, 'not_found');
    const job = (await q(`SELECT status,payload->'outcome' AS outcome,
      (status='running' AND started_at < now() - interval '8 minutes') AS expired
      FROM jobs WHERE id=$1 AND kind='hire_review' AND payload->>'userId'=$2`, [id, String(req.user!.id)])).rows[0];
    if (!job) return err(reply, 404, 'not_found');
    if (job.status === 'failed' || job.expired) return err(reply, 502, 'ai_error');
    if (job.status === 'done' && job.outcome?.error) return reply.code(job.outcome.status).send(job.outcome.error);
    return { status: job.status, ...(job.status === 'done' && job.outcome?.failures?.length ? { failures: job.outcome.failures } : {}) };
  });
  app.post('/api/hire/ai-reviews/:id/note', R_ONLY, async (req, reply) => {
    // короткая заметка ИИ в историю кандидата — только по нажатию рекрутёра
    const r = (await q('SELECT applicant_id,pipeline_id,result FROM hire_ai_reviews WHERE id=$1', [Number((req.params as any).id)])).rows[0];
    if (!r) return err(reply, 404, 'not_found');
    const note = S(r.result?.note || r.result?.summary, 900);
    if (!note) return err(reply, 400, 'empty');
    await q("INSERT INTO hire_logs(applicant_id,pipeline_id,kind,body,author_id) VALUES($1,$2,'note',$3,$4)", [r.applicant_id, r.pipeline_id, `ИИ-заметка: ${note}`, req.user!.id]);
    return { ok: true };
  });

  app.post('/api/hire/applicants/:id/extras', R_ONLY, async (req, reply) => {
    const id = Number((req.params as any).id);
    if (!(await q('SELECT 1 FROM hire_applicants WHERE id=$1 AND NOT anonymized', [id])).rows.length) return err(reply, 404, 'not_found');
    const [x] = cleanExtras([req.body]);
    if (!x) return err(reply, 400, 'invalid');
    if ((await q('SELECT count(*)::int n FROM hire_applicant_extra WHERE applicant_id=$1', [id])).rows[0].n >= 60) return err(reply, 400, 'too_many');
    const r = await q('INSERT INTO hire_applicant_extra(applicant_id,kind,value,created_by) VALUES($1,$2,$3,$4) RETURNING id,kind,value', [id, x.kind, x.value, req.user!.id]);
    return { extra: r.rows[0] };
  });
  app.delete('/api/hire/extras/:id', R_ONLY, async (req, reply) => {
    const r = await q('DELETE FROM hire_applicant_extra WHERE id=$1 RETURNING id', [Number((req.params as any).id)]);
    return r.rows.length ? { ok: true } : err(reply, 404, 'not_found');
  });
  app.post('/api/hire/applicants/:id/notes', R_OR_H, async (req, reply) => {
    const id = Number((req.params as any).id);
    if (!(await appVisible(req.user!, id))) return err(reply, 404, 'not_found');
    const body = S((req.body as any)?.body, 3000);
    if (!body) return err(reply, 400, 'empty');
    const kind = (req.body as any)?.kind === 'email' && isRec(req.user!) ? 'email' : 'note';
    const r = await q('INSERT INTO hire_logs(applicant_id,kind,body,author_id) VALUES($1,$2,$3,$4) RETURNING *', [id, kind, body, req.user!.id]);
    return { log: r.rows[0] };
  });

  // ===================== воронка =====================
  app.post('/api/hire/vacancies/:id/applicants', R_ONLY, async (req, reply) => {
    const v = await vacRow(Number((req.params as any).id));
    if (!v) return err(reply, 404, 'not_found');
    if (v.state === 'closed') return err(reply, 409, 'closed');
    const b = (req.body ?? {}) as any, aid = I(b.applicant_id);
    const a = aid && (await q('SELECT id,do_not_contact,deleted_at FROM hire_applicants WHERE id=$1 AND NOT anonymized', [aid])).rows[0];
    if (!a) return err(reply, 404, 'applicant_not_found');
    if (a.deleted_at) return err(reply, 409, 'in_trash');
    if (a.do_not_contact) return err(reply,409,'do_not_contact');
    if ((await q('SELECT 1 FROM hire_pipeline WHERE applicant_id=$1 AND vacancy_id=$2', [aid, v.id])).rows.length) return err(reply, 409, 'already');
    let st = I(b.status_id) ? (await q(`SELECT * FROM hire_statuses WHERE id=$1 AND active AND type NOT IN ('rejected','hired')`, [I(b.status_id)])).rows[0]
      : (await q(`SELECT * FROM hire_statuses WHERE active AND type='new' ORDER BY ord,id LIMIT 1`)).rows[0];
    if (!st) st = (await q(`SELECT * FROM hire_statuses WHERE active AND type NOT IN ('rejected','hired') ORDER BY ord,id LIMIT 1`)).rows[0];
    if (!st) return err(reply, 409, 'no_stage');
    const pid = await tx(async (c) => {
      const r = await c.query('INSERT INTO hire_pipeline(applicant_id,vacancy_id,status_id,created_by) VALUES($1,$2,$3,$4) RETURNING id', [aid, v.id, st.id, req.user!.id]);
      await c.query('INSERT INTO hire_stage_history(pipeline_id,status_id,by_id) VALUES($1,$2,$3)', [r.rows[0].id, st.id, req.user!.id]);
      await refreshDue(c, [r.rows[0].id]);          // guided: waiting on HR, first deadline
      // a head proposed this candidate for this vacancy (or for any of theirs): done
      await c.query(`UPDATE hire_applicant_asks SET done_at=now(),done_by=$3,outcome='done' WHERE applicant_id=$1 AND kind='propose' AND done_at IS NULL AND (vacancy_id=$2 OR vacancy_id IS NULL)`, [aid, v.id, req.user!.id]);
      // back from the archive when HR takes them into a vacancy
      await c.query('UPDATE hire_applicants SET archived_at=NULL,archived_by=NULL WHERE id=$1 AND archived_at IS NOT NULL', [aid]);
      return r.rows[0].id as number;
    });
    return { pipeline: (await q('SELECT * FROM hire_pipeline WHERE id=$1', [pid])).rows[0] };
  });
  app.post('/api/hire/pipeline/:id/move', R_ONLY, async (req, reply) => {
    const b = (req.body ?? {}) as any, p = (await q('SELECT * FROM hire_pipeline WHERE id=$1', [Number((req.params as any).id)])).rows[0];
    if (!p) return err(reply, 404, 'not_found');
    const v = await vacRow(p.vacancy_id);
    if (v.state === 'closed') return err(reply, 409, 'closed');
    if (v.guided) return err(reply,409,'guided_workflow');
    const to = (await q('SELECT * FROM hire_statuses WHERE id=$1 AND active', [I(b.to_status_id)])).rows[0];
    if (!to) return err(reply, 400, 'bad_status');
    let reason: number | null = null;
    if (to.type === 'rejected') {
      reason = I(b.reason_id);
      if (!reason || !(await q('SELECT 1 FROM hire_reject_reasons WHERE id=$1', [reason])).rows.length) return err(reply, 400, 'reason_required');
    }
    const comment = S(b.comment, 1000);
    const out = await tx(async (c) => {
      // оптимистичная проверка: переносим только из этапа, который видел рекрутер
      const u = await c.query(`UPDATE hire_pipeline SET status_id=$1,reason_id=$2,comment=$3,status_changed_at=now(),hired_at=$4 WHERE id=$5 AND status_id=$6 RETURNING *`,
        [to.id, reason, comment, to.type === 'hired' ? new Date() : null, p.id, I(b.from_status_id)]);
      if (!u.rows.length) return null;
      await c.query('UPDATE hire_stage_history SET left_at=now() WHERE pipeline_id=$1 AND left_at IS NULL', [p.id]);
      await c.query('INSERT INTO hire_stage_history(pipeline_id,status_id,by_id) VALUES($1,$2,$3)', [p.id, to.id, req.user!.id]);
      if (comment) await c.query(`INSERT INTO hire_logs(applicant_id,pipeline_id,kind,body,author_id) VALUES($1,$2,'note',$3,$4)`, [p.applicant_id, p.id, comment, req.user!.id]);
      return u.rows[0];
    });
    if (!out) return err(reply, 409, 'stale');
    const hired = (await q(`SELECT count(*)::int AS n FROM hire_pipeline p JOIN hire_statuses s ON s.id=p.status_id WHERE p.vacancy_id=$1 AND s.type='hired'`, [v.id])).rows[0].n;
    return { pipeline: out, quota_reached: hired >= v.quota };
  });
  app.get('/api/hire/pipeline/:id/feedback', R_OR_H, async (req, reply) => {
    const p = await pipeRow(req.user!, Number((req.params as any).id));
    if (!p) return err(reply, 404, 'not_found');
    return { feedback: (await q('SELECT f.*,u.name AS author FROM hire_feedback f JOIN users u ON u.id=f.author_id WHERE f.pipeline_id=$1 ORDER BY f.created_at', [p.id])).rows };
  });
  app.post('/api/hire/pipeline/:id/feedback', R_OR_H, async (req, reply) => {
    const p = await pipeRow(req.user!, Number((req.params as any).id));
    if (!p) return err(reply, 404, 'not_found');
    const b = (req.body ?? {}) as any, rating = I(b.rating);
    if (!rating || rating < 1 || rating > 5 || !['yes', 'maybe', 'no'].includes(b.recommendation)) return err(reply, 400, 'invalid');
    await q(`INSERT INTO hire_feedback(pipeline_id,author_id,rating,recommendation,comment) VALUES($1,$2,$3,$4,$5)
             ON CONFLICT (pipeline_id,author_id) DO UPDATE SET rating=$3,recommendation=$4,comment=$5`, [p.id, req.user!.id, rating, b.recommendation, S(b.comment, 2000)]);
    return { ok: true };
  });

  // встречи
  app.post('/api/hire/pipeline/:id/interviews', R_ONLY, async (req, reply) => {
    const b = (req.body ?? {}) as any, start = wallToUtc(b.starts_local);
    if (!start) return err(reply,400,'invalid');
    const dur = Math.max(5,Math.min(600,I(b.duration_min)||60));
    const kind = ['phone','office','online','final'].includes(b.kind) ? b.kind : 'office';
    if (b.link && !/^https?:\/\//i.test(String(b.link))) return err(reply,400,'invalid');
    if (!Array.isArray(b.people ?? [])) return err(reply,400,'invalid');
    const people = [...new Set<number>([req.user!.id,...(b.people??[]).map(Number).filter(Number.isSafeInteger)])];
    const result = await tx(async c => {
      const p=(await c.query(`SELECT p.*,v.guided,v.state,a.do_not_contact FROM hire_pipeline p JOIN hire_vacancies v ON v.id=p.vacancy_id
        JOIN hire_applicants a ON a.id=p.applicant_id WHERE p.id=$1 FOR UPDATE OF p`,[Number((req.params as any).id)])).rows[0];
      if (!p) return {error:'not_found'};
      if (p.do_not_contact) return {error:'do_not_contact'};
      if (p.state!=='open' || p.user_id) return {error:'closed'};
      if(p.guided && start.getTime()<=Date.now()) return {error:'invalid'};
      if (p.guided && (!hasRole(req.user!,'hr') || p.flow_step!==(kind==='phone'?'phone':'interview'))) return {error:'guided_workflow'};
      const valid=(await c.query(`SELECT DISTINCT u.id FROM users u JOIN user_roles r ON r.user_id=u.id
        WHERE u.id=ANY($1::int[]) AND u.active AND r.role IN ('hr','head','admin','manager','recruiter')`,[people])).rows;
      if(valid.length!==people.length) return {error:'invalid'};
      if(p.guided && (await c.query(`SELECT count(*)::int AS n FROM hire_vacancy_members m JOIN user_roles r ON r.user_id=m.user_id AND r.role='head'
        WHERE m.vacancy_id=$1 AND m.role='hm' AND m.user_id=ANY($2::int[])`,[p.vacancy_id,people.filter(x=>x!==req.user!.id)])).rows[0].n!==people.filter(x=>x!==req.user!.id).length) return {error:'invalid'};
      if(p.guided && (await c.query(`SELECT 1 FROM hire_interviews WHERE pipeline_id=$1 AND status='planned'`,[p.id])).rows.length) return {error:'interview_pending'};
      const id=(await c.query(`INSERT INTO hire_interviews(pipeline_id,starts_at,duration_min,place,link,note,created_by,kind)
        VALUES($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id`,[p.id,start,dur,S(b.place,200),S(b.link,300),S(b.note,1000),req.user!.id,kind])).rows[0].id;
      for(const uid of people) await c.query('INSERT INTO hire_interview_people(interview_id,user_id) VALUES($1,$2)',[id,uid]);
      return {id};
    });
    if ('error' in result) return err(reply,result.error==='not_found'?404:409,result.error!);
    const near=(await q(`SELECT i.id AS interview_id,ip.user_id FROM hire_interviews i JOIN hire_interview_people ip ON ip.interview_id=i.id
      WHERE i.id<>$1 AND i.status='planned' AND ip.user_id=ANY($2::int[]) AND i.starts_at<$3::timestamptz + ($4 || ' minutes')::interval
      AND i.starts_at+(i.duration_min || ' minutes')::interval>$3`,[result.id,people,start,dur])).rows;
    await notify(people.filter(x=>x!==req.user!.id),'hire','Suhbat belgilandi / Назначена встреча',String(b.starts_local).replace('T',' '),'#/team/hire?tab=interviews');
    return {interview:(await q('SELECT * FROM hire_interviews WHERE id=$1',[result.id])).rows[0],conflicts:near};
  });
  app.patch('/api/hire/interviews/:id', R_ONLY, async (req, reply) => {
    const b=(req.body??{}) as any;
    const result=await tx(async c=>{
      // Lock pipeline first, matching other workflow operations.
      const ref=(await c.query('SELECT pipeline_id FROM hire_interviews WHERE id=$1',[Number((req.params as any).id)])).rows[0];
      if(!ref) return {error:'not_found'};
      const p=(await c.query(`SELECT p.*,v.guided,a.do_not_contact FROM hire_pipeline p JOIN hire_vacancies v ON v.id=p.vacancy_id
        JOIN hire_applicants a ON a.id=p.applicant_id WHERE p.id=$1 FOR UPDATE OF p`,[ref.pipeline_id])).rows[0];
      const cur=(await c.query('SELECT * FROM hire_interviews WHERE id=$1 FOR UPDATE',[Number((req.params as any).id)])).rows[0];
      if(p.do_not_contact&&b.status==='planned') return {error:'do_not_contact'};
      if(p.guided && (!hasRole(req.user!,'hr') || !['phone','interview'].includes(p.flow_step))) return {error:'guided_workflow'};
      const start=b.starts_local ? wallToUtc(b.starts_local) : new Date(cur.starts_at);
      if(!start || (b.starts_local && start.getTime()<=Date.now())) return {error:'invalid'};
      const st=['planned','done','cancelled'].includes(b.status)?b.status:cur.status;
      const outcome=typeof b.outcome==='string'?b.outcome.trim().slice(0,2000):cur.outcome;
      if(p.guided && st==='done' && !outcome) return {error:'reason_required'};
      if(b.link && !/^https?:\/\//i.test(String(b.link))) return {error:'invalid'};
      const reset=start.getTime()!==new Date(cur.starts_at).getTime() || (st==='planned' && cur.status!=='planned');
      if(p.guided && st==='planned' && (await c.query(`SELECT 1 FROM hire_interviews WHERE pipeline_id=$1 AND id<>$2 AND status='planned'`,[p.id,cur.id])).rows.length) return {error:'interview_pending'};
      const row=(await c.query(`UPDATE hire_interviews SET starts_at=$1,duration_min=$2,place=$3,link=$4,note=$5,status=$6,outcome=$8,
        reminder_version=reminder_version+CASE WHEN $9 THEN 1 ELSE 0 END,scheduled_at=CASE WHEN $9 THEN now() ELSE scheduled_at END WHERE id=$7 RETURNING *`,
        [start,Math.max(5,Math.min(600,I(b.duration_min)||cur.duration_min)),b.place===undefined?cur.place:S(b.place,200),b.link===undefined?cur.link:S(b.link,300),b.note===undefined?cur.note:S(b.note,1000),st,cur.id,outcome,reset])).rows[0];
      if(p.guided && st==='done') {
        if(cur.kind==='phone') await transition(c,p.id,'phone_done',req.user!.id,{note:outcome,today:tzDate()});
        await c.query(`INSERT INTO hire_flow_log(pipeline_id,step,note,by_id) VALUES($1,'interview_done',$2,$3)`,[p.id,outcome,req.user!.id]);
      }
      return {interview:row};
    });
    return 'error' in result ? err(reply,result.error==='not_found'?404:409,result.error!) : result;
  });
  app.get('/api/hire/interviews', R_OR_H, async (req) => {
    const u = req.user!, qs = req.query as any, mine = String(qs.mine) === '1' || !isRec(u);
    // календарь: ?from=YYYY-MM-DD&to=YYYY-MM-DD (по часам компании), любые статусы; без дат — ближайшие запланированные
    const from = dateOnly(qs.from), to = dateOnly(qs.to);
    const range = from && to ? [wallToUtc(`${from}T00:00`), wallToUtc(`${to}T23:59`)] : null;
    const rows = (await q(
      `SELECT i.*,a.first_name,a.last_name,a.position,a.user_id AS cand_user,v.title AS vacancy_title,p.vacancy_id FROM hire_interviews i JOIN hire_pipeline p ON p.id=i.pipeline_id
         JOIN hire_applicants a ON a.id=p.applicant_id JOIN hire_vacancies v ON v.id=p.vacancy_id
        WHERE ${range ? 'i.starts_at BETWEEN $1 AND $2' : `i.status='planned' AND i.starts_at > now() - interval '1 day'`} ORDER BY i.starts_at LIMIT 500`, range ? range : [])).rows;
    const ppl = rows.length ? (await q(
      `SELECT ip.interview_id,ip.user_id,u.name,COALESCE((SELECT array_agg(role) FROM user_roles r WHERE r.user_id=u.id),'{}') AS roles
         FROM hire_interview_people ip JOIN users u ON u.id=ip.user_id WHERE ip.interview_id IN (${inList(rows.map((r) => r.id))})`)).rows : [];
    // кто на встрече: HR, рекрутер или руководитель (заказчик)
    const kindOf = (roles: string[]) => (roles.includes('recruiter') ? 'recruiter' : roles.includes('hr') ? 'hr' : roles.includes('manager') || roles.includes('head') ? 'manager' : 'other');
    let out: any[] = rows.map((r) => ({ ...r, people: ppl.filter((x) => x.interview_id === r.id).map((x) => ({ interview_id: x.interview_id, user_id: x.user_id, name: x.name, kind: kindOf(x.roles) })) }));
    if (mine) out = out.filter((r) => r.created_by === u.id || r.people.some((x: any) => x.user_id === u.id));
    if (!isRec(u)) { const ids = await hmVacIds(u); out = out.filter((r) => ids.includes(r.vacancy_id)); }
    const vis = [];
    for (const r of out) if (!(await hiddenFrom(u, r.cand_user))) { const { cand_user, ...rest } = r; vis.push(rest); }
    return { interviews: vis };
  });

  // оффер
  app.put('/api/hire/pipeline/:id/offer', R_ONLY, async (req, reply) => {
    const p = await pipeRow(req.user!, Number((req.params as any).id));
    if (!p) return err(reply, 404, 'not_found');
    const b = (req.body ?? {}) as any;
    const fields = (await q(`SELECT * FROM hire_form_fields WHERE form='offer' AND active`)).rows;
    const data: Record<string, unknown> = {};
    for (const f of fields) { const v = (b.data ?? {})[f.key]; if (v !== undefined) data[f.key] = f.type === 'number' ? Number(v) : S(v, 2000); }
    const st = ['draft', 'sent', 'accepted', 'declined'].includes(b.status) ? b.status : 'draft';
    await q(`INSERT INTO hire_offers(pipeline_id,data,status,updated_by) VALUES($1,$2,$3,$4) ON CONFLICT (pipeline_id) DO UPDATE SET data=$2,status=$3,updated_by=$4,updated_at=now()`, [p.id, JSON.stringify(data), st, req.user!.id]);
    return { offer: { pipeline_id: p.id, data, status: st } };
  });
  app.get('/api/hire/pipeline/:id/offer', R_ONLY, async (req, reply) => {
    const p = (await q(`SELECT p.id,a.first_name,a.last_name,v.title FROM hire_pipeline p JOIN hire_applicants a ON a.id=p.applicant_id JOIN hire_vacancies v ON v.id=p.vacancy_id WHERE p.id=$1`, [Number((req.params as any).id)])).rows[0];
    if (!p || !(await pipeRow(req.user!, p.id))) return err(reply, 404, 'not_found');
    const o = (await q('SELECT * FROM hire_offers WHERE pipeline_id=$1', [p.id])).rows[0];
    return { offer: o ?? { pipeline_id: p.id, data: {}, status: 'draft' }, who: p, fields: (await q(`SELECT * FROM hire_form_fields WHERE form='offer' AND active ORDER BY ord`)).rows };
  });

  // 1-Click Onboard: принятие оффера и создание учетной записи сотрудника в оргструктуре
  // ===================== отчёты =====================
  app.get('/api/hire/reports/:name', R_OR_H, async (req, reply) => {
    const u = req.user!, qs = (req.query ?? {}) as any, cal = await calendar();
    const from = new Date(dateOnly(qs.from) || '2000-01-01'), to = new Date((dateOnly(qs.to) || '2999-12-31') + 'T23:59:59Z');
    let vids: number[] | null = isRec(u) ? null : await hmVacIds(u);
    if (I(qs.vacancy)) { const one = I(qs.vacancy)!; if (vids && !vids.includes(one)) return err(reply, 404, 'not_found'); vids = [one]; }
    let vacs = (await q('SELECT * FROM hire_vacancies')).rows;
    if (vids) vacs = vacs.filter((v) => vids!.includes(v.id));
    if (I(qs.dept)) vacs = vacs.filter((v) => v.dept_id === I(qs.dept));
    const vset = new Set(vacs.map((v) => v.id));
    const statuses = (await q('SELECT * FROM hire_statuses WHERE active ORDER BY ord,id')).rows;
    const inRange = (d: unknown) => new Date(d as any) >= from && new Date(d as any) <= to;
    switch ((req.params as any).name) {
      case 'funnel': {
        const rows = (await q(`SELECT h.pipeline_id,h.status_id,h.entered_at,p.vacancy_id,p.reason_id,COALESCE(sr.name,'—') AS source,COALESCE(rr.name,'—') AS reason
            FROM hire_stage_history h JOIN hire_pipeline p ON p.id=h.pipeline_id JOIN hire_applicants a ON a.id=p.applicant_id
            LEFT JOIN hire_sources sr ON sr.id=a.source_id LEFT JOIN hire_reject_reasons rr ON rr.id=p.reason_id ORDER BY h.pipeline_id,h.entered_at,h.id`)).rows.filter((r) => vset.has(r.vacancy_id) && inRange(r.entered_at));
        const rejId = new Set(statuses.filter((s) => s.type === 'rejected').map((s) => s.id));
        const stages = statuses.map((s) => {
          const mine = rows.filter((r) => r.status_id === s.id), seen = new Map<number, string>();
          for (const r of mine) if (!seen.has(r.pipeline_id)) seen.set(r.pipeline_id, r.source);
          const by_source: Record<string, number> = {};
          for (const src of seen.values()) by_source[src] = (by_source[src] ?? 0) + 1;
          return { id: s.id, name: s.name, name_uz: s.name_uz, type: s.type, color: s.color, count: seen.size, by_source };
        });
        // отказы: после какого этапа и по какой причине
        const byPipe = new Map<number, any[]>();
        for (const r of rows) byPipe.set(r.pipeline_id, [...(byPipe.get(r.pipeline_id) ?? []), r]);
        const rejects: Record<number, Record<string, number>> = {}, reasons: Record<string, number> = {};
        for (const list of byPipe.values()) list.forEach((r, i) => {
          if (!rejId.has(r.status_id) || i === 0) return;
          const prev = list[i - 1].status_id;
          rejects[prev] ??= {}; rejects[prev][r.reason] = (rejects[prev][r.reason] ?? 0) + 1; reasons[r.reason] = (reasons[r.reason] ?? 0) + 1;
        });
        const sources: Record<string, number> = {};
        const first = new Map<number, string>();
        for (const r of rows) if (!first.has(r.pipeline_id)) first.set(r.pipeline_id, r.source);
        for (const src of first.values()) sources[src] = (sources[src] ?? 0) + 1;
        const list = (o: Record<string, number>) => Object.entries(o).map(([name, count]) => ({ name, count })).sort((x, y) => y.count - x.count);
        return { stages, sources: list(sources), reasons: list(reasons), rejects: Object.fromEntries(Object.entries(rejects).map(([k, v]) => [k, list(v)])), total: first.size };
      }
      case 'ttf': {
        const sts = (await q('SELECT * FROM hire_vacancy_states ORDER BY at,id')).rows;
        const out = [];
        for (const v of vacs.filter((x) => x.state === 'closed' && x.close_reason === 'filled' && inRange(x.closed_at))) {
          const log = sts.filter((s) => s.vacancy_id === v.id);
          let days = 0;
          for (let i = 0; i < log.length; i++) if (log[i].state === 'open') days += workDays(new Date(log[i].at), log[i + 1] ? new Date(log[i + 1].at) : new Date(v.closed_at), cal);
          out.push({ vacancy_id: v.id, title: v.title, days: Math.round(days * 10) / 10 });
        }
        return { vacancies: out, avg_days: out.length ? Math.round((out.reduce((s, x) => s + x.days, 0) / out.length) * 10) / 10 : null, calendar: { tz: cal.tz, workdays: [...cal.days], holidays: cal.holidays.size } };
      }
      case 'recruiters': {
        const mem = (await q(`SELECT m.vacancy_id,u.id,u.name FROM hire_vacancy_members m JOIN users u ON u.id=m.user_id WHERE m.role='recruiter'`)).rows.filter((m) => vset.has(m.vacancy_id));
        const hires = (await q('SELECT vacancy_id,hired_at FROM hire_pipeline WHERE hired_at IS NOT NULL')).rows.filter((h) => vset.has(h.vacancy_id) && inRange(h.hired_at));
        const added = (await q('SELECT created_by,vacancy_id FROM hire_pipeline')).rows.filter((p) => vset.has(p.vacancy_id));
        const by: Record<number, { id: number; name: string; vacancies: number; hires: number; added: number }> = {};
        for (const m of mem) { by[m.id] ??= { id: m.id, name: m.name, vacancies: 0, hires: 0, added: 0 }; by[m.id].vacancies++; }
        // наём делится поровну между рекрутерами вакансии
        for (const h of hires) { const rs = mem.filter((m) => m.vacancy_id === h.vacancy_id); rs.forEach((m) => { by[m.id].hires += 1 / rs.length; }); }
        for (const p of added) if (by[p.created_by]) by[p.created_by].added++;
        return { recruiters: Object.values(by).map((r) => ({ ...r, hires: Math.round(r.hires * 100) / 100 })).sort((a, b) => b.hires - a.hires) };
      }
      case 'speed': {
        const rows = (await q('SELECT h.status_id,h.entered_at,h.left_at,p.vacancy_id FROM hire_stage_history h JOIN hire_pipeline p ON p.id=h.pipeline_id')).rows.filter((r) => vset.has(r.vacancy_id) && inRange(r.entered_at));
        return { stages: statuses.filter((s) => !['hired', 'rejected'].includes(s.type)).map((s) => {
          const d = rows.filter((r) => r.status_id === s.id).map((r) => (new Date(r.left_at ?? Date.now()).getTime() - new Date(r.entered_at).getTime()) / 864e5);
          return { id: s.id, name: s.name, name_uz: s.name_uz, color: s.color, n: d.length, avg_days: d.length ? Math.round((d.reduce((a, b) => a + b, 0) / d.length) * 10) / 10 : null };
        }) };
      }
      default: return err(reply, 404, 'not_found');
    }
  });
}
