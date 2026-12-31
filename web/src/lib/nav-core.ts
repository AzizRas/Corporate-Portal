// Чистая часть навигации (без состояния приложения), чтобы её можно было проверить тестом: ничего не импортирует из state.svelte.ts и не трогает window.
// Здесь: разделы и режим «Управление», персона, правила видимости пунктов, старые адреса (REDIRECTS) и подсветка служебных адресов (ROUTE_ALIASES).
// Сами пункты (подписи, значки, адреса) описаны в реестре ITEMS (nav.ts); правила видимости — здесь, по id пункта.

/** Что открывает адрес «/»: главная; если её закрыли для подразделения — первый доступный раздел из списка. */
export const LANDING_ORDER = ['home', 'chat', 'news', 'inbox', 'library', 'tests', 'help'] as const;
export const pickLanding = (can: (section: string) => boolean): string => LANDING_ORDER.find((s) => can(s)) ?? 'home';

/** Маршрут вида «#/chat/general?x=1» → путь «/chat/general»; пустой маршрут — раздел, который открывает «/». */
export function normPath(route: string, landing: string): string {
  const p = '/' + route.split('?')[0].split('/').filter(Boolean).join('/');
  return p === '/' ? '/' + landing : p;
}

/* ---------- Меню по кругам «я → моя команда → компания» (ТЗ №4, §3) ----------
 * Правило размещения: куда класть новую функцию (применять к каждому новому пункту).
 *   Назначено компанией и проверяет знания или допуск ................ Обучение
 *   Первые дни до допуска на линию ................................... Обучение → Мой старт
 *   Результативность, потенциал, карьера; ведётся с руководителем .... Рост
 *   Настроение, самочувствие, климат (анонимные средние) ............. Компания → Опросы
 *   Взгляд на чужих людей ............................................ Моя команда (своя ветка) или Управление (вся компания)
 *   Дело, которое ждёт моего действия ................................ Главная → Входящие
 *   То, что я попросил у других ...................................... Моя работа → Заявки
 */
export type Persona = 'external' | 'admin' | 'hr' | 'lead' | 'office' | 'newbie' | 'operator';
export interface HubDef { id: string; icon: string; items: string[] }
/** Постоянные разделы; порядок фиксирован. «Заявки клиентов» (ariza) видят только те, у кого есть роль в заявках. Раздел виден, если в нём есть хотя бы одна видимая вкладка. */
export const HUBS: HubDef[] = [
  { id: 'home', icon: 'home', items: ['today', 'inbox'] },
  { id: 'chat', icon: 'chat', items: ['chat'] },
  { id: 'ariza', icon: 'tool', items: ['z_day', 'z_list', 'z_drafts', 'z_eta', 'z_map', 'z_akt', 'z_report', 'z_stats', 'z_rating', 'z_import', 'z_managers', 'z_settings', 'z_audit'] },
  { id: 'team', icon: 'team', items: ['team', 'team_schedule', 'team_newbies', 'team_learning', 'team_growth', 'team_tasks', 'team_hire', 'team_ai'] },
  { id: 'work', icon: 'briefcase', items: ['schedule', 'breaks', 'quality', 'davomat', 'requests', 'pay'] },
  { id: 'learn', icon: 'training', items: ['start', 'courses', 'reference', 'trainer', 'tests', 'library', 'lead_school', 'dept_courses'] },
  { id: 'grow', icon: 'growth', items: ['path', 'goals', 'talks', 'reviews', 'self', 'advisor'] },
  { id: 'company', icon: 'building', items: ['news', 'people', 'kb', 'assist', 'surveys'] },
];
/** Режим «Управление»: отдельная колонка с группами настройки портала и кадровых процессов. */
export const ADMIN_HUBS: HubDef[] = [
  { id: 'm_staff', icon: 'id-card', items: ['a_users', 'a_org', 'a_onboarding', 'a_leaves', 'a_attendance', 'a_offboarding', 'a_analytics', 'a_ariza'] },
  { id: 'm_hire', icon: 'user-plus', items: ['h_vac', 'h_people', 'h_req', 'h_cal', 'h_rep', 'h_cfg'] },
  { id: 'm_talent', icon: 'target', items: ['a_reviews', 'a_reserve', 'a_growth'] },
  { id: 'm_learn', icon: 'training', items: ['a_training', 'a_tests'] },
  { id: 'm_content', icon: 'kb', items: ['a_kb', 'a_wiki', 'a_assist', 'a_questions', 'a_editor', 'a_stickers'] },
  { id: 'm_pay', icon: 'pay', items: ['a_payroll', 'a_requests'] },
  { id: 'm_system', icon: 'gear', items: ['a_access', 'a_security', 'a_ai', 'a_decide', 'a_calls', 'a_usage', 'a_audit'] },
];
/** Утилиты внизу колонки (карточка «Профиль и настройки», «Помощь»), это не разделы. */
export const UTIL: string[] = ['profile', 'settings', 'help'];

