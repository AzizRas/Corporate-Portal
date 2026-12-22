// Список «Кадры → Учёт сотрудников»: вкладки по статусу, фильтры, поиск и сортировка. Чистый модуль без Svelte — покрыт тестом users-list.test.ts.
export interface Row {
  id: number; name: string; login: string; tab_number: string | null; position: string | null; phone: string | null;
  node_id: number | null; dept_id: number | null; employment: string; is_system: boolean; active: boolean; hired_at: string | null;
  roles: string[]; probation: { ends_on: string; status: string } | null;
}
export interface Node { id: number; parent_id: number | null }

export const TABS = ['active', 'intern', 'probation', 'retraining', 'dismissed', 'system'] as const;
export type Tab = (typeof TABS)[number];
export const SORTS = ['name', 'position', 'node', 'hired'] as const;
export type Sort = (typeof SORTS)[number];
export interface View { tab: Tab; q: string; node: number | null; pos: string; role: string; sort: Sort; desc: boolean }
export const defaultView = (): View => ({ tab: 'active', q: '', node: null, pos: '', role: '', sort: 'name', desc: false });

/** Вкладки пересекаются: стажёр на испытательном сроке виден и в «Работают», и в «Стажёры», и в «Испытательный срок». */
export function inTab(u: Row, tab: Tab): boolean {
  if (tab === 'system') return u.is_system;
  if (u.is_system) return false;
  if (tab === 'dismissed') return !u.active;
  if (!u.active) return false;
  if (tab === 'intern' || tab === 'retraining') return u.employment === tab;
  if (tab === 'probation') return u.probation?.status === 'active' || u.probation?.status === 'extended';
  return true;
}

/* ---- поиск: кириллица и латиница равнозначны, апострофы (o‘, g‘) не важны ---- */
const CYR: Record<string, string> = { а: 'a', б: 'b', в: 'v', г: 'g', д: 'd', е: 'e', ё: 'yo', ж: 'j', з: 'z', и: 'i', й: 'y', к: 'k', л: 'l', м: 'm', н: 'n', о: 'o', п: 'p',
  р: 'r', с: 's', т: 't', у: 'u', ф: 'f', х: 'x', ц: 'ts', ч: 'ch', ш: 'sh', щ: 'sh', ъ: '', ы: 'i', ь: '', э: 'e', ю: 'yu', я: 'ya', ў: 'o', қ: 'q', ғ: 'g', ҳ: 'h' };
