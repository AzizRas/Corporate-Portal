// Конструктор курса (макет «Конструктор курса»): 1 Основное · 2 Для кого · 3 Программа · 4 Проверка · 5 Публикация.
// Курсы создают администратор и руководитель отдела (роль head). Руководитель видит и назначает только свою ветку структуры.
// Уроки и тесты (шаги 3–4) правятся прежними маршрутами /api/admin/training/lessons — здесь основное, аудитория и публикация.
import type { FastifyInstance } from 'fastify';
import { q } from '../db.js';
import { ALL_ROLES, audit, hasRole, requireAuth, type AuthUser } from '../auth.js';
import { assignCourse, audienceEmpty, audienceIds, cleanAudience } from '../training-assign.js';
import { getFile, putFile } from '../storage.js';
import crypto from 'node:crypto';
import { cleanEvents, copyEvents, courseEvents, ensureDefaultEvents, saveEvents } from '../training-stages.js';

/** Копия программы курса src в курс dst: уроки со всеми блоками и тестами, фото и файлы (новые копии в хранилище),
 *  ссылки на файлы и на уроки «что повторить» переводятся на копии. Шаблон не меняется. */
export async function copyCourseContent(src: number, dst: number, userId: number): Promise<{ lessons: number; files: number; events: number }> {
  const fileMap = new Map<number, number>();
  for (const f of (await q('SELECT * FROM training_files WHERE course_id=$1 ORDER BY id', [src])).rows) {
    const buf = await getFile(f.key).catch(() => null);
    if (!buf) continue;   // файл пропал из хранилища — блок покажет «файл недоступен»
    const key = `training/${dst}/${crypto.randomUUID()}${String(f.key).match(/\.[a-z0-9]+$/i)?.[0] ?? ''}`;
    await putFile(key, buf, f.mime);
    fileMap.set(f.id, (await q(`INSERT INTO training_files(course_id,name,mime,size,key,created_by) VALUES($1,$2,$3,$4,$5,$6) RETURNING id`, [dst, f.name, f.mime, f.size, key, userId])).rows[0].id);
  }
  const lessons = (await q('SELECT * FROM lessons WHERE course_id=$1 ORDER BY day,sort,id', [src])).rows;
  const lessonMap = new Map<number, number>();
  for (const l of lessons) {
    const id = (await q(
      `INSERT INTO lessons(course_id,day,sort,kind,area,title_ru,title_uz,body_ru,body_uz,video_url,link,quiz,open_q,pass_score,active,ask,blocks)
       VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,'[]',$12,$13,$14,$15,'[]') RETURNING id`,
      [dst, l.day, l.sort, l.kind, l.area, l.title_ru, l.title_uz, l.body_ru, l.body_uz, l.video_url, l.link, JSON.stringify(l.open_q), l.pass_score, l.active, l.ask])).rows[0].id;
    lessonMap.set(l.id, id);
  }
  const fid = (v: unknown) => fileMap.get(Number(v)) ?? null;
  for (const l of lessons) {
    const blocks = (l.blocks as any[]).map((b) => (b.t === 'img' || b.t === 'file' || b.t === 'vfile' ? { ...b, file: fid(b.file) } : b)).filter((b) => !('file' in b) || b.file);
    const quiz = (l.quiz as any[]).map((x) => {
      const y = { ...x };
      if (x.img) { const f = fid(x.img); if (f) y.img = f; else delete y.img; }
      if (Array.isArray(x.oi)) { const oi = x.oi.map((v: unknown) => fid(v) ?? 0); if (oi.some(Boolean)) y.oi = oi; else delete y.oi; }
      if (x.review) { const r2 = lessonMap.get(x.review); if (r2) y.review = r2; else delete y.review; }
      return y;
    });
    await q('UPDATE lessons SET blocks=$2, quiz=$3 WHERE id=$1', [lessonMap.get(l.id), JSON.stringify(blocks), JSON.stringify(quiz)]);
  }
  const events = await copyEvents(src, dst);
  return { lessons: lessons.length, files: fileMap.size, events };
}

export const COURSE_ICONS = ['training', 'lock', 'chat', 'phone', 'idea', 'target', 'heart', 'briefcase'];
export const COURSE_COLORS = ['cyan', 'violet', 'red', 'green', 'amber', 'blue'];