/** Раздел, в котором лежит пункт; для утилит — 'util'. */
export const hubOfItem = (itemId: string): string | null =>
  [...HUBS, ...ADMIN_HUBS].find((h) => h.items.includes(itemId))?.id ?? (UTIL.includes(itemId) ? 'util' : null);

export interface HubItem { id: string; label: string; href: string; icon: string; badge?: number }
export interface Hub { id: string; icon: string; items: HubItem[] }
/** Из видимых пунктов (уже отфильтрованных по роли и разделам) собирает разделы; пустые пропускаются, порядок вкладок как в defs. */
/** Группы подпунктов «Заявок клиентов» в боковом меню. */
export const ARIZA_GROUPS: [string, string[]][] = [
  ['zg_requests', ['z_day', 'z_list', 'z_drafts', 'z_eta', 'z_map']], ['zg_parts', ['z_akt', 'z_report']],
  ['zg_analysis', ['z_stats', 'z_rating']], ['zg_manage', ['z_import', 'z_managers', 'z_settings', 'z_audit']],
];

export function buildHubs(visible: HubItem[], defs: HubDef[] = HUBS): Hub[] {
  const byId = new Map(visible.map((i) => [i.id, i]));
  return defs.map((d) => ({ id: d.id, icon: d.icon, items: d.items.map((x) => byId.get(x)).filter((x): x is HubItem => !!x) })).filter((h) => h.items.length);
}
/** В каком разделе открытый сейчас пункт. */
export const hubOfActive = (hubs: Hub[], itemId: string | null | undefined): Hub | null => (itemId ? hubs.find((h) => h.items.some((i) => i.id === itemId)) ?? null : null);

/* ---------- Нижняя панель телефона (ТЗ №4, G1) ----------
 * Панель зависит от персоны: четыре вкладки и «Ещё» (у внешних — сколько есть и «Ещё»). Вкладка — это либо один пункт меню (Чаты, График, Мой старт, Входящие, Люди …),
 * либо целый раздел (Обучение, Команда, Управление): её подсвечивает любой пункт раздела, а ведёт она на первый видимый пункт. */
