// Команды в окне «Спросить ИИ»: «Азизга ёз…», «choyga chiqaman», «открой график». Команду узнают правила, без модели: это бесплатно и сразу.
// Сервер ничего не выполняет, а только готовит карточку; действие делает сам сотрудник кнопкой, обычными запросами портала и со своими правами.
import { CYR, near } from './break-words.js';
import type { HelpTopic } from './help-topics.js';

const MORE: Record<string, string> = { й: 'y', ё: 'yo', ў: 'o' };
/** Слово в одной записи: кириллица и латиница, «x» и «h», «q» и «k», удвоения и апострофы не различаются. */
export const flat = (s: string): string => [...s.toLowerCase().normalize('NFC').replace(/['’‘ʻʼ`]/g, '')].map((c) => MORE[c] ?? CYR[c] ?? c).join('')
  .replace(/x/g, 'h').replace(/q/g, 'k').replace(/(.)\1+/g, '$1').replace(/ye/g, 'e').replace(/([aeou])i/g, '$1y');   // «чой» и «choy»
const set = (s: string) => new Set(s.split(/\s+/).map(flat));

export interface Tok { w: string; at: number; end: number }
export const tokens = (text: string): Tok[] => [...text.matchAll(/[\p{L}\p{N}'’‘ʻʼ`-]+/gu)].map((m) => ({ w: flat(m[0]), at: m.index, end: m.index + m[0].length }));

const ASKS = set('qanday qanaqa qayerda qayerga qachon nega nima nimaga kim qaysi necha nechta qancha kerakmi mumkinmi как что где куда когда почему зачем кто какой какие сколько можно ли');
const WRITE_UZ = set('yoz yozib yozing yozgin yozvor yozmoqchiman yozish yozishim yozaman yozay yubor yuboring yuborib jo‘nat jo‘nating ayt aytib ayting aytgin ёз ёзиб айт');
const WRITE_RU = set('напиши напишите написать отправь отправьте отправить скажи скажите передай передайте сообщи сообщите');
const TAIL = set('kerak lozim edi qo‘y qo‘ying qo‘ygin ber bering bergin yubor yuboring vor iltimos пожалуйста');
const SKIP = set('xabar xabarni sms lichka lichkasiga shaxsiy сообщение письмо в личку личное пожалуйста iltimos хочу мне нужно');
const LEADER = /^(?:rahbar|boshlig|nachalnik|rukovoditel|shef)/;
const MANY = /^(?:hama(?:ga)?$|guruh|grup|kanal|jamoa|vsem$|komand|kolektiv|otdel|bolim|chat)/;
/** «Напиши клиенту», «menga yozib ber», «напиши ответ…» — просьба о тексте, это к ИИ. */
const NOT_PERSON = /^(?:mijoz|klient|pokupatel|haridor|odam|menga$|unga$|sizga$|bizga$|ularga$|bunga$|shunga$|mne$|emu$|ey$|im$|nam$|savol|vopros|ariz|zayavk|shikoyat|jalob|hat|otvet|javob|tekst|matn|tovar|mahsulot|skript|pismo)/;

export interface WriteCmd { kind: 'write'; to: 'person' | 'leader' | 'many'; names: { w: string; i: number }[]; key: number; verb: number; ru: boolean }
export interface BreakCmd { kind: 'break'; pick: 'lunch' | 'tea' | 'prayer' | 'wc' | null }
export interface OpenCmd { kind: 'open' | 'no'; query: string; topic?: string }
export interface OffCmd { kind: 'off'; mode: 'day' | 'vacation' | 'sick' }
export interface AskCmd { kind: 'ask'; ask: 'question' | 'suggestion' }
export type Cmd = WriteCmd | BreakCmd | OpenCmd | OffCmd | AskCmd | { kind: 'task' | 'done' | 'day' };

/* ----- выходной, задачи, вопрос руководству, «что у меня сегодня» ----- */
const CLIENT = /^(?:mijoz|klient|pokupatel|haridor)/, TASK = /^(?:vazifa|topshirik|zadach|porucheni|poruchi)/;
const GIVE = set('ber bering qo‘y qo‘ying tayinla поставь поставьте дай дайте назначь назначьте создай поручи поручите');
const DONE = /^(?:bajardim|bajarildi|bajarib|bajarganman|tugatdim|bitirdim|vipolni[lt]|vipolnen|sdelal|zakonchil|zavershi[lt]|gotova$)/;
const WANT = set('kerak xohlayman bermoqchi so‘ramoqchiman so‘rayman so‘ra olmoqchiman olmoqchi chiqmoqchiman chiqaman olaman olay olsam хочу хотел хотела нужен нужно прошу попроси возьму взять беру дайте дай уйти пойти ухожу иду отпроситься');
const IDEA = /^(?:taklif|goya|predlojeni|ideya|ideyu)/, QUESTION = /^(?:savol|vopros)/, BOSSES = /^(?:rahbar|boshlig|direktor|rukovod|nachalnik|direks)/;
const can = set('можно mumkinmi mumkin');

/** Слова поручения, имена и срок убираем — остаётся название задачи. */
export function taskTitle(text: string, used: number[], cut: { at: number; end: number }[]): string {
  const t = tokens(text), drop = t.map((x, i) => used.includes(i) || TASK.test(x.w) || GIVE.has(x.w) || SKIP.has(x.w)), last = drop.reduce((m, d, i) => (d && i < 8 ? i : m), 0);
  const sep = /[:—\n]|,\s|\s-\s/.exec(text.slice(t[last]?.end ?? 0)), from = sep && sep.index < 3 ? (t[last]?.end ?? 0) + sep.index + 1 : 0;
  let s = '', at = from;
  const holes = [...(from ? [] : t.filter((_, i) => drop[i])), ...cut].filter((x) => x.end > from).sort((a, b) => a.at - b.at);
  for (const h of holes) { if (h.at > at) s += text.slice(at, h.at); at = Math.max(at, h.end); }
  s = (s + text.slice(at)).replace(/\s+/g, ' ').replace(/\s+([,.])/g, '$1').replace(/^[\s,:;.–—-]+|[\s,:;–—-]+$/g, '').replace(/^(?:что|чтобы)\s+/i, '');
  return s ? s[0].toUpperCase() + s.slice(1) : '';
}
/** Текст вопроса или предложения без «есть предложение руководству». */
export function askBody(text: string): string {
  const sep = /[:—\n]|,\s/.exec(text), t = tokens(text), head = t.filter((x, i) => i < 7 && (IDEA.test(x.w) || QUESTION.test(x.w) || BOSSES.test(x.w))).pop();
  if (!head) return text.trim();
  let s = sep && sep.index >= head.end - 1 && sep.index < head.end + 14 ? text.slice(sep.index + 1) : text.slice(head.end).replace(/^\s*(?:bor|yubor|ber|yoz)(?=[\s,.:]|$)/iu, '');
  s = s.replace(/^[\s,:;.–—-]+/, '').trim();
  if (tokens(s).length < 2 && head.at > 0 && t.indexOf(head) > 2) s = text.slice(0, head.at).replace(/\s+(?:degan|deb)\s*$/iu, '').trim();      // «… qo‘yishsin degan taklif bor edi»: мысль стоит впереди
  return s ? s[0].toUpperCase() + s.slice(1) : '';
}
const BREAKS: [BreakCmd['pick'], RegExp][] = [
  ['lunch', /^(?:tushlik|abed|obed)(?:ga|ka|im|imni|ni|a|e)?$/], ['tea', /^(?:choy|chay|chai|kofe|kofega)(?:ga|ni|ku)?$/], ['prayer', /^(?:nomoz|namoz|namaz)(?:ga|ka|ni)?$/],
  ['wc', /^(?:hojathona|tualet|wc)(?:ga|ka|ni)?$/], [null, /^(?:tanafus|pereriv|dam)(?:ga|ka|ni|im|imni|a|i|ov)?$/],
];
const GO = set('chiqaman chiqdim chiqyapman chiqmoqchiman chiqay chiqsam olaman olay olmoqchiman boraman borib ketdim ketyapman boshla belgila иду пойду выхожу ухожу ушёл ушел ушла вышел вышла хочу выйти возьму взять отметь отойду начать');
const MINE = set('oldim qoldi olgan olganman bugun осталось сегодня взял взяла был');

const OPEN = set('och oching ochib ochgin ochvor открой откройте открыть перейди перейти зайди o‘tkaz o‘tkazib o‘tamiz o‘taman');
const SHOW = set('ko‘rsat ko‘rsating ko‘rsatib покажи покажите olib');
const PAGE = set('sahifa sahifani sahifasi sahifasini sahifasiga bo‘lim bo‘limni bo‘limini bo‘limiga menga mening bor boring ber bering o‘t kerak iltimos страницу раздел мне мой мою мои моё в на к пожалуйста');
const DENY = set('tasdiqla tasdiqlab tasdiqlang o‘chir o‘chirib o‘chiring bo‘shat bo‘shatib blokla утверди одобри подтверди отклони удали уволь заблокируй');

/** Команда или null — тогда это обычный вопрос. */
export function parseCommand(text: string): Cmd | null {
  const t = tokens(text), n = t.length;
  if (!n || n > 120) return null;
  const has = (s: Set<string>) => t.some((x) => s.has(x.w)), asks = (upTo: number) => t.slice(0, upTo).some((x) => ASKS.has(x.w));

  const verb = t.findIndex((x) => WRITE_UZ.has(x.w) || WRITE_RU.has(x.w)), client = t.some((x) => CLIENT.test(x.w)), line = t.map((x) => x.w).join(' ');
  const before = (i: number) => i >= 0 && (verb < 0 || i < verb);
  if (n <= 6 && /^(?:bugun(?:gi)? (?:nima (?:ish|vazifa|reja|bor|kil)|kanday (?:ish|vazifa)|ishlar|reja|vazifa)|mening kunim|kun hulosasi|(?:a )?chto (?:u menya )?(?:na )?segodnya|moy den$|plan na segodnya|kakie (?:u menya )?zadachi)/.test(line)) return { kind: 'day' };
  if (n <= 3 && /(?:^| )(?:keldim|prishel|prishyol|prishla|na meste)$/.test(line)) return { kind: 'open', query: '', topic: 'checkin' };
  if (!client) {
    const q1 = t.findIndex((x, i) => i < 5 && (IDEA.test(x.w) || QUESTION.test(x.w))), boss = t.findIndex((x, i) => i < 7 && BOSSES.test(x.w));
    if (before(q1) && ((boss >= 0 && Math.abs(boss - q1) < 4 && !asks(Math.max(q1, boss))) || (IDEA.test(t[q1].w) && (t[q1 + 1]?.w === 'bor' || t[q1 - 1]?.w === 'est')))) return { kind: 'ask', ask: IDEA.test(t[q1].w) ? 'suggestion' : 'question' };
    const task = t.findIndex((x) => TASK.test(x.w));
    if (before(task) && task < 6 && !asks(Math.min(n, 4)) && t.some((x) => GIVE.has(x.w))) return { kind: 'task' };
    if (task >= 0 && verb < 0 && n <= 12 && !asks(n) && t.some((x) => DONE.test(x.w))) return { kind: 'done' };
  }
  if (verb >= 0 && !asks(verb)) {
    const ru = WRITE_RU.has(t[verb].w);
    let key = -1;
    if (ru) { key = t.findIndex((x, i) => i > verb && !SKIP.has(x.w)); if (key > verb + 4) key = -1; }
    else key = t.findIndex((x, i) => i !== verb && i < verb + 4 && (i < 4 || i > verb) && /.{2}[gk]a$/.test(x.w) && !SKIP.has(x.w));
    if (key >= 0) {
      const w = t[key].w;
      if (NOT_PERSON.test(w)) return null;
      const from = ru ? key : Math.max(key > verb ? verb + 1 : 0, key - 2), to = ru ? Math.min(n - 1, key + 2) : key;
      const names = []; for (let i = from; i <= to; i++) if (!SKIP.has(t[i].w)) names.push({ w: t[i].w, i });
      return { kind: 'write', to: LEADER.test(w) ? 'leader' : MANY.test(w) ? 'many' : 'person', names, key, verb, ru };
    }
  }

  if (n <= 10 && has(DENY) && !asks(n)) return { kind: 'no', query: text };

  if (verb < 0 && !client && n <= 20 && !t.some((x) => ASKS.has(x.w) && !can.has(x.w))) {
    const sick = /(?:^| )(?:kasalman|kasal (?:boldim|bolib)|kasalik (?:var|kog)|zabolela?|bolnichn\w*)/.test(line), vac = t.some((x) => /^(?:tatil|otpusk)/.test(x.w));
    const day = /(?:^| )(?:dam ol\w*|vihodnoy|otgul|otprosit\w*|otproshus|javob sora\w*)/.test(line);
    if (sick || ((vac || day) && (has(WANT) || t.some((x) => can.has(x.w)) || /(?:^| )(?:dam ol(?:aman|ay|sam|mokchi\w*)|otproshus|otprositsya)/.test(line)))) return { kind: 'off', mode: sick ? 'sick' : vac ? 'vacation' : 'day' };
  }

  if (n <= 7) {
    const b = BREAKS.filter(([, re]) => t.some((x) => re.test(x.w)));
    const dam = t.some((x) => x.w === 'dam');      // «dam olaman» — это и выходной: спрашивать про перерыв нельзя
    if (b.length && !dam && ((has(GO) && !asks(n)) || (n <= 2 && !asks(n)) || has(MINE))) return { kind: 'break', pick: b.find(([k]) => k)?.[0] ?? null };
  }

  if (n <= 8 && !client && (has(OPEN) || has(SHOW)) && !asks(n)) {
    const rest = t.filter((x) => !OPEN.has(x.w) && !SHOW.has(x.w) && !PAGE.has(x.w)).map((x) => text.slice(x.at, x.end));
    if (rest.length && rest.length <= 4) return { kind: 'open', query: rest.join(' ') };
  }
  return null;
}
/** «Покажи…» бывает и вопросом; «открой…» — всегда переход. */
export const surelyOpen = (text: string) => tokens(text).some((x) => OPEN.has(x.w));

/* ---------- кому ---------- */
const vowels = (s: string) => s.replace(/[aeiouy]+$/, '');
const uzBase = (w: string) => w.replace(/(?:ning|ni|[gk]a)$/, '');
function sameName(word: string, name: string, ru: boolean): boolean {
  if (word === name) return true;
  if (!ru) return uzBase(word) === name;
  const a = vowels(word.replace(/(?:oy|ey|omu|emu)$/, '')), b = vowels(name.replace(/(?:iy|ay|oy)$/, ''));
  return a.length > 1 && a === b && Math.min(word.length, name.length) > 2;
}
const loose = (s: string) => s.replace(/o/g, 'a').replace(/h/g, 'k').replace(/y/g, 'i');
const similar = (word: string, name: string, ru: boolean) => { const a = loose(ru ? vowels(word) : uzBase(word)), b = loose(ru ? vowels(name) : name); return a.length > 3 && b.length > 3 && near(a, b); };

/** Люди, подходящие под имя в команде. guess — точного совпадения нет, имена только похожи: выбирает человек. */
export function matchPeople<P extends { name: string }>(people: P[], cmd: WriteCmd): { hits: P[]; used: number[]; guess: boolean } {
  for (const [same, guess] of [[sameName, false], [similar, true]] as const) {
    let best = 0, hits: P[] = [], used: number[] = [];
    for (const p of people) {
      const parts = tokens(p.name).map((x) => x.w), got = cmd.names.filter((n) => parts.some((x) => same(n.w, x, cmd.ru) || (n.i !== cmd.key && x === n.w))).map((n) => n.i);
      if (!got.includes(cmd.key) || got.length < best) continue;
      if (got.length > best) { best = got.length; hits = []; used = got; }
      hits.push(p);
    }
    if (hits.length) return { hits, used, guess };
  }
  return { hits: [], used: [cmd.key], guess: false };
}
/** Кого назвали в свободной фразе: узбекское «-ga» или имя в любом падеже по-русски. Похожие имена предлагаем только по «-ga». */
export function findPerson<P extends { name: string }>(people: P[], text: string): { hits: P[]; used: number[]; guess: boolean; named: boolean } {
  const t = tokens(text).slice(0, 12), skip = (w: string) => SKIP.has(w) || TASK.test(w) || GIVE.has(w);
  let guess: ReturnType<typeof matchPeople<P>> | null = null, named = false;
  for (const ru of [false, true]) for (let key = 0; key < t.length; key++) {
    const w = t[key].w;
    if (skip(w) || w.length < 3 || (!ru && !/.{2}[gk]a$/.test(w)) || /^(?:ertaga|juma(?:ga)?|indinga)$/.test(w)) continue;
    if (!ru) named = true;
    const names = []; for (let i = Math.max(0, key - (ru ? 0 : 2)); i <= Math.min(t.length - 1, key + (ru ? 2 : 0)); i++) if (!skip(t[i].w)) names.push({ w: t[i].w, i });
    const m = matchPeople(people, { kind: 'write', to: 'person', names, key, verb: -1, ru });
    if (m.hits.length && !m.guess) return { ...m, named: true };
    if (m.hits.length && !ru) guess ??= m;
  }
  return guess ? { ...guess, named } : { hits: [], used: [], guess: false, named };
}
/** «Bakirga emas, Abubakirga», «не Бакиру, а Абубакиру» → часть фразы с верным получателем. */
export function insteadOf(text: string): string {
  const t = tokens(text), uz = t.findIndex((x) => x.w === 'emas'), ne = t.findIndex((x) => x.w === 'ne'), a = ne < 0 ? -1 : t.findIndex((x, i) => i > ne + 1 && i < ne + 5 && x.w === 'a');
  const i = uz > 0 ? uz : a;
  return i > 0 && t[i + 1] ? text.slice(t[i + 1].at) : '';
}
/** Имена коллег заменяем метками: в ИИ уходит «[X1]ga aytib qo‘y», а не имя. */
export function hideNames(text: string, people: { name: string }[]): { text: string; words: string[] } {
  const parts = new Set(people.flatMap((p) => tokens(p.name).map((x) => x.w)).filter((w) => w.length > 2)), list = [...parts], words: string[] = [];
  let out = '', at = 0;
  for (const x of tokens(text)) {
    if (x.w.length < 3 || !list.some((p) => sameName(x.w, p, false) || sameName(x.w, p, true))) continue;
    words.push(text.slice(x.at, x.end)); out += text.slice(at, x.at) + `[X${words.length}]`; at = x.end;
  }
  return { text: out + text.slice(at), words };
}

/** Точного имени не нашли: это вообще имя? «Напиши Зафару», «zafarga yoz» — да; «скажи график работы», «kompressorga gaz yubor» — обычный вопрос. */
export function looksLikeName(text: string, cmd: WriteCmd): boolean {
  const t = tokens(text), k = t[cmd.key], big = /^\p{Lu}\p{Ll}/u.test(text.slice(k.at, k.end));
  return (big && cmd.key > 0) || (!cmd.ru && cmd.key === 0 && t.slice(1, cmd.verb).every((x) => SKIP.has(x.w)));
}

/* ---------- что ---------- */
/** Текст сообщения из команды. clean — слова сотрудника можно отправлять как есть; иначе фразу («ertaga kelmasligimni») надо перестроить. */
export function bodyOf(text: string, cmd: WriteCmd, used: number[]): { body: string; clean: boolean } {
  const t = tokens(text), up = (s: string) => { const x = s.trim().replace(/^[\s,:;.–—-]+/, '').trim(); return x ? x[0].toUpperCase() + x.slice(1) : ''; };
  let last = Math.max(cmd.verb, ...used);
  while (last + 1 < t.length && (TAIL.has(t[last + 1].w) || SKIP.has(t[last + 1].w)) && !/[,:;\n]/.test(text.slice(t[last].end, t[last + 1].at))) last++;
  let post = text.slice(t[last].end);
  if (up(post)) {
    const that = /^[\s,]*(?:что|deb|ki)\s+/iu.exec(post);
    if (that) post = post.slice(that[0].length);
    return { body: up(post), clean: !/^[\s,]*(?:чтобы|чтоб|про|о|об|насчёт|насчет)\s/iu.test(post) };
  }
  const first = Math.max(...used);
  if (first >= cmd.verb) return { body: '', clean: true };
  let pre = text.slice(t[first].end, t[cmd.verb].at).trim();
  if (pre && t.slice(first + 1, cmd.verb).every((x) => SKIP.has(x.w))) pre = '';
  const deb = /\s+(?:deb|деб)$/iu.exec(pre);
  return { body: up(deb ? pre.slice(0, deb.index) : pre), clean: !pre || !!deb };
}

/* ---------- куда ---------- */
/** Слова запроса без узбекских окончаний: «jadvalimni» → «jadval». */
export const pageQuery = (s: string) => s.split(/\s+/).map((w) => (w.length > 5 ? w.replace(/(?:lar)?(?:im|ing|imiz|i|si)?(?:ni|ga|ka|ning)$/i, '') : w)).join(' ');
/** Лучшие темы справки: одна — открываем сразу, несколько равных — на выбор. */
export const bestTopics = (scored: { t: HelpTopic; s: number }[]) => scored.filter((x) => x.s === scored[0].s).slice(0, 4).map((x) => x.t);
