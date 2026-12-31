import { afterCreate, createEmployee, insertEmployee, isBirthday, type Created, type NewEmployee } from '../employee.js';
import { startInternship } from '../internship.js';
import { parsePassport, pinflTaken, savePassport } from '../passport.js';
import { tzDate } from '../settings.js';
import type { FastifyInstance } from 'fastify';
import { POSITIONS } from '../model.js';
import { canonicalizer, catalogCode, renamePosition, tidyPosition } from '../positions.js';
import { q, tx } from '../db.js';
import { ALL_ROLES, audit, requireRole } from '../auth.js';
import { dismissCleanup, membershipChanged, syncManager, syncUserDept } from '../org-core.js';
import crypto from 'node:crypto';
import ExcelJS from 'exceljs';
import { hashPasswordAsync } from '../security.js';
import { schedulePolicy } from './schedule.js';
import { NAME_HEADERS, cellVal, findCol, findHeader, norm, normName } from './payroll.js';

const TR: Record<string, string> = { а: 'a', б: 'b', в: 'v', г: 'g', д: 'd', е: 'e', ё: 'yo', ж: 'j', з: 'z', и: 'i', й: 'y', к: 'k', л: 'l', м: 'm', н: 'n', о: 'o',
  п: 'p', р: 'r', с: 's', т: 't', у: 'u', ф: 'f', х: 'x', ц: 'ts', ч: 'ch', ш: 'sh', щ: 'sh', ъ: '', ы: 'i', ь: '', э: 'e', ю: 'yu', я: 'ya', ў: 'o', қ: 'q', ғ: 'g', ҳ: 'h' };
// «Косимжонов Даврон» → kosimjonov.davron
export const loginFrom = (name: string) =>
  normName(name).split(' ').filter(Boolean).slice(0, 2).map((w) => [...w].map((c) => TR[c] ?? c).join('').replace(/[^a-z0-9]/g, '')).filter(Boolean).join('.') || 'user';
export const simplePassword = () => String(crypto.randomInt(100000, 1000000));   // 6 цифр; при первом входе сотрудник задаёт свой
const POSITION: Record<string, { code: string; roles: string[] }> = {
  'оператор': { code: 'op', roles: ['employee'] }, 'старший оператор': { code: 'sr', roles: ['employee', 'senior'] },
  'супервайзер': { code: 'sv', roles: ['employee', 'manager'] }, 'кладовщик': { code: 'wh', roles: ['employee'] }, 'мастер': { code: 'ex', roles: ['employee'] },
};
export const positionInfo = (pos: string) => {
  const p = normName(pos);
  if (POSITION[p]) return POSITION[p];
  if (p.startsWith('руководитель')) return { code: 'hd', roles: ['employee', 'manager', 'head'] };
  return { code: catalogCode(pos) ?? 'op', roles: ['employee'] };
};

async function parseEmployees(buf: Buffer) {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(buf as any);
  const out: { row: number; name: string; position: string; hired: string | null }[] = [];
  for (const ws of wb.worksheets) {
    const hd = findHeader(ws, [NAME_HEADERS]);
    if (!hd) continue;
    const nc = findCol(hd.map, NAME_HEADERS), pc = findCol(hd.map, ['должность']), dc = findCol(hd.map, ['дата приёма', 'дата приема', 'принят']);
    ws.eachRow((row, n) => {
      if (n <= hd.row) return;
      const name = String(cellVal(row.getCell(nc).value) ?? '').trim().replace(/\s+/g, ' ');
      if (!name) return;
      const d = dc ? cellVal(row.getCell(dc).value) : null;
      const hired = d instanceof Date ? d.toISOString().slice(0, 10) : typeof d === 'string' && /^\d{4}-\d{2}-\d{2}/.test(d) ? d.slice(0, 10) : null;
      out.push({ row: n, name, position: pc ? String(cellVal(row.getCell(pc).value) ?? '').trim() : '', hired });
    });
  }
  return out;
}

/** Роли, которые выдаёт и снимает только администратор: иначе HR мог бы сделать себя админом. */
const isDay = (s: unknown): s is string => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(s));

export const PRIVILEGED = ['admin', 'hr', 'accountant'];
/** Эти роли выдаёт и снимает только администратор, но самого человека HR по-прежнему может править. */
const GRANTED = [...PRIVILEGED, 'break_control', 'call_quality'];
const rolesNow = async (id: number) => (await q('SELECT role FROM user_roles WHERE user_id=$1', [id])).rows.map((r) => r.role as string);
const isAdmin = (u: any) => (u?.roles ?? []).includes('admin');