/** Вкладка панели → пункты меню, которые она покрывает (и подсвечивается на них, и не повторяется в «Ещё»). */
export const TAB_ITEMS: Record<string, string[]> = {
  home: ['today', 'inbox'], chat: ['chat'], schedule: ['schedule'], start: ['start'], inbox: ['inbox'], people: ['people'],
  news: ['news'], kb: ['kb'], help: ['help'], ariza: ['z_day', 'z_list', 'z_drafts', 'z_eta', 'z_map', 'z_akt', 'z_report', 'z_stats', 'z_rating', 'z_import', 'z_managers', 'z_settings', 'z_audit'],
  learn: ['start', 'courses', 'reference', 'trainer', 'tests', 'library', 'lead_school', 'dept_courses'],
  team: ['team', 'team_schedule', 'team_newbies', 'team_learning', 'team_growth', 'team_tasks', 'team_hire', 'team_ai'],
  manage: ADMIN_HUBS.flatMap((h) => h.items),
};
/** Основные вкладки персоны в порядке показа (§3.6). */
const PRIMARY: Record<Persona, string[]> = {
  operator: ['home', 'chat', 'schedule', 'learn'], newbie: ['home', 'chat', 'start', 'schedule'],
  lead: ['home', 'chat', 'team', 'inbox'], hr: ['home', 'chat', 'inbox', 'people'],
  admin: ['home', 'chat', 'inbox', 'manage'], office: ['home', 'chat', 'inbox', 'manage'],
  external: ['chat', 'learn', 'schedule', 'kb'],
};
/** Если основная вкладка закрыта (раздел отключён подразделению или нет роли), на её место встаёт следующий кандидат. Внешним замен нет. */
const FALLBACK = ['people', 'news', 'kb', 'help'];
/** id вкладок нижней панели: 4 видимых + 'more' (у внешних — сколько есть + 'more'). visible(itemId) — виден ли пункт меню.
 *  ariza — у человека есть роль в заявках: «Заявки» встают сразу после «Чатов» (кроме администратора портала: ему нужнее «Управление»). */
export function mobileTabs(p: Persona, visible: (itemId: string) => boolean, ariza = false): string[] {
  const ok = (t: string) => TAB_ITEMS[t].some(visible);
  const list = [...PRIMARY[p], ...(p === 'external' ? [] : FALLBACK)];
  if (ariza && p !== 'external' && p !== 'admin') list.splice(2, 0, 'ariza');
  const out: string[] = [];
  for (const t of list) if (out.length < 4 && !out.includes(t) && ok(t)) out.push(t);
  return [...out, 'more'];
}
/** Куда ведёт вкладка: адрес первого видимого пункта из тех, что она покрывает (у вкладки-раздела — первый пункт раздела); «Ещё» — /more. items — видимые пункты с адресами. */
export function tabHref(tab: string, items: { id: string; href: string }[]): string {
  if (tab === 'more') return '/more';
  const byId = new Map(items.map((i) => [i.id, i.href]));
  const id = (TAB_ITEMS[tab] ?? []).find((x) => byId.has(x));
  return id ? byId.get(id)! : '/home';
}
/** Какая вкладка горит: первая (кроме home), содержащая активный пункт; затем home; иначе more (там и профиль, и всё, чего нет в панели). */
export function activeTab(tabs: string[], item: string | null): string {
  const has = (t: string) => !!item && (TAB_ITEMS[t] ?? []).includes(item);
  return tabs.find((t) => t !== 'home' && has(t)) ?? (tabs.includes('home') && has('home') ? 'home' : 'more');
}
/** Раздел или пункт — id либо объект с id: «Ещё» собирается и из чистых id (тест), и из пунктов меню с подписями (страница). */
type IdLike = string | { id: string };
const idOf = (x: IdLike): string => (typeof x === 'string' ? x : x.id);
/** «Ещё» (G2): для каждого раздела — только те вкладки, которых нет в нижней панели; раздел без таких вкладок пропускается. */
export function moreSections<H extends { id: string; items: IdLike[] }>(hubs: H[], tabs: string[]): H[] {
  const shown = new Set(tabs.flatMap((t) => TAB_ITEMS[t] ?? []));
  return hubs.map((h) => ({ ...h, items: h.items.filter((i) => !shown.has(idOf(i))) }) as H).filter((h) => h.items.length);
}

/* ---------- Пути в текстах справки (E2): сборка без состояния приложения, чтобы её проверял тест ---------- */
/** «Раздел → вкладка»: пустые части и подряд идущие повторы («Чаты → Чаты») отбрасываются. */
export const joinPath = (parts: string[]): string => parts.filter((p, i) => p && p !== parts[i - 1]).join(' → ');
/** Заменяет метки {path:<id пункта>} путём, который вернёт resolve, и берёт его в кавычки-ёлочки (в узбекском за кавычкой идёт окончание: {path:chat}ni → «Chatlar»ni). */
export const fillPathTags = (s: string, resolve: (itemId: string) => string): string => s.replace(/\{path:(\w+)\}/g, (_, id: string) => `«${resolve(id)}»`);

