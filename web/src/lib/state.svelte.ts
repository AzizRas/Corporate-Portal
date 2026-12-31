import { tick } from 'svelte';
import { api } from './api';
import { applyDensity } from './density';

export type Role = 'employee' | 'newbie' | 'senior' | 'mentor' | 'manager' | 'head' | 'hr' | 'recruiter' | 'accountant' | 'editor' | 'break_control' | 'call_quality' | 'admin';
export interface User {
  is_lead?: boolean; team_nodes?: number; dept_head?: boolean;
  /** Роль в заявках (с ролями портала не связана); in_review — регионального менеджера позвали в цикл 360°. */
  arizalar_role?: string | null; in_review?: boolean;
  /** Перерывы: control — видит доску (админ, контролёр), member — отмечает свои. */
  breaks?: 'control' | 'member' | null;
  /** Страница открыта во время перерыва: портал не рисуется, пока сотрудник не вернётся (breaks/Lock.svelte). */
  on_break?: boolean;
  /** Служебная учётная запись (техническая учётка администратора, не человек в штате): ей не показываются «Моя работа», «Обучение», «Рост». */
  is_system?: boolean;
  /** Признак «новичок» (GET /api/me): пока не выдан допуск на линию; day / days_total — день плана «Мой старт». */
  onboarding?: { active: boolean; day: number; days_total: number; cleared: boolean };
  totp_enabled?: boolean; must_setup_2fa?: boolean;
  id: number; name: string; login: string; tab_number: string | null; position: string; position_code: string;
  dept_id: number | null; status: string; birthday: string | null; avatar_v: number; cover_v: number; days_off: number[]; shift_start: string; shift_end: string;
  node_id: number | null; employment: 'intern' | 'staff' | 'retraining' | 'dismissed'; external: string[] | null; acting: boolean; sections?: string[]; dept_code?: string | null; lang: 'ru' | 'uz'; theme: 'system' | 'light' | 'dark'; must_change_password: boolean; roles: Role[];
}

export const app = $state({
  ready: false,
  user: null as User | null,
  consents: [] as string[],
  lang: (localStorage.getItem('lang') as 'ru' | 'uz') || 'ru',
  theme: (localStorage.getItem('theme') as 'system' | 'light' | 'dark') || 'system',
  route: location.hash.slice(1) || '/',
  noAi: false,                               // идёт тест из «Тестов» или библиотеки: окно «Спросить ИИ» скрыто
});

/** Доступен ли раздел по подразделению и роли (список приходит с сервера в /api/me). */
export const can = (section: string) => !app.user?.sections || app.user.sections.includes(section);
/** Руководитель: возглавляет узел структуры (или замещает) — права на команду идут отсюда, а не из ролей. */
export const lead = () => !!app.user?.is_lead;
export const has = (...roles: Role[]) => !!app.user && (app.user.roles.includes('admin') || roles.some((r) => app.user!.roles.includes(r)));
/** Строго по собственным ролям: в отличие от has(), администратор проходит только там, где у него есть сама роль. Для меню и персоны. */
export const hasOwn = (...roles: Role[]) => !!app.user && roles.some((r) => app.user!.roles.includes(r));

/* ---- тема ---- */
const mq = matchMedia('(prefers-color-scheme: light)');
export function applyTheme() {
  const dark = app.theme === 'dark' || (app.theme === 'system' && !mq.matches);
  document.documentElement.dataset.theme = dark ? 'dark' : 'light';
  document.querySelector('meta[name=theme-color]')?.setAttribute('content', dark ? '#1b1a30' : '#ffffff');
}
mq.addEventListener('change', applyTheme);