/** Автор курсов: администратор или руководитель отдела. */
export const canAuthor = (u: AuthUser) => hasRole(u, 'head') || !!u.dept_head;   // admin проходит hasRole; руководитель отдела — по структуре или роли
const isAdmin = (u: AuthUser) => u.roles.includes('admin');
/** Ветка руководителя: узлы, которыми он руководит (с вложенными); без них — свой узел. null — вся компания (админ). */
export const scopeOf = (u: AuthUser): number[] | null => (isAdmin(u) ? null : u.branch_nodes.length ? u.branch_nodes : u.node_id ? [u.node_id] : []);
/** Править настройки курса: админ — любой; руководитель — свой курс или курс своей ветки. */
const canEdit = (u: AuthUser, c: any) => isAdmin(u) || (canAuthor(u) && (c.created_by === u.id || (!!c.scope_nodes?.length && c.scope_nodes.every((n: number) => u.branch_nodes.includes(n)))));

const num = (v: unknown) => { const n = Number(v); return Number.isFinite(n) ? Math.trunc(n) : NaN; };
const isDay = (s: unknown): s is string => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(s));

/** Что мешает опубликовать курс: пусто — можно. */
export async function publishProblems(c: any): Promise<string[]> {
  const out: string[] = [];
  if (!String(c.title_ru ?? '').trim()) out.push('title');
  const ls = (await q(`SELECT kind,jsonb_array_length(quiz)::int AS n FROM lessons WHERE course_id=$1 AND active`, [c.id])).rows;
  if (!ls.length) out.push('lessons');
  if (ls.some((l) => (l.kind === 'quiz' || l.kind === 'exam') && !l.n)) out.push('empty_test');
  if (!c.is_default && audienceEmpty(c.audience ?? {})) out.push('audience');
  if (c.due_date && String(c.due_date instanceof Date ? c.due_date.toISOString() : c.due_date).slice(0, 10) < new Date().toISOString().slice(0, 10) && c.required) out.push('due_past');
  return out;
}