/* ---------- Персона ---------- */
export interface PersonaUser { roles: string[]; external: string[] | null; team_nodes?: number; onboarding?: { active: boolean } | null }
/** Кто перед нами: роли проверяются строго, по собственным ролям (админ не становится «руководителем»). Порядок проверок важен. */
export function personaOf(u: PersonaUser): Persona {
  if (u.external) return 'external';
  if (u.roles.includes('admin')) return 'admin';
  if (u.roles.includes('hr')) return 'hr';
  if ((u.team_nodes ?? 0) > 0) return 'lead';
  if (['recruiter', 'accountant', 'editor'].some((r) => u.roles.includes(r))) return 'office';
  if (u.onboarding?.active) return 'newbie';
  return 'operator';
}

/* ---------- Видимость пунктов ---------- */
/** Что нужно знать о человеке, чтобы решить, виден ли пункт. can — раздел из матрицы доступа; own — собственные роли; any — как has(): админ проходит любую проверку. */
export interface VisCtx {
  can: (section: string) => boolean; own: (...roles: string[]) => boolean; any: (...roles: string[]) => boolean;
  hasTeam: boolean; onboarding: boolean; external: string[] | null; intern: boolean; staff: boolean;
  ariza?: string | null;   // роль в заявках клиентов
  region?: boolean; inReview?: boolean;   // региональный менеджер (роль в заявках) и его участие в цикле 360°
  breaks?: boolean;   // участвует в учёте перерывов или контролирует его
  control?: boolean;   // контролёр перерывов или администратор: ведёт «Посещаемость»
  deptHead?: boolean;   // руководитель отдела (по структуре или роли head)
}
export interface CtxUser extends PersonaUser { employment?: string; is_system?: boolean; dept_head?: boolean; arizalar_role?: string | null; in_review?: boolean; breaks?: string | null }
export function visCtxOf(u: CtxUser, can: (section: string) => boolean): VisCtx {
  const own = (...r: string[]) => r.some((x) => u.roles.includes(x));
  return {
    can, own, any: (...r) => u.roles.includes('admin') || own(...r),
    hasTeam: (u.team_nodes ?? 0) > 0, onboarding: !!u.onboarding?.active, external: u.external, deptHead: !!u.dept_head,
    ariza: u.arizalar_role, region: u.arizalar_role === 'manager', inReview: !!u.in_review, breaks: !!u.breaks, control: u.breaks === 'control',
    intern: u.employment === 'intern',
    // «Моя работа», «Обучение», «Рост» видит каждый, кто не служебная учётная запись (users.is_system). Роль employee для этого не нужна: владелец заходит администратором,
    // и стажёр с одной ролью newbie тоже в штате. Право на заявки и справки на сервере считается тем же признаком (server/src/auth.ts → isStaffUser).
    staff: !u.is_system,
  };
}

/** Роли, которым открыт пункт режима «Управление» (§3.5). Админ проходит любую проверку, поэтому у пунктов «только админ» список пуст. */
export const ADMIN_ROLES: Record<string, string[]> = {
  a_users: [], a_org: [], a_onboarding: [], a_leaves: [], a_attendance: [], a_offboarding: [], a_analytics: [], a_ariza: [],
  h_vac: ['recruiter'], h_people: ['recruiter'], h_req: ['recruiter'], h_cal: ['recruiter'], h_rep: ['recruiter'], h_cfg: [],
  a_reviews: [], a_reserve: [], a_growth: [],
  a_training: ['editor'], a_tests: ['editor'],
  a_kb: ['editor'], a_wiki: ['editor'], a_assist: ['editor'], a_questions: ['editor'], a_editor: ['editor'], a_stickers: [],
  a_payroll: ['accountant'], a_requests: ['accountant'],
  a_access: [], a_security: [], a_ai: [], a_decide: [], a_calls: [], a_usage: [], a_audit: [],
};
/** Роли, с которых начинается режим «Управление»: кнопка входа видна только им (по собственным ролям, не через has()). */
// HR and department heads run recruitment from the regular employee portal.
export const MANAGE_ROLES = ['admin', 'recruiter', 'accountant', 'editor'] as const;
/** Виден ли пункт режима «Управление» человеку с такими ролями. */
export const adminVisible = (id: string, roles: string[]): boolean =>
  id in ADMIN_ROLES && (roles.includes('admin') || ADMIN_ROLES[id].some((r) => roles.includes(r)));
