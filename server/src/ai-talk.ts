// Простые вопросы в окне «Спросить ИИ»: какое число, который час, привет, «кто мой руководитель», «работаю ли я завтра». Узнаём без модели — бесплатно и сразу.
import { flat, tokens } from './ai-actions.js';

export type Talk = 'date' | 'time' | 'hi' | 'thanks' | 'who' | 'help' | 'manager' | 'shift' | 'next_off';
const set = (s: string) => new Set(s.split(/\s+/).map(flat));
const DAY_ASK = set('nechi necha nechanchi nechinchi qaysi какое какая какой'), DAY_NOUN = set('sana sanasi число числа дата день');
const DAY_REST = set('bugun bugungi ertaga ertangi kecha indinga hozir hafta haftaning kun kuni sanani ayt bo‘ladi edi bu сегодня сегодняшняя завтра вчера послезавтра сейчас недели у нас скажи будет было');
const TIME = set('soat hozir nechi necha bo‘ldi vaqt qancha ayt который час сколько времени время сейчас скажи');
const HI = set('salom assalom assalomu alaykum aleykum привет здравствуй здравствуйте добрый доброе xayrli hello hi');
const HI_REST = set('va qalaysiz qalaysan yaxshimisiz yaxshimisan ishlar ahvollar qanday kun tong kech день утро вечер как дела ai');
const THX = set('rahmat raxmat tashakkur minnatdorman спасибо благодарю спс'), THX_REST = set('katta kattakon sizga senga ok okay yaxshi zo‘r super bo‘pti tushunarli xop большое понятно хорошо отлично ок понял поняла');
const ME_BOSS = set('mening meni kim kimligi bevosita rahbarim boshlig‘im bo‘ladi o‘zi hozir кто мой у меня непосредственный руководитель начальник'), BOSS = set('rahbarim boshlig‘im руководитель начальник');
const HELP = ['nima qila olasan', 'nima qila olasiz', 'nimalar qila olasan', 'nimalar qila olasiz', 'sen nima qila olasan', 'siz nima qila olasiz', 'sen nimalar qila olasan', 'nima qo‘lingdan keladi', 'qo‘lingdan nima keladi', 'yordam', 'yordam ber', 'что ты умеешь', 'что умеешь', 'что ты можешь', 'что вы умеете', 'помощь', 'помоги']
  .map((s) => tokens(s).map((x) => x.w).join(' '));

const WHO = ['kimsan', 'kimsiz', 'sen kimsan', 'siz kimsiz', 'isming nima', 'ismingiz nima', 'sening isming nima', 'sizning ismingiz nima', 'dariana kim', 'кто ты', 'ты кто', 'кто вы', 'как тебя зовут', 'как вас зовут', 'твоё имя', 'кто такая dariana', 'кто такая дариана']
  .map((s) => tokens(s).map((x) => x.w).join(' '));
/** Обращение по имени («Dariana, Azizga yoz», «salom Dariana») убираем: иначе имя помощницы ищется среди коллег. «Darianaga» и «кто такая Dariana» не трогаем. */
export function unname(text: string): string {
  if (WHO.includes(tokens(text).map((x) => x.w).join(' '))) return text;
  const rest = text.replace(/^\s*(?:dariana|дариана)(?=$|[\s,.!?:])[\s,.!?:—-]*/i, '').replace(/^(\s*(?:salom|assalomu alaykum|привет|здравствуйте|rahmat|спасибо))[\s,]+(?:dariana|дариана)(?=$|[\s,.!?:])[\s,]*/i, '$1 ').replace(/,\s*(?:dariana|дариана)[\s.!?]*$/i, '').trim();
  return rest || 'salom';
}

/** Простой вопрос или null. Узнаём, только когда все слова фразы — об этом: «soat nechida ochiladi» и «necha kun ta’til» сюда не попадают. */
export function smallTalk(text: string): Talk | null {
  const t = tokens(text).map((x) => x.w), line = t.join(' '), all = (...s: Set<string>[]) => t.every((w) => s.some((x) => x.has(w))), any = (s: Set<string>) => t.some((w) => s.has(w));
  if (!t.length || t.length > 8) return null;
  if (WHO.includes(line)) return 'who';
  if (HELP.includes(line)) return 'help';
  if (all(HI, HI_REST) && any(HI)) return 'hi';
  if (all(THX, THX_REST)) return 'thanks';
  if (all(TIME) && (/soat nech[ia]/.test(line) || /vakt kancha/.test(line) || line.includes(flat('час')) || line.includes(flat('времени')))) return 'time';
  if (all(DAY_ASK, DAY_NOUN, DAY_REST) && any(DAY_ASK) && (any(DAY_NOUN) || /nech[ai]nchi/.test(line) || /kaysi kun/.test(line)) || /^bugungi sana$/.test(line)) return 'date';
  if (all(ME_BOSS) && any(BOSS) && (t.includes('kim') || t.includes(flat('кто')))) return 'manager';
  if (/kachon dam olaman|keyingi dam olish|kogda (?:u menya )?(?:sleduyushiy )?vihodnoy/.test(line)) return 'next_off';
  if (/(?:^| )(?:ishlaymanmi|ishga chikamanmi|ish kunimi|ya rabotayu|rabotayu li ya)(?: |$)/.test(line)) return 'shift';
  return null;
}

const MON_UZ = ['yanvar', 'fevral', 'mart', 'aprel', 'may', 'iyun', 'iyul', 'avgust', 'sentabr', 'oktabr', 'noyabr', 'dekabr'], DOW_UZ = ['yakshanba', 'dushanba', 'seshanba', 'chorshanba', 'payshanba', 'juma', 'shanba'];
const RU = new Intl.DateTimeFormat('ru', { timeZone: 'UTC', weekday: 'long', day: 'numeric', month: 'long' });
/** «30-dekabr, chorshanba» / «среда, 30 декабря». */
export function dayName(day: string, uz: boolean): string {
  const d = new Date(day + 'T00:00:00Z');
  return uz ? `${d.getUTCDate()}-${MON_UZ[d.getUTCMonth()]}, ${DOW_UZ[d.getUTCDay()]}` : RU.format(d);
}

/** Последние реплики разговора, как их прислал клиент: чужие поля и длинные тексты отбрасываем. */
export interface Before { q: string; a: string; card: { kind: string; state: string; to: number; body: string; title: string; from: string; to_day: string; due: string; mode: string } | null }
export function readBefore(raw: unknown): Before[] {
  const s = (x: unknown, n: number) => (typeof x === 'string' ? x.replace(/\s+/g, ' ').trim().slice(0, n) : '');
  return (Array.isArray(raw) ? raw : []).slice(-3).map((x: any) => ({
    q: s(x?.q, 300), a: s(x?.a, 300),
    card: x?.card && typeof x.card === 'object' ? { kind: s(x.card.kind, 10), state: x.card.state === 'done' ? 'сделано' : x.card.state === 'off' ? 'отменено' : 'ждёт кнопки', to: Number(x.card.to) || 0, body: s(x.card.body, 300), title: s(x.card.title, 200), from: s(x.card.from, 10), to_day: s(x.card.to_day, 10), due: s(x.card.due, 10), mode: s(x.card.mode, 10) } : null,
  })).filter((x) => x.q);
}
