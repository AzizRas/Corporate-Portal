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
};
const uz: Record<string, string> = {
  title: 'Davomat', week: 'Hafta', prev: 'Orqaga', next: 'Oldinga', thisWeek: 'Shu hafta', month: 'Oy',
  came: 'Keldi', notYet: 'Belgilanmadi', away: 'Ta’til · kasallik', pending: 'Qaror kutmoqda', of: '/', person: 'Xodim',
  present: 'Keldi', working: 'Ishda', incomplete: 'Ketish yo‘q', pendingCell: 'Qaror kutmoqda', absent: 'Kelmadi', not_yet: 'Belgi yo‘q',
  off: 'Dam', vacation: 'Ta’til', sick: 'Kasallik',
  hint: 'Kun natijasi belgilar, grafik va ta’tillar bo‘yicha hisoblanadi. «Ketish yo‘q» — xodim ketishni belgilamagan, kun soatlarga kiritilmaydi.',
  empty: 'Jamoangizda hali hech kim yo‘q', worked: 'Ishlangan', norm: 'norma', days: 'Ishda bo‘lgan kunlar', noExit: 'Ketishsiz', absentDays: 'Kelmagan',
  h: 's', m: 'daq', loadErr: 'Tabelni yuklab bo‘lmadi',
};
export const at = (k: string) => (app.lang === 'uz' && uz[k]) || ru[k] || k;
/** Минуты → «7 ч 59 м». */
export const hm = (min: number) => `${Math.floor(min / 60)} ${at('h')} ${String(min % 60).padStart(2, '0')} ${at('m')}`;