/** Адрес пункта «Управления» (id → адрес по соглашению: a_x → /admin/x, h_* → /hire…). Нужен, чтобы /admin вёл на первую доступную вкладку. */
const HIRE_PATH: Record<string, string> = { h_vac: '', h_people: '/people', h_req: '/req', h_cal: '/cal', h_rep: '/rep', h_cfg: '/cfg' };
export const adminHref = (id: string): string => (id.startsWith('h_') ? '/hire' + (HIRE_PATH[id] ?? '') : '/admin/' + id.slice(2));
/** Первая вкладка режима «Управление», доступная этим ролям (для адреса /admin). */
export const firstAdminHref = (roles: string[]): string | null => {
  const id = ADMIN_HUBS.flatMap((h) => h.items).find((i) => adminVisible(i, roles));
  return id ? adminHref(id) : null;
};

// Внешнему подразделению пункт виден, только если его раздел разрешён узлу (org_nodes.allowed); остальное — нет.
const ext = (c: VisCtx, section: string) => !c.external || c.external.includes(section);
const inner = (c: VisCtx) => !c.external;
// Раздел «растущего» сотрудника: «Рост» открыт всем штатным, кроме новичков до допуска на линию
const grower = (c: VisCtx) => c.staff && !c.onboarding && inner(c);
const ariza = (c: VisCtx, ...roles: string[]) => inner(c) && !!c.ariza && roles.includes(c.ariza);   // те же роли проверяет сервер (modules/arizalar.ts)
const RULES: Record<string, (c: VisCtx) => boolean> = {
  // состав и порядок — как в меню дашборда заявок: у руководства запросы срока внутри «Карты», «Мои заявки» — только у менеджера
  z_day: (c) => ariza(c, 'admin', 'senior', 'supervisor', 'brand'),
  z_list: (c) => ariza(c, 'manager'),
  z_drafts: (c) => ariza(c, 'admin', 'senior'),
  z_eta: (c) => ariza(c, 'operator', 'manager'),
  z_map: (c) => ariza(c, 'admin', 'senior', 'supervisor', 'operator', 'manager', 'brand'),
  z_akt: (c) => ariza(c, 'admin', 'senior', 'manager', 'brand', 'akt'),
  z_report: (c) => ariza(c, 'admin', 'senior'),
  z_stats: (c) => ariza(c, 'admin', 'senior', 'supervisor', 'operator', 'manager'),
  z_rating: (c) => ariza(c, 'admin', 'senior', 'supervisor', 'operator', 'manager'),
  z_import: (c) => ariza(c, 'admin', 'senior', 'supervisor'),
  z_managers: (c) => ariza(c, 'admin', 'senior', 'supervisor'),
  z_settings: (c) => ariza(c, 'admin'),
  z_audit: (c) => ariza(c, 'admin', 'senior', 'supervisor'),
  today: (c) => inner(c) && c.can('home'),
  inbox: (c) => inner(c),
  chat: (c) => c.can('chat') && ext(c, 'chat'),
  team: (c) => inner(c) && c.hasTeam,
  team_schedule: (c) => inner(c) && c.hasTeam,
  team_newbies: (c) => inner(c) && (c.hasTeam || c.own('senior', 'mentor')),     // старший — рекомендует допуск по своему узлу, наставник — видит своих подопечных
  team_learning: (c) => inner(c) && c.hasTeam,
  team_growth: (c) => inner(c) && c.hasTeam,
  team_tasks: (c) => inner(c) && c.hasTeam,
  team_hire: (c) => inner(c) && c.own('hr', 'head', 'admin'),
  team_ai: (c) => inner(c) && c.own('head') && !c.own('admin'),     // у администратора тот же отчёт в «Управление → ИИ»
  schedule: (c) => c.can('schedule') && c.staff && ext(c, 'schedule'),
  breaks: (c) => inner(c) && !!c.breaks,
  quality: (c) => inner(c) && c.staff && (c.any('call_quality') || c.ariza === 'operator'),   // контролёр оценивает, оператор видит свои оценки
  davomat: (c) => inner(c) && (!!c.control || c.hasTeam),   // контролёр вносит, руководитель смотрит свою ветку
  requests: (c) => inner(c) && c.staff,
  pay: (c) => c.can('pay') && !c.intern && inner(c) && c.staff,
  start: (c) => c.onboarding && c.staff && c.can('plan') && ext(c, 'training'),
  courses: (c) => c.can('plan') && c.staff && ext(c, 'training'),
  reference: (c) => c.can('plan') && c.staff && ext(c, 'training'),
  // «Курсы отдела»: конструктор курсов — администратор (все курсы) и руководитель отдела (по структуре или роли head, свои курсы для своей ветки)
  dept_courses: (c) => inner(c) && c.staff && (c.own('admin') || (c.hasTeam && (c.own('head') || !!c.deptHead))),
  trainer: (c) => c.can('trainer') && c.staff && inner(c),
  tests: (c) => c.can('tests') && c.staff && ext(c, 'tests'),
  library: (c) => c.can('library') && c.staff && ext(c, 'library'),
  lead_school: (c) => c.hasTeam && c.staff && inner(c),
  path: (c) => (c.can('path') || c.can('growth')) && grower(c),
  goals: grower,                                                                                     // план на год пишет каждый сотрудник, раздел матрицы не нужен
  talks: (c) => c.can('growth') && grower(c),
  reviews: (c) => (c.can('growth') || (!!c.region && !!c.inReview)) && grower(c),
  self: (c) => grower(c) && (!c.region || c.can('growth')),
  advisor: (c) => c.can('growth') && grower(c),
  news: (c) => c.can('news') && ext(c, 'news'),
  people: (c) => inner(c),
  kb: (c) => c.can('kb') && ext(c, 'kb'),
  assist: (c) => c.can('assist') && inner(c),
  surveys: (c) => inner(c),
  profile: () => true,
  settings: () => true,
  help: (c) => c.can('help'),
};
/** Виден ли пункт меню этому человеку (id — из HUBS, ADMIN_HUBS или UTIL). Неизвестный id не виден. */
export function itemVisible(id: string, c: VisCtx): boolean {
  if (id in ADMIN_ROLES) return inner(c) && c.any(...ADMIN_ROLES[id]);
  return RULES[id]?.(c) ?? false;
}

