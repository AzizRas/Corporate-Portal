// Заявки клиентов: открытые заявки, запчасти и АКТ, запросы срока. Правила — в ../arizalar (перенесены из дашборда), здесь доступ, ответы и уведомления.
// Роль в заявках (arizalar.access) отдельная от ролей портала: администратор портала без неё заявок не видит.
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import ExcelJS from 'exceljs';
import { arizaAccessOf, saveArizaAccess, type ArizaRole } from '../arizalar-access.js';
import { audit } from '../auth.js';
import { tx as portalTx } from '../db.js';
import { liveBus } from '../live.js';
import { arizaPool, closeArizaPool } from '../arizalar/pool.js';
import { UserError } from '../arizalar/errors.js';
import { audit as arizaLog, checkDay, dashboard, estimate, estimateByPhone, importFile, openRequests, stats, today } from '../arizalar/data.js';
import { announce, canImport, draftStatus, syncStatus } from '../arizalar/dcrm.js';
import { fromSheet, listDrafts, saveDrafts } from '../arizalar/drafts.js';
import { tx } from '../arizalar/db.js';
import { AKT_STATUS, PART_STATUS, addPhoto, aktNews, aktSeen, brandsOf, listParts, ownRegions, partNames, partsSummary, removePhoto, report, saveParts, setAktStatus, setPartStatus } from '../arizalar/parts.js';
import { answerEta, commentEta, etaLists, REMIND_HOURS, etaSpeed, getEta, isBroken, isOverdue, latest, pendingCount, promiseStats, remindEta, requestEta, requestHistory, seeEta, skipEta } from '../arizalar/eta.js';
import { answerOpinion, canRate, myOpinions, opinionsOf, saveOpinion, waitingOpinions } from '../arizalar/opinions.js';
import { MAX_BYTES, MAX_PHOTOS, photos } from '../arizalar/photos.js';
import { againNotice, aktNotice, answeredManyNotice, answeredNotice, askedNotice, changed, chiefs, commentNotice, dataMode, fixedNotice, movedNotice, readOnly, remindManyNotice, remindNotice, tell, unhappyAnswered, unhappyNotice } from '../arizalar/notices.js';
import { phoneSearch } from '../arizalar/phone.js';
import { checkLeader, importLeader, leaderData, leaderToken, renewLeaderLink } from '../arizalar/leader.js';
import { saveLogo } from '../arizalar/brands.js';
import { addFeedback, feedbackStats } from '../arizalar/feedback.js';
import { listOperators, operatorStats, ownBrands, saveOperator } from '../arizalar/pbx.js';
import { accounts, callsChanged, pbxErrors } from '../arizalar/pbx-job.js';
import { clearYearly, importYearly, yearlyData } from '../arizalar/yearly.js';

type Who = { id: number; login: string; name: string; role: ArizaRole };
const who = (req: FastifyRequest): Who => ({ id: req.user!.id, login: `#${req.user!.id}`, name: req.user!.name, role: req.user!.arizalar_role as ArizaRole });
/** Бренды в соревновании «Отзывы клиентов»; команды — в web/src/ariza/rating-core.ts. */
const TEAM_BRANDS: Record<string, string> = { ZIFFLER: 'Ziffler', '7TECH': '7Tech', IMMER: 'Immer', RULLS: 'Rulls' };
const CHIEF: ArizaRole[] = ['admin', 'senior', 'supervisor'];
const XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
const PART_RU: Record<string, string> = { asked: 'Запрошена', notfound: 'Не найдена', ordered: 'Заказана', arrived: 'Пришла', given: 'Передана мастеру', cancelled: 'Отмена' };
const AKT_RU: Record<string, string> = { accepted: 'Принято', ready: 'Готово', cancelled: 'Отменено' };

const num = (v: unknown) => (typeof v === 'string' && /^\d{1,9}$/.test(v) ? Number(v) : null);
const str = (v: unknown, max: number) => { if (v != null && typeof v !== 'string') throw new UserError('Ma’lumot noto‘g‘ri', 'Неверные данные'); if ((v ?? '').length > max) throw new UserError(`Matn ${max} belgidan oshmasin`, `Текст не длиннее ${max} символов`); return (v ?? '') as string; };
const reqId = (req: FastifyRequest) => { const v = String((req.params as any).id); if (!/^\d{1,15}$/.test(v)) throw new UserError('Ariza topilmadi', 'Заявка не найдена'); return v; };
const intId = (req: FastifyRequest) => { const n = num((req.params as any).id); if (!n || n > 2147483647) throw new UserError('Topilmadi', 'Не найдено'); return n; };
const dmy = (d: string) => d.split('-').reverse().join('.');