const rolesOf = (b: any): string[] =>
  Array.isArray(b.roles) ? [...new Set<string>(b.roles.filter((r: string) => (ALL_ROLES as string[]).includes(r)))] : ['employee'];

export async function usersRoutes(app: FastifyInstance) {
  const pre = { preHandler: requireRole('admin') };

  app.get('/api/admin/users', pre, async () => {
    const r = await q(
      `SELECT u.id,u.tab_number,u.login,u.name,u.position,u.position_code,u.dept_id,u.manager_id,u.node_id,u.employment,u.is_system,u.lang,u.active,
              u.hired_at,u.shift_start,u.shift_end,u.phone,u.locked_until,u.avatar_v,u.days_off,to_char(u.birthday,'YYYY-MM-DD') AS birthday,u.dismissed_at,u.dismiss_reason,
              COALESCE((SELECT array_agg(role) FROM user_roles WHERE user_id=u.id),'{}') AS roles,
              (SELECT json_build_object('ends_on',to_char(p.ends_on,'YYYY-MM-DD'),'status',p.status) FROM probations p WHERE p.user_id=u.id) AS probation,
              (SELECT json_build_object('role',a.role,'regions',ARRAY(SELECT name FROM arizalar.regions r WHERE r.user_id=u.id ORDER BY r.id)) FROM arizalar.access a WHERE a.user_id=u.id) AS arizalar,
              (SELECT m.name FROM active_internships ai JOIN enrollments e ON e.id=ai.id JOIN users m ON m.id=e.mentor_id WHERE ai.user_id=u.id LIMIT 1) AS mentor_name
         FROM users u ORDER BY u.name`,
    );
    return { users: r.rows, positions: Object.entries(POSITIONS).map(([code, x]) => ({ code, ru: x.ru, uz: x.uz })) };
  });

  // паспорт — отдельными запросами: в общий список сотрудников он не попадает; значения в журнал не пишутся
  const hr = { preHandler: requireRole('hr') };
  const passportTarget = async (req: any, reply: any): Promise<number | null> => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id < 1 || id > 2147483647 || !(await q('SELECT 1 FROM users WHERE id=$1 AND NOT is_system', [id])).rows.length) { reply.code(404).send({ error: 'not_found' }); return null; }
    // как и остальную учётную запись: данные администратора и бухгалтерии — только администратору
    if (!isAdmin(req.user) && (await rolesNow(id)).some((r) => PRIVILEGED.includes(r) && r !== 'hr')) { await audit(req, 'access_denied', `passport:${id}`); reply.code(403).send({ error: 'forbidden_role' }); return null; }
    return id;
  };

  app.get('/api/admin/users/:id/passport', hr, async (req, reply) => {
    const id = await passportTarget(req, reply);
    if (id === null) return reply;
    const r = await q(`SELECT number,pinfl FROM employee_passports WHERE user_id=$1`, [id]);
    await audit(req, 'passport_view', String(id));
    return { passport: r.rows[0] ?? null };
  });

  app.put('/api/admin/users/:id/passport', hr, async (req, reply) => {
    const id = await passportTarget(req, reply);
    if (id === null) return reply;
    const p = parsePassport(req.body);
    if ('error' in p) return reply.code(400).send({ error: p.error });
    try { await tx((c) => savePassport(c, id, p.data, req.user!.id)); }
    catch (e) { if (pinflTaken(e)) return reply.code(409).send({ error: 'pinfl_taken' }); throw e; }
    await audit(req, 'passport_update', String(id));
    return { ok: true };
  });

  app.post('/api/admin/users', pre, async (req, reply) => {
    const b = (req.body ?? {}) as any;
    const login = String(b.login || b.tab_number || '').trim().toLowerCase();
    if (!b.name) return reply.code(400).send({ error: 'invalid_name' });
    if (!/^[a-z0-9_.-]{3,32}$/.test(login)) return reply.code(400).send({ error: 'invalid_login' });
    const password = b.password ? String(b.password) : simplePassword();
    if (!isAdmin(req.user) && (rolesOf(b).some((r) => GRANTED.includes(r)) || b.is_system)) { await audit(req, 'access_denied', 'user_create_privileged'); return reply.code(403).send({ error: 'forbidden_role' }); }
    if (b.is_system) {
      // служебная учётная запись — не сотрудник: без структуры, журнала «Принят», испытательного срока и обучения
      try {
        const id = await tx(async (c) => {
          const id = (await c.query(`INSERT INTO users(login,pass_hash,name,position,lang,is_system,must_change_password) VALUES($1,$2,$3,$4,$5,true,true) RETURNING id`,
            [login, await hashPasswordAsync(password), String(b.name).trim().slice(0, 120), b.position || '', b.lang === 'uz' ? 'uz' : 'ru'])).rows[0].id as number;
          for (const r of rolesOf(b)) await c.query('INSERT INTO user_roles VALUES($1,$2)', [id, r]);
          return id;
        });
        await audit(req, 'user_create', String(id), { system: true });
        return { id, password, login };
      } catch (e: any) { if (e.code === '23505') return reply.code(409).send({ error: 'exists' }); throw e; }
    }
    const roles = rolesOf(b), intern = roles.includes('newbie') || b.employment === 'intern';
    if (b.hired_at && !isDay(b.hired_at)) return reply.code(400).send({ error: 'invalid_date' });
    if (b.probation_end && (!isDay(b.probation_end) || b.probation_end < (b.hired_at || tzDate()))) return reply.code(400).send({ error: 'invalid_probation' });
    const salary = b.salary === null || b.salary === '' || b.salary === undefined ? null : Number(b.salary);
    if (salary !== null && !(salary >= 0)) return reply.code(400).send({ error: 'invalid_salary' });
    try {
      // тот же путь, что и оформление из найма: журнал «Принят», испытательный срок (3 мес. по умолчанию; null — без), стажировка, задачи руководителю
      const done = await createEmployee({
        login, password, name: String(b.name).trim(), position: b.position || '', position_code: b.position_code || 'op', dept_id: b.dept_id || null,
        manager_id: b.manager_id || null, node_id: b.node_id || null, employment: intern ? 'intern' : 'staff', roles: intern && !roles.includes('newbie') ? [...roles, 'newbie'] : roles,
        lang: b.lang, phone: b.phone || null, tab_number: b.tab_number || null, hired_at: b.hired_at || null, birthday: b.birthday || null,
        shift_start: b.shift_start || null, shift_end: b.shift_end || null, probation_end: b.probation_end === null || b.no_probation ? null : b.probation_end || undefined,
        salary, course_id: Number(b.course_id) || null,
      }, { by: req.user!.id, via: 'admin' });
      await audit(req, 'user_create', String(done.id));
      return { id: done.id, password, login, mentor: done.internship?.mentor ? { id: done.internship.mentor_id, name: done.internship.mentor } : null };   // временный пароль показывается один раз
    } catch (e: any) {
      if (e.code === '23505') return reply.code(409).send({ error: 'exists' });
      throw e;
    }
  });

  app.patch('/api/admin/users/:id', pre, async (req, reply) => {
    const id = Number((req.params as any).id);
    const b = (req.body ?? {}) as any;
    if (!Number.isInteger(id) || id < 1 || id > 2147483647) return reply.code(404).send({ error: 'not_found' });
    if ('roles' in b && (!Array.isArray(b.roles) || b.roles.some((r: string) => !(ALL_ROLES as string[]).includes(r)))) {
      return reply.code(400).send({ error: 'invalid_roles' });
    }
    if ('name' in b && (typeof b.name !== 'string' || !b.name.trim())) {
      return reply.code(400).send({ error: 'invalid_name' });
    }
    for (const field of ['shift_start', 'shift_end']) {
      if (field in b && (typeof b[field] !== 'string' || !/^([01]\d|2[0-3]):[0-5]\d(?::[0-5]\d)?$/.test(b[field]))) {
        return reply.code(400).send({ error: 'invalid_shift' });
      }
    }
    if (id === req.user!.id && (b.active === false || (b.roles && !b.roles.includes('admin'))))
      return reply.code(400).send({ error: 'self_lock' });
    // у сотрудника место в структуре, увольнение и восстановление — только своими действиями (журнал, руководитель, выходное интервью);
    // напрямую — лишь у служебной учётной записи
    const cur = (await q('SELECT node_id, active, is_system FROM users WHERE id=$1', [id])).rows[0];
    if (!cur) return reply.code(404).send({ error: 'not_found' });
    if (!cur.is_system && 'node_id' in b && (Number(b.node_id) || null) !== cur.node_id) return reply.code(400).send({ error: 'use_transfer' });
    if (!cur.is_system && 'active' in b && b.active !== cur.active) return reply.code(400).send({ error: b.active ? 'use_restore' : 'use_dismiss' });
    const before = await rolesNow(id);
    if (!isAdmin(req.user)) {
      // HR не трогает привилегированных людей и не выдаёт/не снимает привилегированные роли
      const after = b.roles ? rolesOf(b) : before;
      const changed = GRANTED.filter((r) => before.includes(r) !== after.includes(r));
      if (before.some((r) => PRIVILEGED.includes(r) && r !== 'hr') || changed.length || 'is_system' in b) { await audit(req, 'access_denied', `user_update:${id}`); return reply.code(403).send({ error: 'forbidden_role' }); }
    }
    if ('manager_id' in b) delete b.manager_id;   // прямой руководитель вычисляется из структуры (syncManager), вручную не задаётся
    if ('birthday' in b && b.birthday && !isBirthday(b.birthday)) return reply.code(400).send({ error: 'invalid_date' });
    if ('hired_at' in b && b.hired_at && !isDay(b.hired_at)) return reply.code(400).send({ error: 'invalid_date' });
    const fields = ['name', 'position', 'position_code', 'dept_id', 'node_id', 'is_system', 'lang', 'phone', 'tab_number',
      'active', 'hired_at', 'birthday', 'shift_start', 'shift_end'];
    const sets: string[] = []; const vals: unknown[] = [id];
    const nullable = new Set(['dept_id', 'node_id', 'phone', 'tab_number', 'hired_at', 'birthday']);
    for (const f of fields) {
      if (!(f in b)) continue;
      const value = f === 'position' ? tidyPosition(b[f]) : f === 'name' ? b[f].trim() : b[f];
      vals.push(nullable.has(f) && value === '' ? null : value);
      sets.push(`${f}=$${vals.length}`);
    }
    await tx(async (c) => {
      if (sets.length) await c.query(`UPDATE users SET ${sets.join(',')} WHERE id=$1`, vals);
      if (b.roles) {
        await c.query('DELETE FROM user_roles WHERE user_id=$1', [id]);
        for (const role of rolesOf(b)) await c.query('INSERT INTO user_roles VALUES($1,$2)', [id, role]);
      }
      if (b.active === false) {
        await c.query('DELETE FROM sessions WHERE user_id=$1', [id]);
        // при увольнении фото удаляются сразу (файлы чистит задача очистки)
        await c.query(`UPDATE attendance_marks SET photo_deleted_at=now() WHERE user_id=$1 AND photo_path IS NOT NULL AND photo_deleted_at IS NULL`, [id]);
      }
    });
    if ('node_id' in b) { await syncUserDept(id); await syncManager(id); await membershipChanged(id); }
    // отключение учётной записи = увольнение: сессии, фото, руководство узлами и делегирование закрываются сразу
    if (b.active === false) {
      await q(`UPDATE users SET employment='dismissed', dismissed_at=COALESCE(dismissed_at,now()) WHERE id=$1`, [id]);
      await dismissCleanup(id);
    }
    if (b.active === true) await q(`UPDATE users SET employment=CASE WHEN EXISTS(SELECT 1 FROM user_roles WHERE user_id=$1 AND role='newbie') THEN 'intern' ELSE 'staff' END, dismissed_at=NULL, dismiss_reason=NULL WHERE id=$1`, [id]);
    if ('is_system' in b) { const { ensureOrg } = await import('../org-core.js'); await ensureOrg(); }
    await startInternship(id, { by: req.user!.id });     // стал стажёром / восстановлен стажёром — на обучение (уже записан — ничего не меняется)
    await audit(req, 'user_update', String(id), { fields: Object.keys(b), ...(b.roles ? { roles_before: before, roles_after: rolesOf(b) } : {}) });
    return { ok: true };
  });

  // Импорт сотрудников из Excel (ФИО, Должность, Дата приёма): предпросмотр (commit=0) и создание (commit=1)
  // исправить название должности сразу у всех; code — ступень, null — не менять
  app.post('/api/admin/positions/rename', pre, async (req, reply) => {
    const b = (req.body ?? {}) as any, from = tidyPosition(b.from), to = tidyPosition(b.to), code = b.code ? String(b.code) : null;
    if (!from || !to || (code !== null && !Object.hasOwn(POSITIONS, code))) return reply.code(400).send({ error: 'invalid' });
    const done = await renamePosition(from, to, code);
    await audit(req, 'position_rename', null as any, { from, to, code, ...done });
    return done;
  });

  app.post('/api/admin/users/import', pre, async (req, reply) => {
    const file = await req.file();
    if (!file) return reply.code(400).send({ error: 'no_file' });
    const f = file.fields as any;
    const commit = f.commit?.value === '1';
    const deptId = f.dept_id?.value ? Number(f.dept_id.value) : null;
    const canon = await canonicalizer();
    const people = (await parseEmployees(await file.toBuffer())).map((p) => ({ ...p, position: canon(p.position) }));
    if (!people.length) return reply.code(422).send({ error: 'no_rows' });
    const existing = (await q('SELECT name,login FROM users')).rows;
    const names = new Set(existing.map((u) => normName(u.name)));
    const logins = new Set(existing.map((u) => String(u.login)));
    const seen = new Set<string>();
    const rows = people.map((p) => {
      const key = normName(p.name);
      if (names.has(key) || seen.has(key)) return { ...p, status: 'exists' as const };
      seen.add(key);
      let login = loginFrom(p.name), i = 1;
      while (logins.has(login)) login = `${loginFrom(p.name)}${++i}`;
      logins.add(login);
      const info = positionInfo(p.position);
      return { ...p, status: 'new' as const, login, code: info.code, roles: info.roles, password: commit ? simplePassword() : undefined };
    });
    if (commit) {
      // хэши считаем заранее и асинхронно: пачка из сотен человек не должна останавливать сервер
      const hashes = new Map<string, string>();
      for (const r of rows) if (r.status === 'new') hashes.set(r.login, await hashPasswordAsync(r.password!));
      // тот же путь, что и у всех (журнал «Принят», узел, руководитель, чаты, стажировка), но «тихо»: люди уже работают —
      // без уведомлений, задач и испытательного срока
      const made: { cr: Created; e: NewEmployee }[] = [];
      const pol = await schedulePolicy();
      await tx(async (c) => {
        for (const r of rows) {
          if (r.status !== 'new') continue;
          const e: NewEmployee = { login: r.login, pass_hash: hashes.get(r.login), name: r.name, position: r.position, position_code: r.code, dept_id: deptId,
            employment: r.roles!.includes('newbie') ? 'intern' : 'staff', roles: r.roles!, hired_at: r.hired ?? null, probation_end: null };
          made.push({ cr: await insertEmployee(c, e, { by: req.user!.id, via: 'import' }, pol), e });
        }
      });
      for (const m of made) await afterCreate(m.cr, m.e, { by: req.user!.id, via: 'import', silent: true });
      await audit(req, 'users_import', null as any, { created: rows.filter((r) => r.status === 'new').length });
    }
    return { committed: commit, rows };
  });

  app.post('/api/admin/users/:id/reset-password', pre, async (req, reply) => {
    const id = Number((req.params as any).id);
    if (id === req.user!.id) return reply.code(400).send({ error: 'self' });               // свой пароль меняют в профиле
    if (!isAdmin(req.user) && (await rolesNow(id)).some((r) => PRIVILEGED.includes(r))) { await audit(req, 'access_denied', `reset_password:${id}`); return reply.code(403).send({ error: 'forbidden_role' }); }
    const password = simplePassword();
    await q('UPDATE users SET pass_hash=$2, must_change_password=true, failed_attempts=0, locked_until=NULL WHERE id=$1', [id, await hashPasswordAsync(password)]);
    await q('DELETE FROM sessions WHERE user_id=$1', [id]);       // S4: сброс пароля администратором выкидывает человека со всех устройств
    await audit(req, 'password_reset', String(id));
    return { password };
  });

  app.get('/api/admin/audit', { preHandler: requireRole('admin') }, async (req) => {
    const { limit = '100', action } = req.query as Record<string, string>;
    const r = await q(
      `SELECT a.id,a.at,a.action,a.target,a.meta,a.ip,u.name AS user_name FROM audit_log a
         LEFT JOIN users u ON u.id=a.user_id WHERE ($2::text IS NULL OR a.action=$2)
        ORDER BY a.id DESC LIMIT $1`,
      [Math.min(Number(limit) || 100, 500), action || null],
    );
    return { items: r.rows };
  });

  app.get('/api/admin/requests', { preHandler: requireRole('accountant') }, async () => {
    const r = await q(
      `SELECT r.*, u.name AS user_name FROM requests r JOIN users u ON u.id=r.user_id ORDER BY r.created_at DESC LIMIT 200`,
    );
    return { items: r.rows };
  });
  app.patch('/api/admin/requests/:id', { preHandler: requireRole('accountant') }, async (req) => {
    const b = (req.body ?? {}) as any;
    await q(`UPDATE requests SET status=COALESCE($2,status), answer=COALESCE($3,answer), updated_at=now() WHERE id=$1`,
      [Number((req.params as any).id), b.status ?? null, b.answer ?? null]);
    return { ok: true };
  });
}