/* ---------- Какой пункт подсвечен ---------- */
/** Пункт для адреса: сначала служебный псевдоним (alias), затем самый длинный совпавший по началу адрес среди переданных пунктов. */
export function pickActive(path: string, items: { id: string; href: string }[], alias: string | null = null): string | null {
  if (alias && items.some((i) => i.id === alias)) return alias;
  let best: { id: string; len: number } | null = null;
  for (const i of items) if ((path === i.href || path.startsWith(i.href + '/')) && (!best || i.href.length > best.len)) best = { id: i.id, len: i.href.length };
  return best?.id ?? null;
}
/** Адреса, где доступ определяют роли: роутер сверяет их с видимостью пункта и при отказе показывает «Нет доступа». */
export const GATED = ['/team', '/admin', '/hire', '/training/lead', '/inbox', '/requests', '/ariza', '/breaks', '/davomat', '/quality'];
export const isGated = (path: string): boolean => GATED.some((g) => path === g || path.startsWith(g + '/'));
/** Открыт ли адрес этому человеку: пункт меню за адресом должен быть ему виден. items — все пункты реестра (id и адрес), а не только видимые. */
export function pathOpen(path: string, items: { id: string; href: string }[], nav: NavCtx, vis: VisCtx): boolean {
  const id = pickActive(path, items, ROUTE_ALIASES(path, nav));
  // встроенный администратор раздела «Моя работа» не имеет, но критерии звонков меняет он: вход — из «Компьютеров для звонков»
  return !!id && (itemVisible(id, vis) || (id === 'quality' && vis.any('call_quality')));
}

