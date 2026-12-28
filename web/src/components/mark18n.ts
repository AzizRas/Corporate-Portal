// Тексты карточки «Пришёл / ушёл» и раннего ухода. Узбекский — латиница.
import { app } from '../lib/state.svelte';
const ru = {
  shift: 'Смена', offDay: 'Сегодня выходной', notCame: 'Приход ещё не отмечен', atWork: 'На работе с', gone: 'Ушли в', worked: 'прошло', came: 'Я пришёл', leave: 'Я ухожу', again: 'Вернулся на работу',
  askBtn: 'Попросить уйти раньше', askTitle: 'Уйти раньше сегодня', askTime: 'Во сколько уйдёте', askSend: 'Отправить руководителю',
  askHint: 'Если руководитель разрешит, в это время вы отметите уход без объяснений.',
  earlyTitle: 'Смена ещё не закончилась', earlyText: 'Смена до {end}, до конца {left}. Укажите причину: её увидит ваш руководитель.', earlySend: 'Отметить уход',
  health: 'Плохо себя чувствую', family: 'Семейные обстоятельства', work: 'По работе вне офиса', boss: 'Руководитель разрешил', other: 'Другое',
  note: 'Пояснение', noteNeed: 'Напишите причину', notePh: 'Коротко, в одном предложении', bossHint: 'Руководитель получит запрос и подтвердит это.',
  rPending: 'Уйти в {t}: ждёт ответа руководителя', rApproved: 'Уйти в {t} разрешено', rRejected: 'Уйти в {t} не разрешено', lPending: 'Ранний уход: ждёт решения руководителя', lApproved: 'Ранний уход согласован', lRejected: 'Ранний уход не согласован',
  withdraw: 'Отозвать', cancel: 'Отмена', h: 'ч', m: 'мин',
  e_bad_time: 'Время должно быть позже, чем сейчас, и раньше конца смены.', e_already_pending: 'Вы уже отправили запрос на сегодня.', e_reason_required: 'Укажите причину.', e_early_reason: 'Смена ещё не закончилась, укажите причину.',
  earlyFor: 'ушёл раньше на', earlyOk: 'с разрешения', earlyWait: 'ждёт решения', earlySum: 'Ранние уходы без согласования',
};
const uz: typeof ru = {
  shift: 'Smena', offDay: 'Bugun dam olish kuni', notCame: 'Kelganingiz hali belgilanmagan', atWork: 'Ishdasiz, kelgan vaqtingiz', gone: 'Ketgan vaqtingiz', worked: 'o‘tdi', came: 'Keldim', leave: 'Ketdim', again: 'Ishga qaytdim',
  askBtn: 'Ertaroq ketishga ruxsat so‘rash', askTitle: 'Bugun ertaroq ketish', askTime: 'Soat nechada ketasiz', askSend: 'Rahbarga yuborish',
  askHint: 'Rahbar ruxsat bersa, o‘sha vaqtda ketishni sabab yozmasdan belgilaysiz.',
  earlyTitle: 'Smena hali tugamagan', earlyText: 'Smena {end} gacha, tugashiga {left} bor. Sababini ko‘rsating, uni rahbaringiz ko‘radi.', earlySend: 'Ketishni belgilash',
  health: 'Sog‘lig‘im yomon', family: 'Oilaviy sabab', work: 'Ish bilan ofisdan tashqarida', boss: 'Rahbar ruxsat bergan', other: 'Boshqa',
  note: 'Izoh', noteNeed: 'Sababni yozing', notePh: 'Qisqacha, bir gapda', bossHint: 'Rahbarga so‘rov boradi va u buni tasdiqlaydi.',
  rPending: '{t} da ketish: rahbar javobi kutilmoqda', rApproved: '{t} da ketishga ruxsat berildi', rRejected: '{t} da ketishga ruxsat berilmadi', lPending: 'Erta ketish: rahbar qarori kutilmoqda', lApproved: 'Erta ketish tasdiqlandi', lRejected: 'Erta ketish tasdiqlanmadi',
  withdraw: 'Qaytarib olish', cancel: 'Bekor qilish', h: 'soat', m: 'daq',
  e_bad_time: 'Vaqt hozirdan keyin va smena tugashidan oldin bo‘lishi kerak.', e_already_pending: 'Bugun uchun so‘rov allaqachon yuborilgan.', e_reason_required: 'Sababni ko‘rsating.', e_early_reason: 'Smena hali tugamagan, sababini ko‘rsating.',
  earlyFor: 'erta ketdi:', earlyOk: 'ruxsat bilan', earlyWait: 'qaror kutilmoqda', earlySum: 'Tasdiqlanmagan erta ketishlar',
};
export type MKey = keyof typeof ru;
export const mt = (k: MKey, v: Record<string, string> = {}): string => (app.lang === 'uz' ? uz : ru)[k].replace(/\{(\w+)\}/g, (_, x) => v[x] ?? '');
export const markText = (code?: string): string | null => { const k = `e_${code}` as MKey; return k in ru ? mt(k) : null; };
export const REASONS = ['boss', 'health', 'family', 'work', 'other'] as const;
export const mins = (m: number): string => (m >= 60 ? `${Math.floor(m / 60)} ${mt('h')}${m % 60 ? ` ${m % 60} ${mt('m')}` : ''}` : `${m} ${mt('m')}`);

/* ---------- нужна ли причина ---------- */
export interface DayState { shift: { start: string; end: string } | null; early: { ask_at: string | null; left_at: string | null; status: 'pending' | 'approved' | 'rejected'; reason: string; note: string } | null }
const toMin = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));
/** Минуты от полуночи по Ташкенту (без перехода на летнее время). */
export const nowMin = (ms: number): number => Math.floor(ms / 60_000 + 300) % 1440;
/** Сколько минут до конца смены; 0 — смена закончилась или её сегодня нет. */
export const beforeEnd = (d: DayState, ms: number): number => (d.shift ? Math.max(0, toMin(d.shift.end) - nowMin(ms)) : 0);
/** Те же правила, что на сервере (early-leave.ts): разрешённое время или ещё не рассмотренная просьба причины уже не требуют. */
export const needReason = (d: DayState, ms: number): boolean => beforeEnd(d, ms) > 0
  && !(d.early?.status === 'approved' && d.early.ask_at && nowMin(ms) >= toMin(d.early.ask_at) - 5) && !(d.early?.status === 'pending' && !d.early.left_at);
