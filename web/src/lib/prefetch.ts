// Предзагрузка разделов по намерению, как у быстрых SPA: навели курсор на ссылку меню (или сфокусировали её с клавиатуры) —
// код страницы начинает грузиться, и к щелчку он уже в кэше браузера: страница открывается без «крутилки».
// После первого экрана в свободное время подгружается самый частый раздел — «Чаты». Режим экономии трафика это отключает.
// Пути те же, что в Router.svelte: сборщик кладёт каждую страницу в один файл, повторный import() берёт его из кэша.
type Load = () => Promise<unknown>;
const P: Record<string, Load> = {
  chat: () => import('../chat/Chat.svelte'),
  inbox: () => import('../team/Tasks.svelte'),
  requests: () => import('../pages/HrRequests.svelte'),
  news: () => import('../news/News.svelte'),
  schedule: () => import('../pages/Schedule.svelte'),
  training: () => import('../training/Training.svelte'),
  'training/lead': () => import('../ai/Assistant.svelte'),
  tests: () => import('../tests/Tests.svelte'),
  surveys: () => import('../tests/Tests.svelte'),
  library: () => import('../library/Library.svelte'),
  path: () => import('../pages/Path.svelte'),
  pay: () => import('../pages/Profile.svelte'),
  profile: () => import('../pages/Profile.svelte'),
  help: () => import('../pages/Help.svelte'),
  att: () => import('../pages/Attendance.svelte'),
  kb: () => import('../pages/Kb.svelte'),
  growth: () => import('../growth/Growth.svelte'),
  'growth/goals': () => import('../growth/Goals.svelte'),
  'growth/self': () => import('../tests/Tests.svelte'),
  hire: () => import('../hire/Hire.svelte'),
  assist: () => import('../assist/Assist.svelte'),
  more: () => import('../pages/More.svelte'),
  people: () => import('../pages/Colleague.svelte'),
  team: () => import('../pages/Team.svelte'),
  'team/schedule': () => import('../pages/Schedule.svelte'),
  'team/newbies': () => import('../training/Team.svelte'),
  'team/learning': () => import('../tests/TestTeam.svelte'),
  'team/growth': () => import('../growth/Reserve.svelte'),
  'team/tasks': () => import('../team/Tasks.svelte'),
  'team/hire': () => import('../hire/Hire.svelte'),
  admin: () => import('../admin/Admin.svelte'),
  'admin/org': () => import('../org/Structure.svelte'),
  'admin/onboarding': () => import('../pages/HrHub.svelte'),
  'admin/offboarding': () => import('../pages/HrHub.svelte'),
  'admin/analytics': () => import('../pages/HrHub.svelte'),
};
const done = new Set<string>();
const saveData = () => !!(navigator as Navigator & { connection?: { saveData?: boolean } }).connection?.saveData;

/** Загрузить код раздела по адресу вида «/team/schedule?…» (один раз). */
export function prefetchRoute(href: string) {
  const parts = href.replace(/^#/, '').split('?')[0].split('/').filter(Boolean);
  const key = [parts.slice(0, 2).join('/'), parts[0] ?? ''].find((k) => k && P[k]);
  if (!key || done.has(key)) return;
  done.add(key);
  P[key]().catch(() => done.delete(key));
}

export function startPrefetch() {
  let t: ReturnType<typeof setTimeout> | undefined;
  const intent = (e: Event) => {
    const a = (e.target as Element | null)?.closest?.('a[href^="#/"]');
    if (!a) return;
    clearTimeout(t);
    t = setTimeout(() => prefetchRoute(a.getAttribute('href')!), 60);   // мимолётное касание курсором не грузит
  };
  document.addEventListener('pointerover', intent, { passive: true });
  document.addEventListener('focusin', intent);
  document.addEventListener('touchstart', intent, { passive: true });
  if (saveData()) return;
  const idle = (fn: () => void) => ('requestIdleCallback' in window ? (window as any).requestIdleCallback(fn, { timeout: 5000 }) : setTimeout(fn, 3000));
  setTimeout(() => idle(() => prefetchRoute('/chat')), 2500);
}