/* ---------- Старые адреса и подсветка служебных адресов ---------- */
export interface NavCtx { persona: Persona; me: number; roles: string[]; hasTeam: boolean; onboarding: boolean; ariza?: string | null }
export function navCtxOf(u: CtxUser & { id: number }): NavCtx {
  return { persona: personaOf(u), me: u.id, roles: u.roles, hasTeam: (u.team_nodes ?? 0) > 0, onboarding: !!u.onboarding?.active, ariza: u.arizalar_role ?? null };
}

/** Старый адрес → новый (с запросом). null — адрес не меняется. path — без «#» и без запроса; query — строка без «?».
 *  Порядок проверок внутри правила — как в таблицах ТЗ №4 (§3.8.Б, §3.8.В), запрос исходного адреса сохраняется, если в новом адресе нет своего.
 *  На старые адреса ссылаются уведомления, push, бот Telegram, закладки и QR: правила не удалять минимум шесть месяцев (до апреля 2027). */
export function REDIRECTS(path: string, query: string, c: NavCtx): string | null {
  const s = path.split('/').filter(Boolean);
  const a = s[0], b = s[1], d = s[2];
  const hr = c.roles.includes('hr'), ed = c.roles.includes('editor'), adm = c.roles.includes('admin'), rec = c.roles.includes('recruiter');
  const to = (url: string): string => (url.includes('?') || !query ? url : `${url}?${query}`);
  const num = (v: string | undefined) => (v && /^\d+$/.test(v) ? Number(v) : null);

  if (!a) return null;
  // за людей без руководителя решает админ; своей команды у него нет, поэтому заявки из уведомлений открываются во «Входящих»
  if (adm && !c.hasTeam && (path === '/team' || (path === '/team/schedule' && new URLSearchParams(query).get('view') === 'leaves'))) return '/inbox';
  if (s.length === 1) {
    switch (a) {
      case 'tasks': return to('/inbox?type=task');
      case 'queue': return to(ed || adm ? '/admin/questions' : c.hasTeam ? '/inbox?type=question' : '/requests');
      case 'structure': return to('/people?view=chart');
      case 'hr': return to(adm ? '/admin/onboarding' : c.hasTeam ? '/team/newbies' : '/home');
      case 'reports': return to(adm ? '/admin/audit' : c.hasTeam ? '/team' : '/home');
      case 'editor': return to(ed || adm ? '/admin/editor' : c.hasTeam ? '/team/learning' : '/home');
      case 'assistant': return to('/training/lead');
      case 'leaves': return to(adm ? '/admin/leaves' : c.hasTeam ? '/team/schedule?view=leaves' : '/requests');
      case 'growth': return to('/path');
      case 'training': return c.onboarding ? null : to('/training/courses');
      case 'admin': { const first = firstAdminHref(c.roles); return first ? to(first) : null; }
      case 'hire': return !(hr || rec || adm) && c.hasTeam ? to('/team/hire') : null;
      default: return null;
    }
  }
  if (a === 'hire') return !(hr || rec || adm) && c.hasTeam ? to('/team/hire') : null;           // /hire/people, /hire/v/5, /hire/a/5 …
  if (a === 'profile' && s.length === 2) return b === 'pay' ? to('/pay') : b === 'docs' ? to('/requests') : null;
  if (a === 'schedule' && b === 'team' && s.length === 2) return to(c.hasTeam ? '/team/schedule' : adm ? '/admin/leaves?view=schedule' : '/schedule');
  if (a === 'team' && b === 'courses' && s.length === 2) return to('/training/dept');   // «Курсы отдела» переехали в «Обучение»
  // карточка стажёра из уведомлений (пульс-опрос, встречи, «отстаёт»): прогресс команды с открытой карточкой
  if (a === 'training' && b === 'team' && s.length === 3 && num(d)) return c.hasTeam || c.roles.includes('senior') || c.roles.includes('mentor') ? `/team/newbies?u=${d}` : adm ? '/admin/onboarding' : '/training';
  if (a === 'training' && b === 'team' && s.length === 2) return to(c.hasTeam || c.roles.includes('senior') || c.roles.includes('mentor') ? '/team/newbies' : adm ? '/admin/onboarding' : '/training');
  if (a === 'tests' && s.length === 2) {
    if (b === 'history') return to('/tests?view=history');
    if (b === 'team') return to(c.hasTeam ? '/team/learning' : ed || adm ? '/admin/tests' : '/tests');
    return null;
  }
  if (a === 'team' && s.length === 2 && num(b) !== null) return to(`/people/${num(b)}`);
  if (a === 'admin' && s.length === 2) return b === 'platform' ? to('/admin/security') : b === 'tour' ? to('/admin/usage') : null;
  if (a === 'growth') {
    if (b === 'survey' && s.length === 2) return to('/growth/reviews');
    if (b === 'reserve' && s.length === 2) return to(adm ? '/admin/reserve' : c.hasTeam ? '/team/growth?view=ready' : '/path');
    if (b === 'talk' && s.length === 3) { const id = num(d); return id === null || id === c.me ? to('/growth/talk') : to(`/team/growth?user=${id}`); }
    if (b === 'person' && s.length === 3) { const id = num(d); return id === null ? null : id === c.me ? to('/path') : to(`/people/${id}?tab=growth`); }
  }
  return null;
}

