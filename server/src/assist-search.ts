// «Помощник оператора» как источник для «Спросить ИИ»: коды ошибок, сценарии неисправностей, гарантия, сервисные центры.
// Ищет тот же движок, что и на странице помощника (assist-core): опечатки, русский и узбекский вперемешку, понятия («гудит» ≈ «shovqin»).
// Имена и телефоны сотрудников сервисных центров в тексты для модели не попадают: они есть на странице по ссылке.
import { q } from './db.js';
import type { D } from './assist-core/base.js';
import { ZCYR, zNear, zNorm } from './assist-core/codes.js';
import { CONCEPTS, DEVICES, SearchIndex, conceptsIn, type Hit } from './assist-core/search.js';
import { canonTokens, editDistance } from './assist-core/text.js';

export interface AssistDoc { title: string; sub: string; href: string; text: string; code: boolean }
export interface AssistFound { docs: AssistDoc[]; /** код, который назвали, но в таблицах его нет */ missing: string | null; codes: string[] }

let cache: { id: number; ix: SearchIndex } | null = null;
export const activeRelease = async (): Promise<number | null> => (await q('SELECT id FROM assist_releases WHERE active')).rows[0]?.id ?? null;
async function index(): Promise<SearchIndex | null> {
  const id = await activeRelease();
  if (id == null) return null;
  if (cache?.id === id) return cache.ix;
  const D = (await q('SELECT snapshot FROM assist_releases WHERE id=$1', [id])).rows[0]?.snapshot as D | undefined;
  if (!D) return null;
  cache = { id, ix: new SearchIndex({ ...D, ZTAB: D.ZTAB ?? [], ZTIPS: D.ZTIPS ?? {}, SC: D.SC ?? [], SC_EXTRA: D.SC_EXTRA ?? [], MODELS: D.MODELS ?? [] }) };
  return cache.ix;
}

/* ---------------- код ошибки в живой фразе ---------------- */
// «е03», «E-03», «ео3», «э3» (на слух), «у03» (забыли переключить раскладку), «xato 3»
const CTX = /ошиб|ашиб|ощиб|код|kod|xato|hato|хато|error|eror|erro|oshib|дисплей|displey|ekran|экран|табло|горит|мигает|пишет|чиқ|chiq|ko.?rsat|кўрсат/i;
const SOUND: Record<string, string> = { э: 'E', ф: 'F', п: 'P', л: 'L', д: 'D', у: 'U', и: 'I', г: 'H' };
const LAYOUT: Record<string, string> = { у: 'E', а: 'F', з: 'P', д: 'L', в: 'D', р: 'H', г: 'U', с: 'C' };
const NOT_CODE = new Set(['de', 'er', 'he', 'ed', 'pa', 'oe']);      // слова, а не коды, если написаны строчными
const by = (s: string, map: Record<string, string>) => { let out = ''; for (const c of s) { const v = /[a-z]/i.test(c) ? c.toUpperCase() : map[c.toLowerCase()] ?? map[c]; if (!v) return null; out += v; } return out; };

