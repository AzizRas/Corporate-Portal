// Тексты страницы «Мои цели на 2027» (Goals.svelte).
import { app } from '../lib/state.svelte';

const ru = {
  lead: 'На какой вершине вы хотите быть к концу года? Напишите план и поднимайтесь шаг за шагом.',
  p_none: 'Напишите первую цель', p_some: 'Выполнено целей: {d} из {n}', p_all: 'Вы на вершине: все цели выполнены!',
  ideas: 'Не знаете, с чего начать?', ideas_hint: 'Выберите идею и измените её под себя.',
  i_role: 'Подготовлюсь к новой должности', i_mentor: 'Стану наставником нового сотрудника', i_lang: 'Подниму английский на один уровень',
  i_books: 'Буду читать по книге в месяц', i_sport: 'Буду регулярно заниматься спортом', i_trip: 'Съезжу в путешествие с семьёй',
  f_new: 'Новая цель', f_edit: 'Изменить цель', f_text: 'Моя цель', f_text_ph: 'Например: подниму английский до B1',
  f_measure: 'Как я пойму, что получилось?', f_measure_ph: 'Например: получу сертификат', f_area: 'Направление', f_quarter: 'В каком квартале закончу?',
  a_work: 'Работа', a_learn: 'Знания', a_life: 'Личное', q1: 'Январь – март', q2: 'Апрель – июнь', q3: 'Июль – сентябрь', q4: 'Октябрь – декабрь',
  f_shared: 'Показать руководителю отдела', add: 'Добавить цель', save: 'Сохранить', cancel: 'Отмена', del: 'Удалить',
  result: 'Результат: {t}', quarter: '{q} квартал', seen: 'Видит руководитель отдела', hidden: 'Вижу только я',
  done_a: 'Выполнено: {t}', edit_a: 'Изменить: {t}', full: 'Записано целей: {n}, это предел. Чтобы добавить новую, измените или удалите одну из них.',
  short: 'цель', err: 'Не удалось сохранить. Проверьте связь и попробуйте ещё раз.', err_load: 'Не удалось загрузить цели.', retry: 'Повторить',
};
const uz: Record<keyof typeof ru, string> = {
  lead: 'Yil oxirida qaysi cho‘qqida bo‘lishni xohlaysiz? Rejangizni yozing va qadam-baqadam ko‘tariling.',
  p_none: 'Birinchi maqsadingizni yozing', p_some: '{n} ta maqsaddan {d} tasi bajarildi', p_all: 'Cho‘qqidasiz: hamma maqsad bajarildi!',
  ideas: 'Nimadan boshlashni bilmayapsizmi?', ideas_hint: 'Birini tanlang, keyin o‘zingizga moslab o‘zgartiring.',
  i_role: 'Yangi lavozimga tayyorlanaman', i_mentor: 'Yangi xodimga ustoz bo‘laman', i_lang: 'Ingliz tilini bir daraja oshiraman',
  i_books: 'Har oyda bitta kitob o‘qiyman', i_sport: 'Muntazam sport bilan shug‘ullanaman', i_trip: 'Oilam bilan sayohatga chiqaman',
  f_new: 'Yangi maqsad', f_edit: 'Maqsadni tahrirlash', f_text: 'Maqsadim', f_text_ph: 'Masalan: ingliz tilini B1 darajaga yetkazaman',
  f_measure: 'Natijani qanday bilaman?', f_measure_ph: 'Masalan: sertifikat olaman', f_area: 'Yo‘nalish', f_quarter: 'Qaysi chorakda tugataman?',
  a_work: 'Ish', a_learn: 'Bilim', a_life: 'Shaxsiy', q1: 'Yanvar – mart', q2: 'Aprel – iyun', q3: 'Iyul – sentabr', q4: 'Oktabr – dekabr',
  f_shared: 'Bo‘lim rahbarim ham ko‘rsin', add: 'Maqsadni qo‘shish', save: 'Saqlash', cancel: 'Bekor qilish', del: 'O‘chirish',
  result: 'Natija: {t}', quarter: '{q} chorak', seen: 'Bo‘lim rahbarim ham ko‘radi', hidden: 'Faqat o‘zim ko‘raman',
  done_a: 'Bajarildi: {t}', edit_a: 'Tahrirlash: {t}', full: '{n} ta maqsad yozildi, bu eng ko‘pi. Yangisini qo‘shish uchun bittasini tahrirlang yoki o‘chiring.',
  short: 'maqsad', err: 'Saqlab bo‘lmadi. Aloqani tekshirib, qayta urinib ko‘ring.', err_load: 'Maqsadlarni yuklab bo‘lmadi.', retry: 'Qayta urinish',
};
export type YKey = keyof typeof ru;
export function yt(key: YKey, vars: Record<string, string | number> = {}): string {
  return (app.lang === 'uz' ? uz : ru)[key].replace(/\{(\w+)\}/g, (m, k) => (k in vars ? String(vars[k]) : m));
}