/** Служебный адрес → id пункта меню для подсветки. null — искать по началу адреса среди пунктов.
 *  extra.testArea — «где показывать» открытого теста (страница теста передаёт его сама): learn → «Проверка знаний», self → «Самопознание», pulse → «Опросы». */
export function ROUTE_ALIASES(path: string, c: NavCtx, extra?: { testArea?: 'learn' | 'self' | 'pulse' }): string | null {
  const s = path.split('/').filter(Boolean);
  const a = s[0], b = s[1];
  // заявки: у руководства запросы срока живут в «Карте», список заявок — в «Обзоре» (ссылки уведомлений остаются прежними)
  if (a === 'ariza' && (!b || b === 'list') && c.ariza !== 'manager') return c.ariza === 'operator' ? 'z_eta' : c.ariza === 'akt' ? 'z_akt' : 'z_day';
  if (a === 'ariza' && !b) return 'z_list';
  if (a === 'ariza' && b === 'eta' && !['operator', 'manager'].includes(c.ariza ?? '')) return 'z_map';
  if (a === 'training' && (b === 'lesson' || b === 'course' || b === 'badges' || b === 'pulse')) return c.onboarding ? 'start' : 'courses';   // урок, страница курса и значки — внутри «Мой старт» или «Курсы»
  if (a === 'training' && b === 'ready') return s.length > 2 && (c.hasTeam || c.roles.includes('senior') || c.roles.includes('mentor')) ? 'team_newbies' : 'start';
  if (a === 'tests' && (b === 'take' || b === 'result')) return extra?.testArea === 'self' ? 'self' : extra?.testArea === 'pulse' ? 'surveys' : 'tests';
  if (a === 'att') return 'schedule';
  if (a === 'people') return 'people';
  if (a === 'kb') return 'kb';
  if (a === 'hire' && b === 'v') return 'h_vac';
  if (a === 'hire' && b === 'a') return 'h_people';
  if (a === 'chat') return 'chat';
  if (a === 'admin' && b === 'assist') return 'a_assist';
  return null;
}
