import { app } from '../lib/state.svelte';
const ru = {
  title: 'Давомат', day: 'День', week: 'Неделя', month: 'Месяц', prev: 'Предыдущий период', next: 'Следующий период', today: 'Сегодня', view: 'Период', date: 'Выбрать дату',
  no: 'Не внесено', in: 'Пришёл', late: 'Опоздал', off: 'Выходной', sick: 'Больничный', vacation: 'Отпуск', absent: 'Не пришёл',
  k_no: 'Не внесено', k_in: 'Пришли', k_late: 'Опоздали', k_off: 'Выходной', k_sick: 'Больничный', k_vacation: 'Отпуск', k_absent: 'Не пришли',
  all: 'Все', room1: 'Зал 1', room2: 'Зал 2', room0: 'Без места', rooms: 'Зал', find: 'Найти сотрудника', reset: 'Сбросить фильтр', filter: 'Фильтр по состоянию',
  bulk: 'Остальные пришли вовремя', bulkAsk: 'Отметить, что остальные пришли к началу своей смены? Человек:', bulkDone: 'Отмечено, что пришли вовремя:', bulkSkip: 'Пропущены (смена ещё не началась):', undo: 'Отменить',
  entry: 'Внести за день', viewOnly: 'Только просмотр', team: 'Моя команда', done: 'Внесено', person: 'Сотрудник', shift: 'Смена', state: 'Состояние', came: 'Пришёл в', left: 'Ушёл', lateCol: 'Опоздание', note: 'Примечание', by: 'Кто внёс',
  onTime: 'Вовремя', min: 'мин', self: 'Отметился сам', plan: 'По графику', selfAt: 'сам отметил', clear: 'Убрать запись', empty: 'По этому фильтру никого нет.', openDay: 'Нажмите на ячейку, чтобы открыть день', lateShort: 'мин',
  c_off: 'В', c_sick: 'Б', c_vacation: 'О', lgLate: 'на сколько минут опоздал', lgIn: 'вовремя', times: 'раз',
  e_future: 'Это время ещё не наступило.', e_too_old: 'Контролёр правит только последние 7 дней. Раньше — администратор.', e_own_day: 'Свой день вносит администратор или другой контролёр. Свой приход отметьте кнопкой «Я пришёл».', e_on_break: 'Сотрудник сейчас на перерыве. Сначала завершите перерыв на доске.', e_bad_time: 'Проверьте время.', e_x: 'Не получилось. Попробуйте ещё раз.',
};
const uz: typeof ru = {
  title: 'Davomat', day: 'Kun', week: 'Hafta', month: 'Oy', prev: 'Oldingi davr', next: 'Keyingi davr', today: 'Bugun', view: 'Davr', date: 'Sanani tanlash',
  no: 'Kiritilmagan', in: 'Keldi', late: 'Kechikdi', off: 'Dam', sick: 'Bolnichniy', vacation: 'Ta’til', absent: 'Kelmadi',
  k_no: 'Kiritilmagan', k_in: 'Keldi', k_late: 'Kechikdi', k_off: 'Dam', k_sick: 'Bolnichniy', k_vacation: 'Ta’til', k_absent: 'Kelmadi',
  all: 'Hammasi', room1: '1-xona', room2: '2-xona', room0: 'Joyi yo‘q', rooms: 'Xona', find: 'Xodimni qidirish', reset: 'Filtrni tozalash', filter: 'Holat bo‘yicha filtr',
  bulk: 'Qolganlari o‘z vaqtida keldi', bulkAsk: 'Qolganlar smenasi boshlanishida keldi deb belgilansinmi? Xodimlar soni:', bulkDone: 'O‘z vaqtida keldi deb belgilandi:', bulkSkip: 'O‘tkazib yuborildi (smenasi hali boshlanmagan):', undo: 'Bekor qilish',
  entry: 'Kunlik kiritish', viewOnly: 'Faqat ko‘rish', team: 'Jamoam', done: 'Kiritildi', person: 'Xodim', shift: 'Smena', state: 'Holati', came: 'Kelgan vaqti', left: 'Ketgan', lateCol: 'Kechikish', note: 'Izoh', by: 'Kim kiritdi',
  onTime: 'O‘z vaqtida', min: 'daqiqa', self: 'O‘zi belgilagan', plan: 'Grafikdan', selfAt: 'o‘zi belgilagan', clear: 'Yozuvni olib tashlash', empty: 'Bu filtr bo‘yicha xodim yo‘q.', openDay: 'Kunni ochish uchun katakni bosing', lateShort: 'daq',
  c_off: 'D', c_sick: 'B', c_vacation: 'T', lgLate: 'necha daqiqa kechikdi', lgIn: 'o‘z vaqtida', times: 'marta',
  e_future: 'Bu vaqt hali kelmagan.', e_too_old: 'Nazoratchi faqat oxirgi 7 kunni tuzatadi. Undan oldingisini administrator tuzatadi.', e_own_day: 'O‘z kuningizni administrator yoki boshqa nazoratchi kiritadi. Kelganingizni «Keldim» tugmasi bilan belgilang.', e_on_break: 'Xodim hozir tanaffusda. Avval doskada tanaffusni tugating.', e_bad_time: 'Vaqtni tekshiring.', e_x: 'Bajarilmadi. Qayta urinib ko‘ring.',
};
export type DKey = keyof typeof ru;
export const dt = (k: DKey): string => (app.lang === 'uz' ? uz : ru)[k];
export const dtErr = (e: any): string => { const k = `e_${e?.code}` as DKey; return dt(k in ru ? k : 'e_x'); };