export async function trainingBuilderRoutes(app: FastifyInstance) {
  const A = '/api/admin/training';
  const author = {
    preHandler: [requireAuth, async (req: any, reply: any) => { if (!canAuthor(req.user)) { await audit(req, 'access_denied', req.url); return reply.code(403).send({ error: 'forbidden' }); } }],
  };
  const course = async (id: number) => (await q('SELECT * FROM courses WHERE id=$1', [id])).rows[0];

  /** Справочники шага «Для кого»: подразделения, должности, роли, люди — в пределах ветки руководителя. */
  app.get(`${A}/builder/options`, author, async (req) => {
    const u = req.user!, scope = scopeOf(u);
    const nodes = (await q(`SELECT id,parent_id,kind,name_ru,name_uz FROM org_nodes WHERE NOT archived AND kind<>'external' AND ($1::int[] IS NULL OR id = ANY($1::int[])) ORDER BY sort,id`, [scope])).rows;
    const people = (await q(
      `SELECT u.id,u.name,u.position,u.employment FROM users u WHERE u.active AND NOT u.is_system AND u.employment<>'dismissed' AND ($1::int[] IS NULL OR u.node_id = ANY($1::int[])) ORDER BY u.name`, [scope])).rows;
    const positions = [...new Set(people.map((p) => String(p.position ?? '').trim()).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'ru'));
    return { admin: isAdmin(u), scoped: !!scope, nodes, positions, roles: ALL_ROLES.filter((r) => r !== 'admin'), people, icons: COURSE_ICONS, colors: COURSE_COLORS };
  });

  /** Сколько человек получат курс при такой аудитории (итог шага 2 и «Посмотреть список»). */
  app.post(`${A}/builder/audience`, author, async (req) => {
    const b = (req.body ?? {}) as any, u = req.user!;
    const ids = (await audienceIds(cleanAudience(b.audience), scopeOf(u))).filter((x) => x !== u.id);   // автор курс не получает
    const people = ids.length ? (await q(`SELECT id,name,position,employment FROM users WHERE id = ANY($1::int[]) ORDER BY name LIMIT 500`, [ids])).rows : [];
    return { count: ids.length, interns: people.filter((p) => p.employment === 'intern').length, people };
  });

  /** Шаблоны для «Новый курс» (экран 12): программа стажёра и курсы, отмеченные шаблоном. Видны всем авторам — для других отделов. */
  app.get(`${A}/builder/templates`, author, async () => ({
    templates: (await q(
      `SELECT c.id,c.title_ru,c.title_uz,c.descr_ru,c.icon,c.color,c.is_default,c.is_template,u.name AS author,
              count(l.id)::int AS lessons, count(DISTINCT l.day)::int AS days,
              (SELECT count(DISTINCT x->>'q_ru') FROM lessons l2, jsonb_array_elements(l2.quiz) x WHERE l2.course_id=c.id AND l2.active)::int AS questions
         FROM courses c LEFT JOIN lessons l ON l.course_id=c.id AND l.active LEFT JOIN users u ON u.id=c.created_by
        WHERE c.active AND (c.is_template OR c.is_default)
        GROUP BY c.id,u.name ORDER BY c.is_default DESC, c.title_ru`)).rows,
  }));
  /** Отметить свой курс шаблоном или убрать из шаблонов. Программа стажёра — шаблон всегда. */
  app.post(`${A}/builder/courses/:id/template`, author, async (req, reply) => {
    const u = req.user!, id = num((req.params as any).id), c = await course(id);
    if (!c) return reply.code(404).send({ error: 'not_found' });
    if (!canEdit(u, c)) return reply.code(403).send({ error: 'forbidden' });
    if (c.is_default) return reply.code(409).send({ error: 'default' });
    const on = !!(req.body as any)?.on;
    await q('UPDATE courses SET is_template=$2,updated_at=now() WHERE id=$1', [id, on]);
    await audit(req, 'training_course_template', String(id), { on });
    return { ok: true, is_template: on };
  });

  /** Новый курс — черновик, с нуля или копией шаблона. У руководителя курс сразу ограничен его веткой. */
  app.post(`${A}/builder/courses`, author, async (req, reply) => {
    const u = req.user!, b = (req.body ?? {}) as any;
    const tpl = b.template_id ? (await q('SELECT * FROM courses WHERE id=$1 AND active AND (is_template OR is_default)', [num(b.template_id)])).rows[0] : null;
    if (b.template_id && !tpl) return reply.code(404).send({ error: 'template' });
    if (tpl) { b.icon ??= tpl.icon; b.color ??= tpl.color; b.descr_ru ??= tpl.descr_ru; b.descr_uz ??= tpl.descr_uz; b.title_uz ??= tpl.title_uz; }
    const title = String(b.title_ru ?? '').trim().slice(0, 200);
    if (!title) return reply.code(400).send({ error: 'title' });
    const c = (await q(
      `INSERT INTO courses(code,title_ru,title_uz,descr_ru,descr_uz,status,icon,color,created_by,scope_nodes,active)
       VALUES($1,$2,$3,$4,$5,'draft',$6,$7,$8,$9,true) RETURNING *`,
      [`c${Date.now().toString(36)}`, title, String(b.title_uz ?? '').trim().slice(0, 200), String(b.descr_ru ?? '').slice(0, 1000), String(b.descr_uz ?? '').slice(0, 1000),
        COURSE_ICONS.includes(b.icon) ? b.icon : 'training', COURSE_COLORS.includes(b.color) ? b.color : 'cyan', u.id, scopeOf(u)])).rows[0];
    const copied = tpl ? await copyCourseContent(tpl.id, c.id, u.id) : null;
    await audit(req, 'training_course_add', String(c.id), { draft: true, template: tpl?.id ?? null });
    return { course: c, copied };
  });

  /** Шаги 1–2: основное и «для кого». У опубликованного курса новые подходящие сотрудники получают его сразу. */
  app.put(`${A}/builder/courses/:id`, author, async (req, reply) => {
    const u = req.user!, id = num((req.params as any).id), b = (req.body ?? {}) as any;
    const c = await course(id);
    if (!c) return reply.code(404).send({ error: 'not_found' });
    if (!canEdit(u, c)) return reply.code(403).send({ error: 'forbidden' });
    const pick = <T>(k: string, f: (v: any) => T, d: T): T => (b[k] !== undefined ? f(b[k]) : d);
    const title = pick('title_ru', (v) => String(v ?? '').trim().slice(0, 200), c.title_ru) || c.title_ru;
    const dueDays = pick('due_days', (v) => (v === null || v === '' ? null : num(v)), c.due_days);
    const dueDate = pick('due_date', (v) => (v === null || v === '' ? null : v), c.due_date);
    if (dueDays !== null && !(dueDays >= 1 && dueDays <= 365)) return reply.code(400).send({ error: 'due_days' });
    if (dueDate !== null && !(dueDate instanceof Date) && !isDay(dueDate)) return reply.code(400).send({ error: 'due_date' });
    const audience = b.audience !== undefined ? cleanAudience(b.audience) : c.audience;
    if (!isAdmin(u) && audience.all) return reply.code(400).send({ error: 'scope' });   // «Все сотрудники» — только у администратора
    await q(
      `UPDATE courses SET title_ru=$2,title_uz=$3,descr_ru=$4,descr_uz=$5,icon=$6,color=$7,audience=$8,required=$9,due_days=$10,due_date=$11,auto_assign=$12,updated_at=now() WHERE id=$1`,
      [id, title, pick('title_uz', (v) => String(v ?? '').trim().slice(0, 200), c.title_uz), pick('descr_ru', (v) => String(v ?? '').slice(0, 1000), c.descr_ru),
        pick('descr_uz', (v) => String(v ?? '').slice(0, 1000), c.descr_uz), pick('icon', (v) => (COURSE_ICONS.includes(v) ? v : c.icon), c.icon),
        pick('color', (v) => (COURSE_COLORS.includes(v) ? v : c.color), c.color), JSON.stringify(audience), pick('required', (v) => !!v, c.required),
        dueDate ? null : dueDays, dueDate, pick('auto_assign', (v) => !!v, c.auto_assign)]);
    await audit(req, 'training_course_edit', String(id), { builder: true });
    const added = c.status === 'published' ? (await assignCourse(id)).length : 0;
    return { course: await course(id), added };
  });

  /** Шаг 5: проверка и публикация — курс виден сотрудникам, обязательный назначается всем подходящим. */
  app.post(`${A}/builder/courses/:id/publish`, author, async (req, reply) => {
    const u = req.user!, id = num((req.params as any).id);
    const c = await course(id);
    if (!c) return reply.code(404).send({ error: 'not_found' });
    if (!canEdit(u, c)) return reply.code(403).send({ error: 'forbidden' });
    const problems = await publishProblems(c);
    if (problems.length) return reply.code(409).send({ error: 'not_ready', problems });
    await q(`UPDATE courses SET status='published',active=true,published_at=COALESCE(published_at,now()),updated_at=now() WHERE id=$1`, [id]);
    const added = (await assignCourse(id)).length;
    await audit(req, 'training_course_publish', String(id), { added });
    return { ok: true, added };
  });
  /** Снять с публикации: курс снова черновик и не виден сотрудникам; записи и прогресс сохраняются. */
  app.post(`${A}/builder/courses/:id/unpublish`, author, async (req, reply) => {
    const u = req.user!, id = num((req.params as any).id);
    const c = await course(id);
    if (!c) return reply.code(404).send({ error: 'not_found' });
    if (!canEdit(u, c)) return reply.code(403).send({ error: 'forbidden' });
    if (c.is_default) return reply.code(409).send({ error: 'default' });
    await q(`UPDATE courses SET status='draft',updated_at=now() WHERE id=$1`, [id]);
    await audit(req, 'training_course_unpublish', String(id));
    return { ok: true };
  });
  /** Шаг «Сопровождение»: сообщения, встречи и опросы по этапам. */
  app.get(`${A}/builder/courses/:id/events`, author, async (req, reply) => {
    const c = await course(num((req.params as any).id));
    if (!c) return reply.code(404).send({ error: 'not_found' });
    if (c.is_default) await ensureDefaultEvents();
    return { events: await courseEvents(c.id), can_edit: canEdit(req.user!, c) };
  });
  app.put(`${A}/builder/courses/:id/events`, author, async (req, reply) => {
    const c = await course(num((req.params as any).id));
    if (!c) return reply.code(404).send({ error: 'not_found' });
    if (!canEdit(req.user!, c)) return reply.code(403).send({ error: 'forbidden' });
    const list = cleanEvents((req.body as any)?.events);
    if (!list) return reply.code(400).send({ error: 'invalid' });
    await saveEvents(c.id, list);
    await audit(req, 'training_course_events', String(c.id), { n: list.length });
    return { events: await courseEvents(c.id) };
  });

  /** Состояние шага 5: чего не хватает, сколько получат. */
  app.get(`${A}/builder/courses/:id/check`, author, async (req, reply) => {
    const id = num((req.params as any).id);
    const c = await course(id);
    if (!c) return reply.code(404).send({ error: 'not_found' });
    const ids = c.is_default ? [] : (await audienceIds(c.audience, c.scope_nodes)).filter((x) => x !== c.created_by);
    const enrolled = (await q('SELECT count(*)::int n FROM enrollments WHERE course_id=$1', [id])).rows[0].n;
    const st = (await q(`SELECT count(*)::int AS lessons, count(*) FILTER (WHERE kind IN ('quiz','exam'))::int AS tests, COALESCE(sum(jsonb_array_length(quiz)),0)::int AS questions, count(DISTINCT day)::int AS days
                           FROM lessons WHERE course_id=$1 AND active`, [id])).rows[0];
    return { problems: await publishProblems(c), audience: ids.length, enrolled, can_edit: canEdit(req.user!, c), ...st };
  });
}
