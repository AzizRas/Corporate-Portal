// Тексты табеля посещаемости (доска руководителя и календарь месяца). Узбекский — латиница (перевод проверить носителем).
import { app } from '../lib/state.svelte';

const ru: Record<string, string> = {
  title: 'Посещаемость', week: 'Неделя', prev: 'Назад', next: 'Вперёд', thisWeek: 'Эта неделя', month: 'Месяц',
  came: 'Пришли', notYet: 'Не отметились', away: 'Отпуск · больничный', pending: 'Ждут решения', of: 'из', person: 'Сотрудник',
  present: 'Пришёл', working: 'На работе', incomplete: 'Нет ухода', pendingCell: 'Ждёт решения', absent: 'Не пришёл', not_yet: 'Нет отметки',
  off: 'Вых.', vacation: 'Отпуск', sick: 'Больничный',
  hint: 'Итог дня считается по отметкам, графику и отпускам. «Нет ухода» — сотрудник не отметил уход, день не засчитан в часы.',
  empty: 'В вашей команде пока никого', worked: 'Отработано', norm: 'норма', days: 'Дней на работе', noExit: 'Без ухода', absentDays: 'Не пришёл',
  h: 'ч', m: 'м', loadErr: 'Не удалось загрузить табель',
  fix: 'Запросить исправление', fixTitle: 'Исправление отметки', fixDate: 'Дата', fixKind: 'Что добавить', fixIn: 'Приход', fixOut: 'Уход', fixTime: 'Время', fixReason: 'Причина',
  fixReasonPh: 'Например: забыл отметиться, ушёл вместе со всеми', fixSend: 'Отправить руководителю', fixHint: 'Запрос получит ваш руководитель. Время учтётся только после его решения. Можно исправлять последние 7 дней.',
  fixMine: 'Мои запросы', fixCancel: 'Отменить', fixNone: 'Запросов пока нет', fixSent: 'Запрос отправлен', cancel: 'Закрыть',
  stPending: 'На рассмотрении', stApproved: 'Подтверждено', stRejected: 'Отклонено', stCancelled: 'Отменён',
  e_month_closed: 'Месяц закрыт: исправить его уже нельзя. Обратитесь к администратору.', e_already_pending: 'Такой запрос уже отправлен и ждёт решения', e_too_old: 'Исправить можно только последние 7 дней', e_future: 'Время ещё не наступило', e_reason_required: 'Напишите причину', e_invalid: 'Проверьте дату и время', e_generic: 'Не удалось отправить запрос',
  lateFor: 'опоздал на', minutes: 'мин', lateSum: 'Опоздания за месяц', timesN: 'раз', byControl: 'Внёс контролёр', noMark: 'Нет отметки',
  fixQueue: 'Исправления отметок', approve: 'Подтвердить', reject: 'Отклонить', fixAt: 'в',
};
const uz: Record<string, string> = {
  title: 'Davomat', week: 'Hafta', prev: 'Orqaga', next: 'Oldinga', thisWeek: 'Shu hafta', month: 'Oy',
  came: 'Keldi', notYet: 'Belgilanmadi', away: 'Ta’til · kasallik', pending: 'Qaror kutmoqda', of: '/', person: 'Xodim',
  present: 'Keldi', working: 'Ishda', incomplete: 'Ketish yo‘q', pendingCell: 'Qaror kutmoqda', absent: 'Kelmadi', not_yet: 'Belgi yo‘q',
  off: 'Dam', vacation: 'Ta’til', sick: 'Kasallik',
  hint: 'Kun natijasi belgilar, grafik va ta’tillar bo‘yicha hisoblanadi. «Ketish yo‘q» — xodim ketishni belgilamagan, kun soatlarga kiritilmaydi.',
  empty: 'Jamoangizda hali hech kim yo‘q', worked: 'Ishlangan', norm: 'norma', days: 'Ishda bo‘lgan kunlar', noExit: 'Ketishsiz', absentDays: 'Kelmagan',
  h: 's', m: 'daq', loadErr: 'Tabelni yuklab bo‘lmadi',
  fix: 'Tuzatish so‘rash', fixTitle: 'Belgini tuzatish', fixDate: 'Sana', fixKind: 'Nimani qo‘shish', fixIn: 'Kelish', fixOut: 'Ketish', fixTime: 'Vaqt', fixReason: 'Sabab',
  fixReasonPh: 'Masalan: belgilashni unutdim, hamma bilan birga ketdim', fixSend: 'Rahbarga yuborish', fixHint: 'So‘rovni rahbaringiz oladi. Vaqt faqat uning qarorindan keyin hisobga olinadi. Oxirgi 7 kunni tuzatish mumkin.',
  fixMine: 'Mening so‘rovlarim', fixCancel: 'Bekor qilish', fixNone: 'Hozircha so‘rov yo‘q', fixSent: 'So‘rov yuborildi', cancel: 'Yopish',
  stPending: 'Ko‘rib chiqilmoqda', stApproved: 'Tasdiqlandi', stRejected: 'Rad etildi', stCancelled: 'Bekor qilindi',
  e_month_closed: 'Oy yopilgan, endi tuzatib bo‘lmaydi. Administratorga murojaat qiling.', e_already_pending: 'Bunday so‘rov allaqachon yuborilgan va qaror kutmoqda', e_too_old: 'Faqat oxirgi 7 kunni tuzatish mumkin', e_future: 'Bu vaqt hali kelmagan', e_reason_required: 'Sababni yozing', e_invalid: 'Sana va vaqtni tekshiring', e_generic: 'So‘rovni yuborib bo‘lmadi',
  lateFor: 'kechikdi:', minutes: 'daqiqa', lateSum: 'Oy davomida kechikish', timesN: 'marta', byControl: 'Nazoratchi kiritgan', noMark: 'Belgilanmagan',
  fixQueue: 'Belgi tuzatishlari', approve: 'Tasdiqlash', reject: 'Rad etish', fixAt: 'soat',
};
export const at = (k: string) => (app.lang === 'uz' && uz[k]) || ru[k] || k;
/** Минуты → «7 ч 59 м». */
export const hm = (min: number) => `${Math.floor(min / 60)} ${at('h')} ${String(min % 60).padStart(2, '0')} ${at('m')}`;