export async function arizalarRoutes(app: FastifyInstance) {
  const pool = arizaPool();
  app.addHook('onClose', closeArizaPool);
  // ошибки правил — словами на языке сотрудника; остальные уходят в общий обработчик портала
  const h = (fn: (req: FastifyRequest, reply: FastifyReply) => Promise<unknown>) => async (req: FastifyRequest, reply: FastifyReply) => {
    try { return await fn(req, reply); }
    catch (e) {
      if (!(e instanceof UserError)) throw e;
      return reply.code(400).send({ error: 'ariza', message: req.user?.lang === 'uz' ? e.message : (e as any).ru });
    }
  };
  const allow = (...roles: ArizaRole[]) => ({ preHandler: async (req: FastifyRequest, reply: FastifyReply) => {
    if (!req.user) return reply.code(401).send({ error: 'auth' });
    if (!req.user.arizalar_role || !(roles as string[]).includes(req.user.arizalar_role)) { await audit(req, 'access_denied', req.url); return reply.code(403).send({ error: 'forbidden' }); }
  } });
  /** Те же роли, но для записи: пока основной — дашборд, портал данные только показывает. */
  const write = (...roles: ArizaRole[]) => ({ preHandler: [allow(...roles).preHandler, async (_req: FastifyRequest, reply: FastifyReply) => {
    if (await readOnly()) return reply.code(409).send({ error: 'ariza_read_only' });
  }] });
  /** Справочники, отчёты и отзывы ведёт одна сторона: пока работает дашборд (в том числе при мосте), они меняются там. */
  const setup = (...roles: ArizaRole[]) => ({ preHandler: [allow(...roles).preHandler, async (_req: FastifyRequest, reply: FastifyReply) => {
    if ((await dataMode()) !== 'own') return reply.code(409).send({ error: 'ariza_read_only' });
  }] });
  const READERS: ArizaRole[] = ['admin', 'senior', 'supervisor', 'manager', 'brand'], AKT: ArizaRole[] = ['admin', 'senior', 'manager', 'brand', 'akt'], ETA: ArizaRole[] = ['admin', 'senior', 'supervisor', 'operator', 'manager'];
  const ASK: ArizaRole[] = ['admin', 'senior', 'supervisor', 'operator'];

  app.get('/api/ariza/state', allow(...ETA, 'brand', 'akt'), h(async (req) => ({
    role: who(req).role, brands: (await pool.query('SELECT id,name,floor(extract(epoch FROM logo_at))::int AS logo FROM brands WHERE logo IS NOT NULL ORDER BY id')).rows, readOnly: await readOnly(), phone: phoneSearch(), today: today(),
    day: (await pool.query('SELECT max(day) AS day FROM imports')).rows[0].day,
    sync: CHIEF.includes(who(req).role) ? await syncStatus() : null,
    regions: who(req).role === 'manager' ? (await ownRegions(pool, who(req))).length : null,
  })));
  app.get('/api/ariza/count', allow(...ETA), h(async (req) => {
    const u = who(req), eta = await pendingCount(pool, await scope(req));
    const unhappy = u.role === 'manager' ? (await waitingOpinions(pool, await ownRegions(pool, u))).length : 0;
    return { eta: Math.max(eta.reply, eta.fresh) + unhappy, akt: u.role === 'manager' ? (await aktNews(pool, u)).count : 0 };
  }));

  /* ---------- карта: цифры по регионам; фильтр по бренду и рейтинг считает браузер, как в дашборде ---------- */
  app.get('/api/ariza/map', allow(...ETA, 'brand'), h(async (req) => {
    const [s, d, own] = await Promise.all([stats(pool, today(), 0), dashboard(pool, today()), brandsOf(pool, who(req))]) as [any, any, number[] | null];
    const mine = (r: any) => !own || own.includes(r.brand_id);
    // бренд-менеджеру не уходят чужие бренды и сроки, посчитанные по всем брендам
    return { day: s.day, today: s.today, regions: s.regions, brands: s.brands.filter((b: any) => !own || own.includes(b.id)), current: s.current.filter(mine), trend: s.trend.filter(mine), speed: s.speed.filter(mine), terms: own ? [] : s.terms, cells: d.cells.filter(mine) };
  }));
  // бренд-менеджеру страница не положена, как и в дашборде: загрузки и сроки в ней общие по всем брендам
  app.get('/api/ariza/stats', allow(...ETA), h(async (req) => {
    const d = await stats(pool, today(), [30, 90, 0].find((n) => String(n) === (req.query as any).days) ?? 30) as any;
    // оператору сравнение менеджеров не показываем, поэтому и имена в статистике не уходят
    return who(req).role === 'operator' ? { ...d, regions: d.regions.map((r: any) => ({ ...r, manager: '', phone: '' })) } : d;
  }));
  /* ---------- итоги дня: было, поступило, закрыто, списано, осталось; за любой прошлый день ---------- */
  app.get('/api/ariza/day', allow(...CHIEF, 'brand'), h(async (req) => {
    const day = (req.query as any).day, d = await dashboard(pool, day ? checkDay(String(day)) : today()) as any, own: number[] | null = await brandsOf(pool, who(req));
    // телефоны менеджеров — только руководству, как и в списке заявок
    if (own) return { ...d, regions: d.regions.map((r: any) => ({ ...r, phone: '' })), brands: d.brands.filter((b: any) => own.includes(b.id)), cells: d.cells.filter((c: any) => own.includes(c.brand_id)) };
    return d;
  }));

  /* ---------- справочники. Пока основной — дашборд, запись закрыта: перенос вернул бы прежние названия ---------- */
  app.get('/api/ariza/settings', allow('admin'), h(async () => ({
    regions: (await pool.query('SELECT id,name,active FROM regions ORDER BY id')).rows,
    brands: (await pool.query('SELECT id,name,active,floor(extract(epoch FROM logo_at))::int AS logo FROM brands ORDER BY id')).rows,
  })));
  const REFS = { regions: ['Yangi hudud', 'Hudud'], brands: ['Yangi brend', 'Brend'] } as const;
  for (const table of ['regions', 'brands'] as const) {
    const save = (id: (req: FastifyRequest) => number | null) => h(async (req) => {
      const b = (req.body ?? {}) as any, name = str(b.name, 100).trim(), n = id(req);
      if (!name) throw new UserError('Nom bo‘sh bo‘lmasin', 'Введите название');
      if (typeof b.active !== 'boolean') throw new UserError('Ma’lumot noto‘g‘ri', 'Неверные данные');
      await tx(pool, async (c: any) => {
        const r = n === null ? await c.query(`INSERT INTO ${table}(name,active) VALUES($1,$2)`, [name, b.active]) : await c.query(`UPDATE ${table} SET name=$1,active=$2 WHERE id=$3`, [name, b.active, n]);
        if (!r.rowCount) throw new UserError('Topilmadi', 'Не найдено');
        await arizaLog(c, who(req).login, 'Sozlama', `${REFS[table][n === null ? 0 : 1]}: ${name}${b.active ? '' : ' (arxivda)'}`);
      }).catch((e: any) => { throw e?.code === '23505' ? new UserError('Bunday nom allaqachon bor', 'Такое название уже есть') : e; });
      liveBus.emit('ariza', { kind: 'data', manager: null, to: [] });
      return { ok: true };
    });
    app.post(`/api/ariza/${table}`, setup('admin'), save(() => null));
    app.put(`/api/ariza/${table}/:id`, setup('admin'), save(intId));
  }
  // браузер присылает уменьшенный PNG: прозрачный фон сохраняется
  app.post('/api/ariza/brands/:id/logo', setup('admin'), h(async (req) => saveLogo(pool, who(req).login, intId(req), await fileOf(req, 1))));
  app.delete('/api/ariza/brands/:id/logo', setup('admin'), h(async (req) => saveLogo(pool, who(req).login, intId(req), null)));

  /* ---------- региональные менеджеры: регионы распределяет руководство заявок, сами люди — в карточках сотрудников ---------- */
  app.get('/api/ariza/managers', allow(...CHIEF), h(async () => {
    const [people, regions, created] = await Promise.all([
      pool.query(`SELECT u.id,u.name,coalesce(u.phone,'') AS phone FROM access a JOIN public.users u ON u.id=a.user_id AND u.active WHERE a.role='manager' ORDER BY lower(u.name)`),
      pool.query('SELECT id,name,user_id AS "managerId" FROM regions WHERE active ORDER BY id'),
      pool.query(`WITH cur AS (SELECT DISTINCT ON (request_id) creator,filial FROM history ORDER BY request_id,day DESC)
        SELECT c.creator,r.id AS "regionId",count(*)::int AS n FROM cur c JOIN filials f ON f.name=c.filial JOIN regions r ON r.id=f.region_id AND r.active WHERE c.creator ILIKE 'менеджер %' GROUP BY 1,2`),
    ]);
    // подсказка: из каких регионов заявки, которые человек сам открыл в DCRM («Менеджер Имя Фамилия»)
    const by = new Map<string, { regionId: number; n: number }[]>();
    for (const c of created.rows) { const k = String(c.creator).replace(/^менеджер\s+/i, '').trim().toLowerCase(); by.set(k, [...(by.get(k) ?? []), c]); }
    return { regions: regions.rows, managers: people.rows.map((p) => {
      const own = by.get(p.name.trim().toLowerCase()) ?? [], total = own.reduce((n, x) => n + x.n, 0), sums = new Map<number, number>();
      for (const x of own) sums.set(x.regionId, (sums.get(x.regionId) ?? 0) + x.n);
      return { ...p, regionIds: regions.rows.filter((r) => r.managerId === p.id).map((r) => r.id), total, shares: [...sums].map(([regionId, n]) => ({ regionId, percent: Math.round((100 * n) / total) })) };
    }) };
  }));
  app.put('/api/ariza/managers/:id', write(...CHIEF), h(async (req) => {
    const id = intId(req), ids = (req.body as any)?.regions;
    if (!Array.isArray(ids) || ids.length > 100 || !ids.every((x: unknown) => Number.isInteger(x) && Number(x) > 0 && Number(x) <= 2147483647)) throw new UserError('Ma’lumot noto‘g‘ri', 'Неверные данные');
    const now = await arizaAccessOf(id), regions = [...new Set(ids as number[])];
    if (now.role !== 'manager') throw new UserError('Topilmadi', 'Не найдено');
    await portalTx(async (c) => {
      const u = (await c.query('SELECT name FROM public.users WHERE id=$1 AND active', [id])).rows[0];
      if (!u || (await c.query('SELECT 1 FROM arizalar.regions WHERE id=ANY($1::int[]) AND active', [regions])).rowCount !== regions.length) throw new UserError('Topilmadi', 'Не найдено');
      await saveArizaAccess(c, id, { ...now, regions }, true);
      const names = (await c.query('SELECT name FROM arizalar.regions WHERE user_id=$1 AND active ORDER BY id', [id])).rows.map((r: any) => r.name).join(', ');
      await c.query('INSERT INTO arizalar.audit(user_login,action,details) VALUES($1,$2,$3)', [who(req).login, 'Menejer', `${u.name}: hududlari ${names || 'yo‘q'}`]);
    });
    await audit(req, 'arizalar_regions', String(id), { before: now.regions, after: regions });
    liveBus.emit('ariza', { kind: 'data', manager: null, to: [] });
    return { ok: true };
  }));

  /* ---------- история изменений: новые сверху, по 100. Имя — нынешнее: записи из дашборда и портала у человека общие ---------- */
  app.get('/api/ariza/audit', allow(...CHIEF), h(async (req) => {
    const f = req.query as any, text = (v: unknown) => (typeof v === 'string' ? v.slice(0, 100).trim() : ''), q = text(f.q).replace(/[\\%_]/g, '\\$&');
    const params = [f.from ? checkDay(String(f.from)) : null, f.to ? checkDay(String(f.to)) : null, text(f.user) || null, text(f.action) || null, q ? `%${q}%` : null];
    const logins = (await pool.query('SELECT user_login AS login, name_of(user_login) AS name FROM (SELECT DISTINCT user_login FROM audit) x')).rows as { login: string; name: string }[];
    const names = new Map(logins.map((x) => [x.login, x.name])), picked = params[2] ? logins.filter((x) => x.name === params[2]).map((x) => x.login) : null;
    const day = `(at AT TIME ZONE 'Asia/Tashkent')::date`, args = [params[0], params[1], picked, params[3], params[4]];
    const where = `($1::date IS NULL OR ${day} >= $1) AND ($2::date IS NULL OR ${day} <= $2) AND ($3::text[] IS NULL OR user_login = ANY($3)) AND ($4::text IS NULL OR action = $4) AND ($5::text IS NULL OR details ILIKE $5)`;
    const [rows, total, actions] = await Promise.all([
      pool.query(`SELECT id,at,user_login AS login,action,details FROM audit WHERE ${where} AND ($6::int IS NULL OR id < $6) ORDER BY id DESC LIMIT 100`, [...args, num(f.before)]),
      pool.query(`SELECT count(*)::int AS n FROM audit WHERE ${where}`, args),
      pool.query('SELECT DISTINCT action AS v FROM audit ORDER BY 1'),
    ]);
    return { rows: rows.rows.map(({ login, ...r }: any) => ({ ...r, by: names.get(login) ?? login })), total: total.rows[0].n, users: [...new Set(names.values())].sort((a, b) => a.localeCompare(b)), actions: actions.rows.map((r) => r.v), today: today() };
  }));

  /* ---------- рейтинг: менеджеры, операторы, отзывы клиентов. Кто что видит — как в дашборде ---------- */
  // места сегодня и накануне: стрелки сравнивают эти два дня
  app.get('/api/ariza/rating', allow(...CHIEF, 'manager'), h(async () => {
    const now = await stats(pool, today(), 0) as any, before = now.day && new Date(Date.parse(`${now.day}T00:00:00Z`) - 864e5).toISOString().slice(0, 10);
    const slim = ({ day, regions, current, trend, speed }: any) => ({ day, regions, current, trend, speed });
    return { now: slim(now), past: slim(before ? await stats(pool, before, 0) : now), speed: (await etaSpeed(pool)).rows, promises: await promiseStats(pool) };
  }));

  const teams = async (): Promise<{ brand: string; name: string }[]> => {
    const names = new Map(accounts().map((b) => [b.brand, b.name])), { rows } = await pool.query('SELECT brand FROM operators UNION SELECT brand FROM pbx_sync');
    return [...new Set([...names.keys(), ...rows.map((r) => r.brand as string)])].map((brand) => ({ brand, name: names.get(brand) ?? brand })).sort((a, b) => a.name.localeCompare(b.name));
  };
  app.get('/api/ariza/operators/stats', allow(...CHIEF, 'operator'), h(async (req) => {
    const { from, to } = req.query as any, ok = (v: unknown) => typeof v === 'string' && /^\d{9,10}$/.test(v);
    if (!ok(from) || !ok(to) || Number(to) < Number(from) || to - from > 400 * 86400) throw new UserError('Davr noto‘g‘ri', 'Неверный период');
    const u = who(req), own: string[] | null = u.role === 'operator' ? await ownBrands(pool, u.id) : null, all = await teams();
    const data = await operatorStats(pool, { from: Number(from), to: Number(to), brands: own as any, userId: u.id });
    // ошибки АТС оператору не показываются
    return { teams: own ? all.filter((x) => own.includes(x.brand)) : all, ...data, errors: own ? {} : await pbxErrors() };
  }));
  app.get('/api/ariza/operators', allow('admin'), h(async () => ({ ...await listOperators(pool), teams: await teams() })));
  const putOperator = (id: (req: FastifyRequest) => number | null) => h(async (req) => {
    const b = (req.body ?? {}) as any, bad = () => new UserError('Ma’lumot noto‘g‘ri', 'Неверные данные');
    const text = (v: unknown, re: RegExp) => { if (typeof v !== 'string' || !re.test(v)) throw bad(); return v; };
    const date = (v: unknown) => (v == null || v === '' ? '' : checkDay(String(v)) as string);
    if (b.userId != null && !(Number.isInteger(b.userId) && b.userId > 0 && b.userId <= 2147483647)) throw bad();
    const row = { brand: text(b.brand, /^[A-Z0-9]{1,40}$/), ext: text(b.ext, /^\d{1,5}$/), name: str(b.name, 80), userId: b.userId ?? null, since: date(b.since), till: date(b.till) };
    await saveOperator(pool, id(req), row);
    await arizaLog(pool, who(req).login, 'Reyting', `Operator: ${row.brand} ${row.ext} — ${row.name}${row.till ? ` (${row.till} gacha)` : ''}`);
    callsChanged();
    return { ok: true };
  });
  app.post('/api/ariza/operators', setup('admin'), putOperator(() => null));
  app.put('/api/ariza/operators/:id', setup('admin'), putOperator(intId));
  app.delete('/api/ariza/operators/:id', setup('admin'), h(async (req) => {
    const r = (await pool.query('DELETE FROM operators WHERE id=$1 RETURNING brand,ext,name', [intId(req)])).rows[0];
    if (!r) throw new UserError('Operator topilmadi', 'Оператор не найден');
    await arizaLog(pool, who(req).login, 'Reyting', `Operator o‘chirildi: ${r.brand} ${r.ext} — ${r.name}`);
    callsChanged();
    return { ok: true };
  }));

  // Отзывы клиентов — руководству и операторам: региональным менеджерам их не показываем.
  app.get('/api/ariza/feedback', allow(...CHIEF, 'operator'), h(async (req) => {
    const { period = 'month', brand = '' } = req.query as any;
    if (typeof brand !== 'string' || !/^[A-Z0-9]{0,40}$/.test(brand)) throw new UserError('Brend noto‘g‘ri', 'Неверный бренд');
    const d = await feedbackStats(pool, { period: String(period), brand });
    const list = Object.entries(TEAM_BRANDS).map(([id, name]) => ({ brand: id, name, points: 0, thanks: 0, advice: 0, ...d.totals.find((x: any) => x.brand === id) }))
      .sort((a, b) => b.points - a.points || b.advice - a.advice || a.name.localeCompare(b.name));
    return { teams: list, rows: d.rows, months: d.months, today: today() };
  }));
  app.post('/api/ariza/feedback', setup('admin'), h(async (req) => {
    const b = (req.body ?? {}) as any;
    if (typeof b.brand !== 'string' || !Object.hasOwn(TEAM_BRANDS, b.brand) || ![1, 2].includes(b.points)) throw new UserError('Ma’lumot noto‘g‘ri', 'Неверные данные');
    await tx(pool, async (c: any) => {
      const saved = await addFeedback(c, { brand: b.brand, points: b.points, day: b.day == null || b.day === '' ? undefined : checkDay(String(b.day)), note: str(b.note, 500) });
      await arizaLog(c, who(req).login, 'Reyting', `Mijoz fikri balli kiritildi: ${b.brand}, ${b.points} ball, ${saved.day}${saved.text ? `, ${saved.text}` : ''}`);
    });
    return { ok: true };
  }));
  app.delete('/api/ariza/feedback/:id', setup('admin'), h(async (req) => {
    await tx(pool, async (c: any) => {
      const r = (await c.query('UPDATE feedback SET removed=true WHERE id=$1 AND NOT removed RETURNING brand,points,body', [intId(req)])).rows[0];
      if (!r) throw new UserError('Topilmadi', 'Не найдено');
      await arizaLog(c, who(req).login, 'Reyting', `Mijoz fikri balli o‘chirildi: ${r.brand}, ${r.points} ball${r.body ? `, ${r.body}` : ''}`);
    });
    return { ok: true };
  }));

  app.get('/api/ariza/parts/summary', allow('admin', 'senior', 'brand'), h(async (req) => {
    const own: number[] | null = await brandsOf(pool, who(req)), { rows } = await partsSummary(pool);
    return { rows: own ? rows.filter((r: any) => own.includes(r.brand_id)) : rows };
  }));
  app.get('/api/ariza/eta/speed', allow(...ETA), h(async () => etaSpeed(pool)));
  const sendLogo = async (req: FastifyRequest, reply: FastifyReply) => {
    const logo: Buffer | undefined = (await pool.query('SELECT logo FROM brands WHERE id=$1', [intId(req)])).rows[0]?.logo;
    if (!logo) return reply.code(404).send({ error: 'not_found' });
    return reply.type('image/png').header('cache-control', 'private, max-age=31536000, immutable').send(logo);
  };
  app.get('/api/ariza/brands/:id/logo', allow(...ETA, 'brand', 'akt'), h(sendLogo));

  /* ---------- загрузка: DCRM сам, файл — вручную ---------- */
  app.get('/api/ariza/imports', allow(...CHIEF), h(async () => {
    const [rows, filials, regions] = await Promise.all([
      pool.query(`SELECT day,at,CASE WHEN user_login='DCRM' THEN 'DCRM' ELSE name_of(user_login) END AS by,total,incoming,closed,written,open FROM imports ORDER BY id DESC LIMIT 30`),
      pool.query('SELECT name,region_id AS "regionId" FROM filials ORDER BY region_id NULLS FIRST,name'),
      pool.query('SELECT id,name FROM regions WHERE active ORDER BY id'),
    ]);
    return { canImport: await canImport(), sync: await syncStatus(), rows: rows.rows, filials: filials.rows, regions: regions.rows };
  }));
  // без apply=1 — предпросмотр: загрузка выполняется целиком и отменяется, поэтому числа те же
  const fileOf = async (req: FastifyRequest, FILE_MB = 50): Promise<Buffer> => {
    const file = await (req as any).file({ limits: { fileSize: FILE_MB * 1024 * 1024 } }).catch(() => undefined);
    const buf: Buffer | null = await file?.toBuffer().catch(() => null) ?? null;
    if (!buf) throw new UserError(`Fayl yuboring (${FILE_MB} MB gacha)`, `Приложите файл (до ${FILE_MB} МБ)`);
    return buf;
  };
  app.post('/api/ariza/import', allow(...CHIEF), h(async (req, reply) => {
    if (!(await canImport())) return reply.code(409).send({ error: 'ariza_import_closed' });
    const buf = await fileOf(req);
    const apply = (req.query as any).apply === '1', r = await importFile(pool, who(req).login, buf, { apply });
    if (apply) announce(r);
    return r;
  }));
  /* ---------- «Отчёт 2026»: файл для презентации, отдельно от заявок. Запись закрыта, пока основной — дашборд: следующая копия её затрёт ---------- */
  app.get('/api/ariza/yearly', allow('admin'), h(async () => yearlyData(pool)));
  app.post('/api/ariza/yearly', setup('admin'), h(async (req) => importYearly(pool, who(req).login, await fileOf(req, 100))));
  app.delete('/api/ariza/yearly', setup('admin'), h(async (req) => clearYearly(pool, who(req).login)));
  /* ---------- карта руководителя: файл загружает администратор, руководитель смотрит без входа по секретной ссылке ---------- */
  // ключ стоит в ссылке после # и приходит заголовком: в адрес запроса и в журналы сервера он не попадает
  const viaLink = { preHandler: async (req: FastifyRequest, reply: FastifyReply) => {
    if (!(await checkLeader(pool, req.headers['x-leader-key']))) return reply.code(401).send({ error: 'ariza_link' });
  } };
  app.get('/api/ariza/leader/view', viaLink, h(async () => leaderData(pool)));
  app.get('/api/ariza/leader/logo/:id', viaLink, h(sendLogo));
  app.get('/api/ariza/leader', allow('admin'), h(async () => ({ ...await leaderData(pool), token: await leaderToken(pool) })));
  app.post('/api/ariza/leader', setup('admin'), h(async (req) => importLeader(pool, who(req).login, await fileOf(req, 100))));
  // ссылка своя у портала и копированием не затирается, поэтому доступна и до полного перехода
  app.post('/api/ariza/leader/link', allow('admin'), h(async (req) => renewLeaderLink(pool, who(req).login)));

  /* ---------- запросы в работе: ещё не заявки ---------- */
  const flag = (v: unknown) => { const s = str(v, 3); if (!['', 'yes', 'no'].includes(s)) throw new UserError('Filtr noto‘g‘ri', 'Неверный фильтр'); return s; };
  // POST: имя или телефон из поиска не должны попасть в адрес и журналы
  app.post('/api/ariza/drafts/list', allow('admin', 'senior'), h(async (req) => {
    const b = (req.body ?? {}) as any, page = Number.isSafeInteger(b.page) && b.page > 0 ? b.page : 0;
    return { ...(await listDrafts(pool, { status: str(b.status, 200), group: str(b.group, 200), brand: str(b.brand, 200), q: str(b.q, 200), converted: flag(b.converted), cancelled: flag(b.cancelled), page })), canImport: await canImport(), sync: await draftStatus() };
  }));
  app.post('/api/ariza/drafts/import', allow('admin', 'senior'), h(async (req, reply) => {
    if (!(await canImport())) return reply.code(409).send({ error: 'ariza_import_closed' });
    return saveDrafts(pool, fromSheet(await fileOf(req)), { user: who(req).login });
  }));
  // новый филиал приходит из DCRM без региона: пока его не выбрали, заявки филиала не видит ни один менеджер
  app.put('/api/ariza/filials', setup('admin'), h(async (req) => {
    const b = (req.body ?? {}) as any, name = str(b.name, 100), region = b.regionId;
    if (!Number.isInteger(region) || region < 1 || region > 2147483647) throw new UserError('Hududni tanlang', 'Выберите регион');
    await tx(pool, async (c: any) => {
      const r = (await c.query('UPDATE filials f SET region_id=r.id FROM regions r WHERE r.id=$1 AND r.active AND f.name=$2 RETURNING r.name', [region, name])).rows[0];
      if (!r) throw new UserError('Topilmadi', 'Не найдено');
      await arizaLog(c, who(req).login, 'Sozlama', `Filial ${name} → ${r.name}`);
    });
    liveBus.emit('ariza', { kind: 'data', manager: null, to: [] });
    return { ok: true };
  }));

  /* ---------- открытые заявки ---------- */
  app.get('/api/ariza/requests', allow(...READERS), h(async (req) => {
    const u = who(req), manager = u.role === 'manager';
    // «Списание» отдаём вместе с открытыми: на экране оно показывается только по фильтру или поиску
    // day — список на прошлый день из «Итогов дня»
    const day = (req.query as any).day, { rows } = await openRequests(pool, day ? checkDay(String(day)) : today(), manager ? await ownRegions(pool, u) : null, null, false, true, await brandsOf(pool, u));
    if (manager) return { rows };
    // кто отвечает за регион: у руководства список собран по менеджерам, телефон — чтобы сразу позвонить
    const chief = CHIEF.includes(u.role), heads = new Map((await pool.query('SELECT r.id,u.id AS "managerId",u.name AS manager,u.phone FROM regions r JOIN public.users u ON u.id=r.user_id AND u.active WHERE r.active')).rows.map((r: any) => [r.id, r]));
    for (const r of rows as any[]) { const m = heads.get(r.region_id); r.managerId = m?.managerId ?? null; r.manager = m?.manager ?? ''; if (chief) r.managerPhone = m?.phone ?? ''; }
    if (!chief) return { rows };
    const etas = await latest(pool, rows.map((r: any) => r.id)), mark = await marker(u);
    return { rows: rows.map((r: any) => ({ ...r, eta: mark(etas.get(r.id), true) })) };
  }));
  app.get('/api/ariza/requests.xlsx', allow(...READERS), h(async (req, reply) => {
    const u = who(req), uz = req.user!.lang === 'uz', t = (ru: string, z: string) => (uz ? z : ru);
    const { q, late, p0, parts, written, region, brandName, status, akt } = req.query as Record<string, string | undefined>;
    const own = u.role === 'manager' ? await ownRegions(pool, u) : null, asked = num(region);
    const all = (await openRequests(pool, today(), asked === null ? own : own ? own.filter((id: number) => id === asked) : [asked], null, false, true, await brandsOf(pool, u))).rows;
    const rows = all.filter((r: any) => (!q || r.id.includes(q)) && (late !== '1' || r.late > 0) && (p0 !== '1' || r.p0) && (parts !== 'no' || !r.parts) && (!brandName || r.brand === brandName) && (!status || r.status === status) && (akt !== 'no' || !r.akt) && (q || r.written === (written === '1')));
    const entry = (i: any) => (i.kind === 'firmware' ? [t('Прошивка', 'Proshivka'), i.url].filter(Boolean).join(': ') : `${i.name} × ${i.qty} (${[t(PART_RU[i.status], (PART_STATUS as any)[i.status]), i.reason].filter(Boolean).join(': ')})`);
    return send(reply, `requests-${today()}.xlsx`, [{ name: t('Заявки', 'Arizalar'),
      head: [['№', 6], [t('Заявка', 'Ariza ID'), 12], ['P0', 6], [t('Статус', 'Status'), 22], [t('Принята', 'Kelgan sana'), 14], [t('Опоздание, дней', 'Kechikdi (kun)'), 14], [t('Регион', 'Hudud'), 18], [t('Филиал', 'Filial'), 22], [t('Бренд', 'Brend'), 12], [t('Техника', 'Texnika turi'), 22], [t('Модель', 'Model'), 22], [t('Описание', 'Tavsif'), 50], [t('Запчасти', 'Zapchast'), 60]],
      rows: rows.map((r: any, i: number) => [i + 1, r.id, r.p0 ? 'P0' : '', r.status, dmy(r.received), Math.max(r.late, 0), r.region_id ? r.region : t('Без региона', 'Hududsiz'), r.filial, r.brand, r.product, r.model, r.description, r.items.map(entry).join('; ')]) }]);
  }));

  /* ---------- запчасти ---------- */
  app.get('/api/ariza/requests/:id/parts', allow('admin', 'senior', 'manager'), h(async (req) => listParts(pool, who(req), reqId(req))));
  app.put('/api/ariza/requests/:id/parts', write('manager'), h(async (req) => {
    const raw = (req.body as any)?.items;
    if (!Array.isArray(raw) || raw.length > 30) throw new UserError('Ma’lumot noto‘g‘ri', 'Неверные данные');
    const items = raw.map((i: any) => {
      if (!i || typeof i !== 'object' || !['part', 'firmware'].includes(i.kind) || !Number.isInteger(i.qty) || i.qty < 1 || i.qty > 999 || (i.id != null && !Number.isInteger(i.id))) throw new UserError('Ma’lumot noto‘g‘ri', 'Неверные данные');
      return { ...(i.id != null ? { id: i.id } : {}), kind: i.kind, qty: i.qty, name: str(i.name, 80), note: str(i.note, 200), url: str(i.url, 500), reason: str(i.reason, 200), status: str(i.status, 20) };
    });
    const { ids, resent } = await saveParts(pool, photos, who(req), reqId(req), items);
    await fixed(resent);
    return { ids };
  }));
  app.post('/api/ariza/parts/:id/photos', write('manager'), h(async (req) => {
    const file = await (req as any).file({ limits: { fileSize: MAX_BYTES + 1 } }).catch(() => undefined);
    const buf = await file?.toBuffer().catch(() => null);
    if (!buf) throw new UserError('Rasm yuboring (1,5 MB gacha)', 'Приложите фото (до 1,5 МБ)');
    const { resent, ...photo } = await addPhoto(pool, photos, who(req), intId(req), buf);
    await fixed(resent);
    return photo;
  }));
  app.delete('/api/ariza/photos/:id', write('manager'), h(async (req) => { await fixed((await removePhoto(pool, photos, who(req), intId(req))).resent); return { ok: true }; }));
  // без входа: ссылку из Excel открывает мастер. Защита — случайное имя (128 бит), списка и поиска нет
  app.get('/api/ariza/foto/:name', async (req, reply) => {
    const buf = await photos.read(String((req.params as any).name));
    if (!buf) return reply.code(404).send({ error: 'not_found' });
    return reply.type('image/jpeg').header('cache-control', 'public, max-age=31536000, immutable').header('x-robots-tag', 'noindex').header('x-content-type-options', 'nosniff').send(buf);
  });
  app.get('/api/ariza/part-names', allow('manager'), h(async () => ({ names: await partNames(pool) })));

  /* ---------- АКТ: не найденные запчасти ---------- */
  const filter = async (req: FastifyRequest) => {
    const q = req.query as Record<string, string | undefined>, u = who(req), rest = q.view === 'rest';   // rest — «Отчёт»: всё, кроме «Не найдена»
    if (rest && !['admin', 'senior'].includes(u.role)) throw new UserError('Ruxsat yo‘q', 'Нет доступа');
    return { from: q.from, to: q.to, region: num(q.region), brand: num(q.brand), status: rest ? q.status ?? '' : 'notfound', kind: rest ? q.kind ?? '' : '', product: q.product ?? '', q: String(q.q ?? '').trim(), noAkt: rest, mark: rest ? '' : q.mark, regions: u.role === 'manager' ? await ownRegions(pool, u) : null, brands: await brandsOf(pool, u) };
  };
  app.get('/api/ariza/akt', allow(...AKT), h(async (req) => report(pool, await filter(req))));
  app.get('/api/ariza/akt.xlsx', allow(...AKT), h(async (req, reply) => {
    const uz = req.user!.lang === 'uz', t = (ru: string, z: string) => (uz ? z : ru);
    const rest = (req.query as any).view === 'rest', { rows } = await report(pool, await filter(req));
    const host = (process.env.PUBLIC_URL || `${req.protocol}://${req.hostname}`).replace(/\/+$/, ''), slots = Array.from({ length: MAX_PHOTOS }, (_, k) => k);
    const region = (r: any) => (r.region_id ? r.region : t('Без региона', 'Hududsiz'));
    const sum = new Map<string, { region: string; name: string; qty: number; requests: Set<string> }>();
    for (const r of rows) {
      if (r.status === 'cancelled' || r.kind === 'firmware') continue;
      const key = `${r.region_id}|${r.name.toLowerCase()}`, s = sum.get(key) ?? { region: region(r), name: r.name, qty: 0, requests: new Set<string>() };
      s.qty += r.qty; s.requests.add(r.request); sum.set(key, s);
    }
    return send(reply, `${rest ? 'report' : 'akt'}-${today()}.xlsx`, [{ name: rest ? t('Отчёт', 'Hisobot') : 'AKT',
      head: [['№', 6], [t('Дата', 'Sana'), 12], [t('Заявка', 'Ariza ID'), 12], [t('Регион', 'Hudud'), 18], [t('Рег. менеджер', 'Region menejer'), 26], [t('Бренд', 'Brend'), 12], [t('Техника', 'Texnika turi'), 18], [t('Модель', 'Model'), 22], [t('Филиал', 'Filial'), 22], [t('Запчасть', 'Zapchast'), 34], [t('Кол-во', 'Soni'), 8], [t('Комментарий', 'Izoh'), 36], [t('Причина', 'Sabab'), 36], ...slots.map((k): [string, number] => [`${t('Фото', 'Rasm')} ${k + 1}`, 16]), [t('Статус АКТ', 'AKT holati'), 16], [t('Причина отмены', 'Bekor sababi'), 36], [t('Статус', 'Holat'), 18], [t('Дата статуса', 'Holat sanasi'), 14], [t('Внёс', 'Kiritgan'), 24], [t('Ссылка на прошивку', 'Proshivka havolasi'), 40]],
      rows: rows.map((r: any, i: number) => [i + 1, dmy(r.day), r.request, region(r), r.manager, r.brand, r.product, r.model, r.filial, r.name, r.kind === 'firmware' ? '' : r.qty, r.note, r.reason, ...slots.map((k) => (r.photos[k] ? { text: t('Открыть', 'Ochish'), hyperlink: `${host}/api/ariza/foto/${r.photos[k]}` } : '')), r.aktStatus ? t(AKT_RU[r.aktStatus], (AKT_STATUS as any)[r.aktStatus]) : '', r.aktReason, r.kind === 'firmware' ? '' : t(PART_RU[r.status], (PART_STATUS as any)[r.status]), r.kind === 'firmware' ? '' : dmy(r.statusDay), r.createdBy, r.url && /^https?:\/\//.test(r.url) ? { text: r.url, hyperlink: r.url } : r.url]) },
      { name: t('Итого', 'Jamlama'), head: [[t('Регион', 'Hudud'), 22], [t('Запчасть', 'Zapchast'), 36], [t('Кол-во', 'Soni'), 10], [t('Заявок', 'Arizalar'), 10]],
        rows: [...sum.values()].sort((a, b) => a.region.localeCompare(b.region) || b.qty - a.qty).map((s) => [s.region, s.name, s.qty, s.requests.size]) }]);
  }));
  app.put('/api/ariza/akt', write('admin', 'akt'), h(async (req) => {
    const b = (req.body ?? {}) as any;
    if (!Array.isArray(b.ids) || !b.ids.length || b.ids.length > 500 || !b.ids.every((x: unknown) => Number.isInteger(x))) throw new UserError('Zapchastni tanlang', 'Выберите запчасти');
    const done = await setAktStatus(pool, who(req), b.ids, str(b.status, 20), str(b.reason, 200)) as any[];
    await aktNotice(done);
    return { changed: done.length };
  }));
  app.post('/api/ariza/akt/seen', allow('manager'), h(async (req) => { if (!(await readOnly())) await aktSeen(pool, who(req)); return { ok: true }; }));
  app.put('/api/ariza/parts/:id', write('manager'), h(async (req) => { const b = (req.body ?? {}) as any; await fixed((await setPartStatus(pool, who(req), intId(req), str(b.status, 20), str(b.reason, 200))).resent); return { ok: true }; }));
  const fixed = async (r: any) => { if (r) await fixedNotice(r); };

  /* ---------- запросы срока ---------- */
  const scope = async (req: FastifyRequest) => { const u = who(req); return { regions: u.role === 'manager' ? await ownRegions(pool, u) : null, by: u.role === 'operator' ? u.id : null, me: u.id, everyone: u.role === 'manager' } as any; };
  const marker = async (u: Who) => {
    const own = u.role === 'manager' ? await ownRegions(pool, u) : null;
    return (eta: any, open: boolean) => (eta ? { ...eta, canComment: open && (u.role !== 'operator' || (eta.askers ?? []).includes(u.id)) && (!own || own.includes(eta.regionId)) } : null);
  };
  const withEta = async (u: Who, rows: any[]) => {
    const etas = await latest(pool, rows.filter((r) => r.open).map((r) => r.id)), mark = await marker(u), opinions = await opinionsOf(pool, rows.filter((r) => !r.open).map((r) => r.id));
    return rows.map((r) => ({ ...r, canRate: ASK.includes(u.role) && canRate(r), opinions: opinions.filter((o) => o.request === r.id), overdue: r.open && isOverdue(r.received), canAsk: ASK.includes(u.role), eta: mark(etas.get(r.id), r.open) }));
  };
  app.get('/api/ariza/requests/:id', allow(...ETA), h(async (req) => (await withEta(who(req), [await estimate(pool, reqId(req))]))[0]));
  /** Окно «Подробнее»: заявка, менеджер, история сроков, все комментарии. Запчасти — тем, кому они видны и в разделе (руководству и менеджеру своего региона). */
  app.get('/api/ariza/requests/:id/details', allow(...ETA), h(async (req) => {
    const u = who(req), id = reqId(req), [row] = await withEta(u, [await estimate(pool, id)]);
    const history = await requestHistory(pool, id, row.closed ?? today());
    const parts = ['admin', 'senior', 'manager'].includes(u.role) ? await listParts(pool, u, id).then((r: any) => r.rows, (e: unknown) => { if (e instanceof UserError) return null; throw e; }) : null;
    return { ...row, ...history, parts };
  }));
  // POST: номер телефона не должен попасть в адрес и журналы
  app.post('/api/ariza/by-phone', allow(...ETA), h(async (req) => { const r = await estimateByPhone(pool, str((req.body as any)?.phone, 40)); return { ...r, rows: await withEta(who(req), r.rows) }; }));

  app.get('/api/ariza/eta', allow(...ETA), h(async (req) => {
    // region — карточки чата этого региона; mine — «Мои запросы» в окне «Заявки»
    const u = who(req), all = await scope(req), region = num((req.query as any).region);
    if (region) all.regions = all.regions ? all.regions.filter((r: number) => r === region) : [region];
    if ((req.query as any).mine) all.by = u.id;
    const mark = await marker(u), lists = await etaLists(pool, all);
    return Object.fromEntries(Object.entries(lists).map(([k, rows]) => [k, (rows as any[]).map((r) => mark(r, r.open))]));
  }));
  /** Для списка чатов: сколько запросов ждёт в каждом регионе и что с моими запросами. */
  app.get('/api/ariza/eta/chats', allow(...ETA), h(async (req) => {
    const u = who(req), { pending, answered } = await etaLists(pool, await scope(req)), rows = [...pending, ...answered] as any[];
    const at = (r: any) => Math.max(...[r.requestedAt, r.answeredAt, r.comments.at(-1)?.at].filter(Boolean).map((x) => new Date(x).getTime()));
    const sum = (list: any[]) => {
      const last = list.reduce((a, b) => (!a || at(b) > at(a) ? b : a), null);
      return { pending: list.filter((r) => r.status === 'pending').length, reply: list.filter((r) => r.turn === 'reply').length, wait: list.filter((r) => r.status === 'pending' || r.turn === 'reply' || isBroken(r)).length, fresh: list.filter((r) => r.unread).length,
        last: last && { request: last.request, status: last.status, date: last.promisedDate, at: new Date(at(last)).toISOString() } };
    };
    // недовольные клиенты ждут ответа в том же чате региона
    const unhappy = u.role === 'operator' ? [] : await waitingOpinions(pool, u.role === 'manager' ? await ownRegions(pool, u) : null);
    const regions = u.role === 'operator' ? [] : [...new Set([...rows, ...unhappy].map((r) => r.regionId).filter(Boolean))].map((id) => {
      const s = sum(rows.filter((r) => r.regionId === id)), bad = unhappy.filter((o) => o.regionId === id), o = bad.at(-1), at = o && new Date(o.at).toISOString();
      return { id, ...s, wait: s.wait + bad.length, last: o && (!s.last || at! > s.last.at) ? { request: o.request, status: 'unhappy', date: null, at } : s.last };
    });
    return { regions, mine: ASK.includes(u.role) ? sum(rows.filter((r) => r.askers.includes(u.id))) : null };
  }));
  app.get('/api/ariza/eta/:id', allow(...ETA), h(async (req) => { const r = await getEta(pool, intId(req), await scope(req)); return (await marker(who(req)))(r, r.open); }));
  app.post('/api/ariza/eta/:id/seen', allow(...ETA), h(async (req) => { if (!(await readOnly())) await seeEta(pool, who(req), intId(req), await scope(req)); return { ok: true }; }));
  app.post('/api/ariza/requests/:id/eta', write(...ASK), h(async (req) => {
    const u = who(req), id = reqId(req), b = (req.body ?? {}) as any, category = str(b.category, 20);
    const made = await requestEta(pool, u, id, category, str(b.note, 200));
    if (!made.again) await askedNotice({ ...made, request: id, category, by: u.name });
    else if (made.notified) await againNotice({ ...made, request: id, category, by: u.name });
    else await changed('eta', made.regionId);
    return { id: made.id, again: !!made.again, notified: !made.again || made.notified, asks: made.asks ?? 1 };
  }));
  /* ---------- мнение клиента о закрытой заявке ---------- */
  app.post('/api/ariza/requests/:id/opinion', write(...ASK), h(async (req, reply) => {
    const u = who(req), id = reqId(req), b = (req.body ?? {}) as any;
    if (typeof b.happy !== 'boolean') return reply.code(400).send({ error: 'invalid' });
    const done = await saveOpinion(pool, u, id, b.happy, str(b.note, 200));
    if (done.alert) await unhappyNotice(done); else await changed('eta', done.regionId);
    return { id: done.id };
  }));
  /** mine — записанные мной; иначе недовольные без ответа: менеджеру — своих регионов, остальным — всех. region — один регион (его чат). */
  app.get('/api/ariza/opinions', allow(...ETA), h(async (req) => {
    const u = who(req), region = num((req.query as any).region);
    if ((req.query as any).mine || u.role === 'operator') return { rows: await myOpinions(pool, u) };
    const own = u.role === 'manager' ? await ownRegions(pool, u) : null;
    return { rows: await waitingOpinions(pool, region ? (own ?? [region]).filter((r: number) => r === region) : own) };
  }));
  app.put('/api/ariza/opinions/:id', write('manager'), h(async (req) => {
    await unhappyAnswered(await answerOpinion(pool, who(req), intId(req), str((req.body as any)?.text, 200)));
    return { ok: true };
  }));
  /** Спросить некого: у филиала нет региона или у региона нет менеджера. Сообщаем администраторам заявок, не чаще раза в REMIND_HOURS. */
  app.post('/api/ariza/requests/:id/no-manager', write(...ASK), h(async (req) => {
    const u = who(req), id = reqId(req), r = await estimate(pool, id);
    if (!r.open) throw new UserError('Ariza yopilgan', 'Заявка закрыта');
    if (r.manager) throw new UserError('Hududning menejeri bor: undan muddat so‘rang', 'У региона есть менеджер: запросите срок у него');
    const admins = await chiefs('admin');
    if (!admins.length) throw new UserError('Arizalar administratori yo‘q', 'Нет администратора заявок');
    await tx(pool, async (c: any) => {
      await c.query('SELECT pg_advisory_xact_lock(6, $1)', [Number(id) % 2147483647]);
      const details = `Ariza ${id}: menejer biriktirilmagan`;
      if ((await c.query(`SELECT 1 FROM audit WHERE action='Menejersiz ariza' AND details=$1 AND at > now() - make_interval(hours => $2)`, [details, REMIND_HOURS])).rows[0]) throw new UserError('Adminga allaqachon yuborilgan', 'Администратору уже сообщили');
      await arizaLog(c, u.login, 'Menejersiz ariza', details);
    });
    await tell(admins, r.region ? '/#/ariza/managers' : '/#/ariza/settings', (t) => ({ title: t(`Заявка ${id}: нет регионального менеджера`, `Ariza ${id}: region menejer biriktirilmagan`),
      body: `${[r.region, r.filial].filter(Boolean).join(', ')} · ${t('сообщает', 'xabar berdi')} ${u.name}` }));
    return { ok: true };
  }));
  app.put('/api/ariza/eta/:id', write('manager'), h(async (req) => {
    const b = (req.body ?? {}) as any, note = str(b.note, 200), date = str(b.date, 10), done = await answerEta(pool, who(req), intId(req), date, note);
    await answeredNotice({ ...done, id: intId(req), date, note });
    await movedNotice([intId(req)]);
    return { ok: true };
  }));
  /** Один срок нескольким заявкам. Правила те же, что для одной; не прошедшие проверку возвращаются с причиной, остальные сохраняются. */
  app.post('/api/ariza/eta/answers', write('manager'), h(async (req, reply) => {
    const b = (req.body ?? {}) as any, note = str(b.note, 200), date = str(b.date, 10), ids = Array.isArray(b.ids) ? [...new Set<number>(b.ids)] : [];
    if (!ids.length || ids.length > 50 || !ids.every((x) => Number.isInteger(x) && x > 0 && x <= 2147483647)) return reply.code(400).send({ error: 'invalid' });
    const done: any[] = [], failed: { id: number; message: string }[] = [];
    for (const id of ids) {
      try { done.push({ ...await answerEta(pool, who(req), id, date, note), id }); }
      catch (e) { if (!(e instanceof UserError)) { if (done.length) await answeredManyNotice(done, date, note); throw e; } failed.push({ id, message: req.user!.lang === 'uz' ? e.message : (e as any).ru }); }
    }
    if (done.length) { await answeredManyNotice(done, date, note); await movedNotice(done.map((x) => x.id)); }
    return { done: done.map((x) => x.id), failed };
  }));
  app.post('/api/ariza/eta/:id/comments', write(...ETA), h(async (req) => {
    const u = who(req), done = await commentEta(pool, u, intId(req), str((req.body as any)?.text, 200));
    await commentNotice({ ...done, id: intId(req), byManager: u.role === 'manager' });
    return { ok: true };
  }));
  /** Напомнить о нескольких: пропущенные (уже ответили, напоминали недавно) возвращаются с причиной. */
  app.post('/api/ariza/eta/reminders', write(...ASK), h(async (req, reply) => {
    const ids = Array.isArray((req.body as any)?.ids) ? [...new Set<number>((req.body as any).ids)] : [];
    if (!ids.length || ids.length > 200 || !ids.every((x) => Number.isInteger(x) && x > 0 && x <= 2147483647)) return reply.code(400).send({ error: 'invalid' });
    const done: any[] = [], failed: { id: number; message: string }[] = [];
    try {
      for (const id of ids) {
        try { done.push({ ...await remindEta(pool, who(req), id), id }); }
        catch (e) { if (!(e instanceof UserError)) throw e; failed.push({ id, message: req.user!.lang === 'uz' ? e.message : (e as any).ru }); }
      }
    } finally { if (done.length) await remindManyNotice(done); }
    return { done: done.map((x) => x.id), failed };
  }));
  app.post('/api/ariza/eta/:id/remind', write(...ASK), h(async (req) => {
    await remindNotice({ ...await remindEta(pool, who(req), intId(req)), id: intId(req) });
    return { ok: true };
  }));
  app.post('/api/ariza/eta/:id/no-reply', write(...ETA), h(async (req) => { const done = await skipEta(pool, who(req), intId(req), await scope(req)); await changed('eta', done.regionId, [who(req).id]); return { ok: true }; }));
}

type Sheet = { name: string; head: [string, number][]; rows: unknown[][] };
async function send(reply: FastifyReply, file: string, sheets: Sheet[]) {
  const wb = new ExcelJS.Workbook();
  for (const s of sheets) {
    const ws = wb.addWorksheet(s.name, { views: [{ state: 'frozen', ySplit: 1 }] });
    ws.columns = s.head.map(([header, width]) => ({ header, width }));
    ws.getRow(1).font = { bold: true };
    for (const r of s.rows) ws.addRow(r);
  }
  return reply.type(XLSX).header('content-disposition', `attachment; filename="${file}"`).send(Buffer.from(await wb.xlsx.writeBuffer()));
}