/** «Ғуломов Ўткир» и «G‘ulomov O'tkir» → «gulomov otkir». */
export const latin = (s: string) => [...s.toLowerCase()].map((c) => CYR[c] ?? c).join('').replace(/['‘’ʻʼ`´]/g, '').replace(/\s+/g, ' ').trim();
/** Ещё мягче: разные написания одного имени (Abdullaev / Abdullayev, Hasan / Xasan, Qodir / Kodir), «у» вместо «ў» на русской раскладке. */
export const loose = (s: string) => latin(s).replace(/ye/g, 'e').replace(/kh|x/g, 'h').replace(/q/g, 'k').replace(/u/g, 'o');
const digits = (s: string) => s.replace(/\D/g, '');

export function matches(u: Row, q: string): boolean {
  const query = q.trim();
  if (!query) return true;
  // «+998 90 123-45-67», «901234567» — номер целиком, без разбивки на слова
  if (/^[\d\s()+-]+$/.test(query)) {
    const d = digits(query);
    return !!d && (digits(u.phone ?? '').includes(d) || digits(u.tab_number ?? '').includes(d) || u.login.includes(d));
  }
  const text = [u.name, u.login, u.tab_number, u.position].filter(Boolean).join(' ');
  const a = latin(text), b = loose(text);
  return latin(query.replace(/^@/, '')).split(' ').every((w) => a.includes(w) || b.includes(loose(w)));
}

/* ---- фильтры ---- */
/** Узел и всё, что под ним: выбран отдел — видны и его группы. */
export function subtree(nodes: Node[], id: number): Set<number> {
  const out = new Set([id]);
  for (let grew = true; grew;) {
    grew = false;
    for (const n of nodes) if (n.parent_id !== null && out.has(n.parent_id) && !out.has(n.id)) { out.add(n.id); grew = true; }
  }
  return out;
}
export const posKey = (p: string | null) => (p ?? '').toLowerCase().replace(/\s+/g, ' ').trim();
/** Должности, которые есть в списке, как написаны: опечатка видна отдельной строкой. */
export function positionsOf(users: Row[]): { key: string; label: string }[] {
  const m = new Map<string, string>();
  for (const u of users) { const k = posKey(u.position); if (k && !m.has(k)) m.set(k, u.position!.trim()); }
  return [...m].map(([key, label]) => ({ key, label })).sort((a, b) => a.label.localeCompare(b.label, 'ru'));
}
/** Всё, кроме вкладки: по этому списку считаются числа на вкладках, поэтому при поиске видно, где человек нашёлся. */
export function filterRows<T extends Row>(users: T[], v: View, nodes: Node[]): T[] {
  const under = v.node === null ? null : subtree(nodes, v.node);
  return users.filter((u) => (!under || (u.node_id !== null && under.has(u.node_id))) && (!v.pos || posKey(u.position) === v.pos) && (!v.role || u.roles.includes(v.role)) && matches(u, v.q));
}
export const countTabs = (users: Row[]) => Object.fromEntries(TABS.map((t) => [t, users.filter((u) => inTab(u, t)).length])) as Record<Tab, number>;

/** Сортировка; пустые значения всегда в конце, при равенстве — по ФИО. */
export function sortRows<T extends Row>(users: T[], v: Pick<View, 'sort' | 'desc'>, nodeName: (u: T) => string): T[] {
  const key = (u: T) => (v.sort === 'name' ? u.name : v.sort === 'position' ? u.position?.trim() : v.sort === 'node' ? nodeName(u) : u.hired_at) || '';
  const rows = users.map((u) => ({ u, k: key(u) }));
  rows.sort((a, b) => {
    if (!a.k !== !b.k) return a.k ? -1 : 1;
    const c = v.sort === 'hired' ? (a.k < b.k ? -1 : a.k > b.k ? 1 : 0) : a.k.localeCompare(b.k, 'ru', { sensitivity: 'base' });
    return (v.desc ? -c : c) || a.u.name.localeCompare(b.u.name, 'ru');
  });
  return rows.map((x) => x.u);
}

/* ---- адрес страницы: вид можно обновить, вернуть кнопкой «Назад» и переслать ---- */
export function readView(qs: string): View {
  const p = new URLSearchParams(qs), v = defaultView(), node = Number(p.get('node'));
  const tab = p.get('tab') as Tab, sort = p.get('sort') as Sort;
  if (TABS.includes(tab)) v.tab = tab;
  if (SORTS.includes(sort)) v.sort = sort;
  if (Number.isInteger(node) && node > 0) v.node = node;
  v.q = p.get('q') ?? ''; v.pos = p.get('pos') ?? ''; v.role = p.get('role') ?? ''; v.desc = p.get('desc') === '1';
  return v;
}
/** Только отличия от вида по умолчанию: обычный список остаётся с чистым адресом. */
export function writeView(v: View): string {
  const p = new URLSearchParams(), d = defaultView();
  if (v.tab !== d.tab) p.set('tab', v.tab);
  if (v.q.trim()) p.set('q', v.q.trim());
  if (v.node) p.set('node', String(v.node));
  if (v.pos) p.set('pos', v.pos);
  if (v.role) p.set('role', v.role);
  if (v.sort !== d.sort) p.set('sort', v.sort);
  if (v.desc) p.set('desc', '1');
  return p.toString();
}