export async function setTheme(t: 'system' | 'light' | 'dark') {
  app.theme = t;
  try { localStorage.setItem('theme', t); } catch { /* приватный режим */ }
  applyTheme();
  if (app.user) api.patch('/api/me', { theme: t }).catch(() => {});
}
export const toggleTheme = () => setTheme(document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark');

export async function setLang(l: 'ru' | 'uz') {
  app.lang = l;
  document.documentElement.lang = l;
  try { localStorage.setItem('lang', l); } catch { /* ignore */ }
  if (app.user) api.patch('/api/me', { lang: l }).catch(() => {});
}

/* ---- маршрутизация (hash) ---- */
export const colleaguePreview = $state<{ id: number | null }>({ id: null });
export function openColleague(id: number) {
  colleaguePreview.id = id;
}
/* Смена экрана с анимацией (View Transitions), как в Telegram и iOS: другой раздел — содержимое мягко всплывает,
   шаг вглубь (чат на телефоне, карточка кандидата) — въезжает справа, назад — уезжает вправо. Переключение между
   чатами на компьютере и смена только параметров (?message=…) — без анимации, чтобы ничего не мельтешило. */
type Nav = 'section' | 'forward' | 'back';
const parts = (r: string) => r.split('?')[0].split('/').filter(Boolean);
function navKind(from: string, to: string): Nav | null {
  const a = parts(from), b = parts(to);
  if (a.join('/') === b.join('/')) return null;
  if (a[0] !== b[0]) return 'section';
  if (a[0] === 'chat' && !window.matchMedia('(max-width: 880px)').matches) return null;
  return b.length > a.length ? 'forward' : b.length < a.length ? 'back' : null;
}
window.addEventListener('hashchange', () => {
  const next = location.hash.slice(1) || '/', kind = navKind(app.route, next);
  const apply = () => { colleaguePreview.id = null; app.route = next; window.scrollTo(0, 0); };
  const doc = document as Document & { startViewTransition?: (cb: () => Promise<void> | void) => { finished: Promise<void> } };
  if (!kind || !doc.startViewTransition || document.hidden || window.matchMedia('(prefers-reduced-motion: reduce)').matches) { apply(); return; }
  document.documentElement.dataset.nav = kind;
  try {
    doc.startViewTransition(async () => { apply(); await tick(); }).finished.finally(() => { delete document.documentElement.dataset.nav; });
  } catch { delete document.documentElement.dataset.nav; apply(); }
});
/** Переход внутри портала. Ссылки уведомлений бывают «#/…» и «/#/…» (как в push) — обе ведут на одну страницу. */
export const go = (p: string) => { location.hash = p.replace(/^\/?#/, ''); };

/* Смена аккаунта. Уведомления, чаты, обучение, найм и поток событий живут в памяти вкладки, поэтому другой человек
   всегда начинает с чистой страницы: перезагрузка надёжнее, чем вручную чистить каждое хранилище. */
let owner = 0;   // чьи данные загружены в эту вкладку
export async function restart() {
  try { sessionStorage.removeItem('ai-chat'); } catch { /* */ }   // разговор с ИИ — личный
  app.user = null;
  await tick();   // экраны закрылись — их «несохранённые изменения» не остановят перезагрузку
  history.replaceState(null, '', '#/');
  location.reload();
}

export async function loadMe() {
  try {
    const r = await api.get('/api/me');
    if (owner && owner !== r.user.id) return restart();
    owner = r.user.id;
    app.user = r.user; app.consents = r.consents;
    applyDensity(r.user.roles);                 // плотность: выбор человека, а без него — по роли
    // язык и тема из профиля действуют после входа
    if (r.user.lang !== app.lang) { app.lang = r.user.lang; document.documentElement.lang = app.lang; try { localStorage.setItem('lang', app.lang); } catch { /* */ } }
    if (r.user.theme !== app.theme) { app.theme = r.user.theme; try { localStorage.setItem('theme', app.theme); } catch { /* */ } applyTheme(); }
  } catch { app.user = null; }
  app.ready = true;
}

export async function logout() {
  const m = await import('./alerts.svelte').catch(() => null);
  await m?.detach();   // push этого устройства больше не для этого человека
  await api.post('/api/logout').catch(() => {});
  m?.tellTabs(null);
  await restart();
}