export function codesIn(text: string, known: Set<string>): { codes: string[]; missing: string | null } {
  const has = (z: string) => known.has(zNear(z)), ctx = CTX.test(text), codes = new Set<string>();
  let missing: string | null = null;
  const whole = text.trim().replace(/[?!.]+$/, '');
  for (const m of text.matchAll(/(?<![\p{L}\p{N}])(\p{L}{1,3})([\s\-_.:]{0,2})(\d{1,3})([A-Za-z]?)(?![\p{L}\p{N}])/gu)) {
    const [all, l, sep, d, tail] = m, alone = all === whole;
    if (/\s/.test(sep) && !ctx && !alone) continue;                  // «с 5 января» — не код
    const look = by(l, ZCYR), sound = by(l, { ...SOUND, ...ZCYR }), keys = /\s/.test(sep) ? null : by(l, LAYOUT);
    const found = [look, look ? null : sound, look && has(zNorm(look + d + tail)) ? null : keys].filter((x): x is string => !!x).map((x) => zNorm(x + d + tail)).filter(has);
    if (found.length) found.forEach((z) => codes.add(z));
    else if ((ctx || alone) && l.length <= 2 && !/\s/.test(sep)) missing ??= zNorm((look ?? sound ?? '') + d + tail) || null;
  }
  for (const w of text.split(/[^\p{L}]+/u)) {
    if (!/^(?:[A-Za-z]{2,3}|[А-Я]{2,3})$/.test(w) || !(ctx || w === whole)) continue;
    if (w !== w.toUpperCase() && NOT_CODE.has(w.toLowerCase())) continue;
    const z = by(w, ZCYR); if (z && has(zNorm(z))) codes.add(zNorm(z));
  }
  if (!codes.size && !missing) {                                       // назвали только цифру: «ошибка 3» — чаще всего это E3
    const n = /(?:ошибк\p{L}*|код\p{L}*|xato\p{L}*|kod\p{L}*|хато\p{L}*|error)\s*[:№#-]?\s*(\d{1,2})(?![\p{L}\p{N}]|\s*(?:раз|дн|мин|ta\b|marta|kun|min))/iu.exec(text)?.[1];
    if (n && has(`E${n}`)) codes.add(`E${n}`);
  }
  return { codes: [...codes].slice(0, 3), missing: codes.size ? null : missing };
}

/* ---------------- опечатки в словах-понятиях: «кандиционер», «стералка», «халадилник» ---------------- */
// гласные на слух путают чаще всего: «кандисанер», «халадилник»; сравниваем без разницы о/а и е/и
const fold = (s: string) => s.replace(/o/g, 'a').replace(/e/g, 'i');
const SINGLE: [string, string, string][] = Object.entries(CONCEPTS).flatMap(([id, list]) => list.map((p) => [id, canonTokens(p), p] as const).filter(([, t]) => t.length === 1 && t[0].length >= 4).map(([i, t, p]) => [i, fold(t[0]), p] as [string, string, string]));
export function mend(text: string): string {
  const add: string[] = [];
  for (const raw of new Set(canonTokens(text))) {
    if (raw.length < 5 || conceptsIn([raw]).length) continue;
    const t = fold(raw);
    let best: string | null = null, bd = t.length >= 8 ? 3 : 2;      // допускаем 1 опечатку, в длинных словах 2
    for (const [, w, p] of SINGLE) { if (w[0] !== t[0]) continue; const e = editDistance(t, w, 2); if (e < bd) { bd = e; best = p; } }
    if (best) add.push(best);
  }
  return add.length ? `${text} ${add.join(' ')}` : text;
}

/* ---------------- тексты для модели ---------------- */
const TYPE: Record<string, string> = { wm: '~washer', ac: '~ac' };
const cut = (s: string, n: number) => (s.length > n ? `${s.slice(0, n)}…` : s);
function treeText(o: any, max: number) {
  const L: string[] = [];
  for (const [id, n] of Object.entries<any>(o?.nodes ?? {})) {
    if (n.q) L.push(`(${id}) Спросить: ${n.q}${n.hint ? ` [${n.hint}]` : ''} ${(n.opts ?? []).map((x: any) => `«${x.l}» → (${x.to})`).join('; ')}`);
    if (n.out) L.push(`(${id}) Итог: ${n.out.title}. ${(n.out.do ?? []).join('; ')}${n.out.warn ? `. Важно: ${n.out.warn}` : ''}${n.out.say ? `. Сказать клиенту: ${n.out.say}` : ''}`);
  }
  return cut(L.join('\n'), max);
}
function brandText(b: any, D: D) {
  const cats = Object.entries<any>(b.cats ?? {}).map(([k, c]) => `${D.CATNAMES?.[k] ?? k}: ${c.t}`).join('; ');
  const exc = [...(b.official ? D.EXC_7TECH ?? [] : []), ...(D.UNIVERSAL_EXC ?? [])].join('; ');
  return `Гарантия ${b.n}: ${b.base}. ${b.note ?? ''}${cats ? ` По видам техники: ${cats}.` : ''}\nНе покрывается: ${exc}.\nДокументы: ${(D.DOCS ?? []).join('; ')}.`;
}
function codeDoc(t: any, e: any, D: D, lang: string): AssistDoc {
  const tip = D.ZTIPS[e.t], code = e.show || e.c, [n, on] = String(e.b ?? '').split('|');
  const kind = tip?.k === 'info' || tip?.k === 'wait' ? 'не поломка, мастер не нужен' : tip?.k === 'self' || tip?.k === 'reset' ? 'клиент может попробовать сам' : 'нужен мастер';
  return {
    code: true, title: `${code} — ${e.n}`, sub: t.title, href: `#/assist/codes/${t.id}/${encodeURIComponent(e.c)}`,
    text: [`Код ${code}. Техника (Ziffler / Immer): ${t.title}. Значение: ${e.n}. Кто решает: ${kind}.`, e.b ? `Мигает: ${n}${on ? ` (${on})` : ''}.` : '', e.h ?? '', e.note ?? '',
      tip ? `Совет клиенту: ${lang === 'uz' ? tip.uz || tip.ru : tip.ru}\nДальше: ${tip.next}${tip.safe ? '\nОпасно: сначала безопасность, отключить от сети.' : ''}` : ''].filter(Boolean).join('\n'),
  };
}
function docOf(h: Hit, D: D): AssistDoc | null {
  const [kind, a, b] = h.id.split(':'), base = { code: false, title: h.title, sub: h.sub ?? '', href: `#/assist/${h.to}` };
  switch (kind) {
    case 'sym': {
      const app = D.DATA.find((x: any) => x.id === a), s = app?.symptoms.find((x: any) => x.id === b);
      if (!s) return null;
      const [ga, gb] = String(s.go ?? '').split(/[:/]/), src = s.nodes ? s : ga === 'flow' ? D.FLOWS?.find((x: any) => x.id === gb) : ga === 'safe' ? D.SAFE?.[gb] : D.DATA.find((x: any) => x.id === ga)?.symptoms.find((x: any) => x.id === gb);
      const body = src?.nodes ? treeText(src, 1900) : src?.do ? `${src.title}. ${src.do.join('; ')}` : '';
      return body ? { ...base, text: `${app.name}: ${s.name}\n${body}` } : null;
    }
    case 'flow': { const f = D.FLOWS.find((x: any) => x.id === a); return f && { ...base, text: `Сценарий звонка: ${f.name}. ${f.h ?? ''}\n${treeText(f, 1900)}` }; }
    case 'safe': { const s = D.SAFE[a]; return s && { ...base, text: `ОПАСНО. ${s.title}. ${(s.do ?? []).join('; ')}${s.say ? `. Сказать клиенту: ${s.say}` : ''}` }; }
    case 'sc': { const s = D.SC.find((x: any) => x.id === a); return s && { ...base, sub: '', text: `Сервисный центр 7TECH, ${s.reg}. Адрес: ${(s.addrs ?? []).map((x: any) => `${x.a}${x.m ? ` (ориентир ${x.m})` : ''}`).join('; ') || 'не указан'}. Телефон и мастер — на странице по ссылке.` }; }
    case 'close': { const c = D.CLOSE.find((x: any) => x.id === a); return c && { ...base, text: `Причина закрытия сделки «${c.lr}»: ${c.when} В поле «причина отказа»: ${c.txt}` }; }
    case 'shop': return { ...base, title: 'Магазины и шоурумы', sub: '', href: '#/assist/p/shops', text: `Магазины: ${(D.SHOPS ?? []).map((s: any) => `${s.n}, ${s.city}, ${s.addr}`).join('; ')}` };
    case 'brand': { const x = D.BRANDS.find((v: any) => v.id === a); return x && { ...base, title: `Гарантия ${x.n}`, sub: '', text: brandText(x, D) }; }
    default: return null;      // страницы и готовые фразы сами по себе ответа не содержат
  }
}

/** Подсказку поиску пишет модель: код, которого человек не называл, из неё убираем. Исключение — код, сказанный словами («е ноль три»). */
const SPOKEN = /ноль|нуль|один|два|три|четыре|пять|шесть|семь|восемь|девять|десять|(?<![\p{L}])(?:nol|bir|ikki|uch|to.?rt|besh|olti|yetti|sakkiz|to.?qqiz|o.?n)(?![\p{L}])/iu;
export function trustFind(text: string, find: string) {
  if (!find || SPOKEN.test(text)) return find;
  const nums = new Set((text.replace(/(?<=\p{L})[oо](?=\d)/giu, '0').match(/\d+/g) ?? []).map(Number));
  return find.replace(/(?<![\p{L}\p{N}])[a-zа-я]{1,3}[\s-]?(\d{1,3})[a-z]?(?![\p{L}\p{N}])/giu, (m, d) => (nums.has(Number(d)) ? m : '')).replace(/\s+/g, ' ').trim();
}

/** Что есть в помощнике по вопросу. find — тот же вопрос без опечаток, словами для поиска (его готовит модель, разбирая фразу). */
export async function searchAssist(text: string, lang: string, hint = ''): Promise<AssistFound> {
  const find = trustFind(text, hint);
  const none: AssistFound = { docs: [], missing: null, codes: [] }, ix = await index();
  if (!ix) return none;
  const D = ix.D, known = new Set([...ix.codes.all].map(zNear)), full = mend(find ? `${text} ${find}` : text);
  let { codes, missing } = codesIn(text, known);
  if (!codes.length && find) { const f = codesIn(find, known); codes = f.codes; missing ??= f.missing; }
  const devOf = (s: string) => conceptsIn(canonTokens(mend(s))).filter((c) => DEVICES.has(c));
  const devices = devOf(text), likely = devOf(find), out: AssistDoc[] = [];
  if (codes.length) {
    const series = ix.codes.detect(text), tabs = (D.ZTAB as any[]).filter((t) => (series.length ? series.includes(t.id) : !devices.length || devices.includes(TYPE[t.type])));
    const rows = codes.flatMap((c) => { const f = tabs.length ? ix.codes.find(tabs.map((t) => t.id), c) : { exact: [], near: [] }; return [...f.exact, ...f.near]; });
    if (!devices.length) rows.sort((x, y) => Number(likely.includes(TYPE[y.t.type])) - Number(likely.includes(TYPE[x.t.type])));      // технику человек не назвал: догадка меняет порядок, но ничего не прячет
    out.push(...rows.slice(0, 14).map(({ t, e }) => codeDoc(t, e, D, lang)));
    if (!rows.length) missing = codes[0];                              // код есть, но у другой техники
  }
  const seen = new Set(out.map((x) => x.href)), add = (d: AssistDoc | null | undefined) => { if (d && !seen.has(d.href)) { seen.add(d.href); out.push(d); } };
  const wants = conceptsIn(canonTokens(full)), low = canonTokens(full);
  const brands = (D.BRANDS ?? []).filter((b: any) => canonTokens(b.n).every((w) => low.includes(w)));
  if (wants.includes('~warranty')) for (const b of brands.length ? brands : (D.BRANDS ?? []).filter((x: any) => x.official)) add(docOf({ id: `brand:${b.id}`, kind: 'brand', title: b.n, to: `p/warranty#${b.id}`, score: 0 }, D));
  if (wants.includes('~shop') && D.SHOPS?.length) add(docOf({ id: 'shop:', kind: 'shop', title: '', to: '', score: 0 }, D));
  const hits = ix.search(full).hits.filter((h) => h.kind !== 'zset' && !(h.kind === 'code' && codes.length)), top = hits[0]?.score ?? 0;
  let n = 0;
  for (const h of hits) {
    if (n >= (codes.length && out.length ? 1 : 4) || h.score < top * 0.4) break;
    if (codes.length && out.length && h.kind !== 'sym') continue;
    const before = out.length;
    if (h.kind === 'code') { const [, tid, ...c] = h.id.split(':'), t = ix.codes.byId(tid), e = t?.codes.find((x: any) => x.c === c.join(':')); if (e) add(codeDoc(t, e, D, lang)); } else add(docOf(h, D));
    if (out.length > before) n++;
  }
  // «клиент хочет купить халадильник»: о поломках речи нет, но название техники вытесняет сценарий звонка
  const flow = hits.find((h) => h.kind === 'flow');
  if (!codes.length && flow && flow.score >= top * 0.2) add(docOf(flow, D));
  return { docs: out, missing, codes };
}
export type { Hit };
