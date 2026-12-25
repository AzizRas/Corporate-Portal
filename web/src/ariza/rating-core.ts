// Рейтинг: правила дашборда (public/rank.js, rating.js, operators.js, match.js) — места и зоны менеджеров, таблица операторов, соревнование брендов.
import { managerStats, MIN_REQUESTS, ranked, regionStats } from './map-core';

/* ---------- менеджеры ---------- */
/** Зоны по медиане закрытия, в днях. Граница не по месту: если все работают быстро, красная зона пуста. */
export const ZONES = { good: 4, mid: 6 };
type Stat = ReturnType<typeof managerStats>[number];
export interface Placed extends Stat { place: number; zone: 'good' | 'mid' | 'bad' }
/** От лучшего к худшему; у кого новых заявок нет (days: null) — в конце и в красной зоне. */
export function zones(items: Stat[]): Placed[] {
  const stuck = items.filter((s) => s.handled >= MIN_REQUESTS && s.days === null);
  return [...ranked(items), ...stuck].map((s, i) => ({ ...s, place: i + 1, zone: s.days === null || s.days > ZONES.mid ? 'bad' : s.days > ZONES.good ? 'mid' : 'good' }));
}
export const nameKey = (name: string) => name.trim().toLowerCase();
export const ranking = (data: any) => zones(managerStats(regionStats(data, 0)));
export interface BoardRow extends Placed { key: string; was: number; move: number; managerId: number; photo: number }
/** now — последний день, past — накануне. move: на сколько мест поднялся (+) или опустился (−); новичок — 0. */
export function board(now: any, past: any): BoardRow[] {
  const meta = new Map<string, any>(now.regions.filter((r: any) => r.manager).map((r: any) => [nameKey(r.manager), r]));
  const was = new Map(ranking(past).map((m) => [nameKey(m.name), m.place]));
  return ranking(now).map((m) => { const key = nameKey(m.name), old = was.get(key) ?? m.place, r = meta.get(key); return { ...m, key, was: old, move: old - m.place, managerId: r.managerId, photo: r.photo }; });
}
/** Прежний порядок строк: с него начинается перестановка. */
export const before = <T extends { key: string; place: number }>(rows: T[], was: Map<string, number>): T[] => { const at = (r: T) => was.get(r.key) ?? r.place; return [...rows].sort((a, b) => at(a) - at(b) || a.place - b.place); };

/* ---------- отзывы клиентов ---------- */
export const TEAM_BRANDS: Record<string, string> = { ZIFFLER: 'Ziffler', '7TECH': '7Tech', IMMER: 'Immer', RULLS: 'Rulls' };
export type Side = 'A' | 'B';
export const SIDES: Record<Side, string[]> = { A: ['ZIFFLER', '7TECH'], B: ['IMMER', 'RULLS'] };
type Points = { brand: string; points: number };
/** Бренд вне команд не считается. */
export function sideScore(rows: Points[]): Record<Side, number> {
  const sum = (brands: string[]) => rows.reduce((n, r) => n + (brands.includes(r.brand) ? r.points : 0), 0);
  return { A: sum(SIDES.A), B: sum(SIDES.B) };
}
/** Итоги законченных месяцев и сколько из них выиграно; ничья не записывается никому. */
export function matchHistory(months: (Points & { month: string })[], current: string) {
  const list = [...new Set(months.map((r) => r.month))].filter((m) => m < current).sort().reverse()
    .map((month) => ({ month, ...sideScore(months.filter((r) => r.month === month)) })).filter((m) => m.A || m.B);
  return { list, wins: { A: list.filter((m) => m.A > m.B).length, B: list.filter((m) => m.B > m.A).length } };
}

/* ---------- операторы ---------- */
const DAY = 864e5, SHIFT = 5 * 36e5;   // Ташкент: UTC+5 без летнего времени, где бы ни был открыт браузер
const midnight = (at: number) => Math.floor((at + SHIFT) / DAY) * DAY - SHIFT;
export const lastSecond = (at: number) => midnight(at) + DAY - 1000;
const monthStart = (at: number) => Date.parse(`${new Date(at + SHIFT).toISOString().slice(0, 7)}-01T00:00:00+05:00`);
export type Quick = 'today' | 'yesterday' | 'hour' | 'd7' | 'd30' | 'month' | 'prev';
export const QUICK: Record<Quick, (now?: number) => [number, number]> = {
  today: (n = Date.now()) => [midnight(n), lastSecond(n)],
  yesterday: (n = Date.now()) => [midnight(n - DAY), lastSecond(n - DAY)],
  hour: (n = Date.now()) => [n - 36e5, n],
  d7: (n = Date.now()) => [midnight(n - 6 * DAY), lastSecond(n)],
  d30: (n = Date.now()) => [midnight(n - 29 * DAY), lastSecond(n)],
  month: (n = Date.now()) => [monthStart(n), lastSecond(n)],
  prev: (n = Date.now()) => [monthStart(monthStart(n) - DAY), monthStart(n) - 1000],
};
/** «Расширить»: вдвое шире, не дальше конца сегодняшнего дня и не длиннее 400 дней. */
export const widen = ([from, to]: [number, number], now = Date.now()): [number, number] => { const len = to - from + 1000; return [Math.max(from - len / 2, to - 399 * DAY), Math.min(to + len / 2, lastSecond(now))]; };
export const localTime = (at: number) => new Date(at + SHIFT).toISOString().slice(0, 19);
/** Точный период из полей; null — «С» позже «По» или больше 400 дней. */
export function exact(from: string, to: string): [number, number] | null {
  const a = Date.parse(`${from}:00+05:00`), b = Date.parse(`${to}:59+05:00`);
  return a < b && b - a < 400 * DAY ? [a, b] : null;
}
export const clock = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;

export interface OpRow { id: number; brand: string; ext: string; name: string; me: boolean; total: number; talked: number; answered: number; dialed: number; secs: number }
export interface OpPlaced extends OpRow { place: number; team: string; avg: number; move: number }
export type SortKey = 'place' | 'name' | 'team' | 'talked' | 'answered' | 'secs' | 'avg';
/** Место считается внутри выбранной команды; фильтр по оператору и сортировка его не меняют. places — места прошлого обновления. */
export function placeOps(rows: OpRow[], team: string, teamName: (b: string) => string, scope: string, places: Map<string, number>) {
  const next = new Map<string, number>();
  const list: OpPlaced[] = rows.filter((r) => !team || r.brand === team).sort((a, b) => b.talked - a.talked || b.secs - a.secs || a.name.localeCompare(b.name)).map((r, i) => {
    const key = `${scope}|${team}|${r.id}`, place = i + 1;
    next.set(key, place);
    return { ...r, place, team: teamName(r.brand), avg: r.talked ? r.secs / r.talked : 0, move: places.has(key) ? places.get(key)! - place : 0 };
  });
  return { list, places: next };
}
export const sortOps = (list: OpPlaced[], key: SortKey, dir: number) => [...list].sort((a, b) => { const x = a[key], y = b[key]; return dir * (typeof x === 'string' ? x.localeCompare(y as string) : x - (y as number)) || a.place - b.place; });
/** Ячейка CSV: Excel не должен принять её за формулу. */
export const csvCell = (v: unknown) => `"${String(v).replace(/^[=+\-@]/, "'$&").replace(/"/g, '""')}"`;

const LATIN = { а: 'a', б: 'b', в: 'v', г: 'g', д: 'd', е: 'e', ё: 'yo', ж: 'j', з: 'z', и: 'i', й: 'y', к: 'k', л: 'l', м: 'm', н: 'n', о: 'o', п: 'p', р: 'r', с: 's', т: 't', у: 'u', ф: 'f', х: 'x', ц: 's', ч: 'ch', ш: 'sh', щ: 'sh', ъ: '', ы: 'i', ь: '', э: 'e', ю: 'yu', я: 'ya', ў: 'o', қ: 'q', ғ: 'g', ҳ: 'h' };
/** Разное написание одного звука (x/h/kh, q/k) сводится к одному. */
const fold = (v: string) => [...v.toLowerCase()].map((c) => (LATIN as Record<string, string>)[c] ?? c).join('').replace(/[^a-z]/g, '').replace(/kh/g, 'h').replace(/x/g, 'h').replace(/q/g, 'k');
const same = (a: string, b: string) => a === b || [`${a}bek`, `${a}jon`].includes(b) || [`${b}bek`, `${b}jon`].includes(a);
export interface Login { id: number; login: string; name: string }
/** Кого предложить к номеру: совпало имя из АТС с частью логина или имени сотрудника. При сомнении (подходят двое или один на двоих) — null. */
export function suggestLogins(rows: { name: string; userId: number | null }[], users: Login[]): (number | null)[] {
  const used = new Set(rows.map((r) => r.userId).filter(Boolean));
  const found = rows.map((r) => {
    const name = fold(r.name);
    if (r.userId || !name) return null;
    const hits = users.filter((u) => !used.has(u.id) && [...u.login.split('.'), ...u.name.split(/\s+/)].some((part) => same(fold(part), name)));
    return hits.length === 1 ? hits[0].id : null;
  });
  return found.map((id) => (id && found.filter((x) => x === id).length === 1 ? id : null));
}
