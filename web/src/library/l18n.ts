import { app } from '../lib/state.svelte';

const ru: Record<string, string> = {
  title: 'Библиотека', sub: 'Книги, видео, статьи и курсы, которые помогают расти',
  add: 'Добавить', edit: 'Править', hide: 'Скрыть', show: 'Вернуть', hidden: 'скрыто', hide_q: 'Скрыть материал для всех? Прогресс сотрудников сохранится.',
  done_cnt: 'Изучено', of_total: 'из',
  search: 'Поиск по названию, автору, тегам', all: 'Все', all_cat: 'Все категории', all_status: 'Любой статус', show_hidden: 'Показывать скрытые',
  k_book: 'Книга', k_video: 'Видео', k_link: 'Ссылка', k_article: 'Статья', k_course: 'Курс',
  s_wish: 'Хочу прочитать', s_reading: 'Читаю', s_done: 'Изучено', s_none: 'Без статуса',
  l_basic: 'Базовый', l_mid: 'Средний', l_adv: 'Продвинутый',
  rec_title: 'Рекомендовано мне', rec_sub: 'Материалы по вашим зонам роста', rec_gaps: 'Зоны роста', rec_none: 'Пока нет рекомендаций: они появятся, когда будут оценки по компетенциям.',
  develops: 'Развивает', watch: 'Смотреть', open: 'Открыть', read: 'Открыть ссылку', no_link: 'без ссылки', empty: 'Ничего не найдено.', err: 'Не удалось загрузить. Попробуйте ещё раз.',
  // форма
  f_new: 'Новый материал', f_edit: 'Материал', f_kind: 'Тип', f_title: 'Название', f_author: 'Автор', f_url: 'Ссылка (необязательно)', f_descr: 'Описание', f_cat: 'Категория', f_comp: 'Компетенция (для рекомендаций)', f_comp_none: 'Не привязан', f_tags: 'Теги через запятую', f_level: 'Уровень', f_level_none: 'Не указан', f_active: 'Показывать сотрудникам',
  f_preview: 'Предпросмотр ссылки', f_prev_video: 'Видео будет встроено в страницу', f_prev_mp4: 'Видеофайл будет воспроизводиться на странице', f_prev_link: 'Откроется по ссылке', f_prev_bad: 'Ссылка должна начинаться с https://', f_prev_none: 'Ссылки нет: карточка будет без кнопки «Открыть»',
  st_points: 'Баллы', st_books: 'Книги', st_video: 'Видео и статьи', st_level: 'Мой уровень', lv_0: 'Новичок', lv_1: 'Читатель', lv_2: 'Знаток', lv_3: 'Эксперт', lv_4: 'Наставник',
  ladder: 'Уровни', ladder_sub: 'Книга — 1 балл, курс — 3, видео и статья — по ¼. Награды за уровни добавим позже.', need: 'баллов', lv_now: 'Сейчас', lv_open: 'Открыт', lv_lock: 'Закрыт', lv_left: 'До следующего уровня: {n}', lv_top: 'Вы на высшем уровне',
  new_badge: 'Новый значок!', see_badges: 'Мои значки', close: 'Закрыть',
  going: 'Сейчас в процессе', going_none: 'Отметьте «Читаю» на материале — он появится здесь.', catalog: 'Каталог', pts: 'балл',
  q_title: 'Проверка знаний', q_rule: 'Чтобы засчитать «Изучено», нужно верно ответить минимум на {p} из {t} вопросов.', q_send: 'Проверить', q_pass: 'Тест пройден: {s} из {t}. Материал отмечен как изученный.', q_fail: 'Верно {s} из {t}, нужно {p}.', q_left: 'Осталось попыток сегодня: {n}. Перечитайте материал и попробуйте снова.', q_limit: 'Попытки на сегодня закончились. Вернитесь завтра.',
  q_do: 'Пройти тест', q_has: 'есть тест', q_edit: 'Мини-тест к материалу', q_quiz_btn: 'Тест', q_q_ru: 'Вопрос (RU)', q_q_uz: 'Вопрос (UZ, можно пусто)', q_opt: 'Вариант', q_correct: 'Верный ответ', q_del_opt: 'Убрать вариант', q_del: 'Удалить вопрос', q_add: 'Вопрос', q_ai: 'Черновик от ИИ', q_ai_off: 'ИИ сейчас недоступен.', q_ai_bad: 'ИИ не справился — попробуйте ещё раз.', q_draft: 'Черновик от ИИ: проверьте каждый вопрос и верный ответ — модель не читала саму книгу. Пока вы не нажмёте «Сохранить», ничего не изменится.', q_remove: 'Убрать тест', q_bad: 'Нужно от 3 до 10 вопросов, у каждого 2–5 разных вариантов и отмеченный верный.',
  f_save: 'Сохранить', f_cancel: 'Отмена', f_err: 'Проверьте название и ссылку', note_ph: 'Заметка для себя (необязательно)',
};
const uz: Record<string, string> = {
  title: 'Kutubxona', sub: 'O‘sishga yordam beradigan kitoblar, videolar, maqolalar va kurslar',
  add: 'Qo‘shish', edit: 'Tahrirlash', hide: 'Yashirish', show: 'Qaytarish', hidden: 'yashirilgan', hide_q: 'Materialni hamma uchun yashirasizmi? Xodimlar progressi saqlanadi.',
  done_cnt: 'O‘rganilgan', of_total: '/',
  search: 'Nomi, muallifi, teglar bo‘yicha qidirish', all: 'Hammasi', all_cat: 'Barcha toifalar', all_status: 'Istalgan holat', show_hidden: 'Yashirinlarni ko‘rsatish',
  k_book: 'Kitob', k_video: 'Video', k_link: 'Havola', k_article: 'Maqola', k_course: 'Kurs',
  s_wish: 'O‘qimoqchiman', s_reading: 'O‘qiyapman', s_done: 'O‘rganilgan', s_none: 'Holatsiz',
  l_basic: 'Boshlang‘ich', l_mid: 'O‘rta', l_adv: 'Ilg‘or',
  rec_title: 'Menga tavsiya etiladi', rec_sub: 'O‘sish zonalaringiz bo‘yicha materiallar', rec_gaps: 'O‘sish zonalari', rec_none: 'Hozircha tavsiyalar yo‘q: kompetensiyalar bo‘yicha baholar paydo bo‘lgach chiqadi.',
  develops: 'Rivojlantiradi', watch: 'Ko‘rish', open: 'Ochish', read: 'Havolani ochish', no_link: 'havolasiz', empty: 'Hech narsa topilmadi.', err: 'Yuklab bo‘lmadi. Qayta urinib ko‘ring.',
  f_new: 'Yangi material', f_edit: 'Material', f_kind: 'Turi', f_title: 'Nomi', f_author: 'Muallif', f_url: 'Havola (ixtiyoriy)', f_descr: 'Tavsif', f_cat: 'Toifa', f_comp: 'Kompetensiya (tavsiyalar uchun)', f_comp_none: 'Bog‘lanmagan', f_tags: 'Teglar (vergul bilan)', f_level: 'Daraja', f_level_none: 'Ko‘rsatilmagan', f_active: 'Xodimlarga ko‘rsatish',
  f_preview: 'Havola ko‘rinishi', f_prev_video: 'Video sahifaga joylanadi', f_prev_mp4: 'Video fayl sahifada ijro etiladi', f_prev_link: 'Havola bo‘yicha ochiladi', f_prev_bad: 'Havola https:// bilan boshlanishi kerak', f_prev_none: 'Havola yo‘q: kartochkada «Ochish» tugmasi bo‘lmaydi',
  st_points: 'Ballar', st_books: 'Kitoblar', st_video: 'Video va maqolalar', st_level: 'Mening darajam', lv_0: 'Yangi', lv_1: 'O‘quvchi', lv_2: 'Bilimdon', lv_3: 'Mutaxassis', lv_4: 'Ustoz',
  ladder: 'Darajalar', ladder_sub: 'Kitob — 1 ball, kurs — 3, video va maqola — ¼ dan. Daraja mukofotlarini keyinroq qo‘shamiz.', need: 'ball', lv_now: 'Hozir', lv_open: 'Ochilgan', lv_lock: 'Yopiq', lv_left: 'Keyingi darajagacha: {n}', lv_top: 'Siz eng yuqori darajadasiz',
  new_badge: 'Yangi nishon!', see_badges: 'Nishonlarim', close: 'Yopish',
  going: 'Hozir jarayonda', going_none: 'Materialda «O‘qiyapman» ni belgilang — u shu yerda chiqadi.', catalog: 'Katalog', pts: 'ball',
  q_title: 'Bilimni tekshirish', q_rule: '«O‘rganilgan» deb hisoblanishi uchun {t} ta savoldan kamida {p} tasiga to‘g‘ri javob bering.', q_send: 'Tekshirish', q_pass: 'Test topshirildi: {s} / {t}. Material o‘rganilgan deb belgilandi.', q_fail: 'To‘g‘ri: {s} / {t}, kerak: {p}.', q_left: 'Bugun qolgan urinishlar: {n}. Materialni qayta o‘qib, yana urinib ko‘ring.', q_limit: 'Bugungi urinishlar tugadi. Ertaga qaytib keling.',
  q_do: 'Testni topshirish', q_has: 'test bor', q_edit: 'Material uchun mini-test', q_quiz_btn: 'Test', q_q_ru: 'Savol (RU)', q_q_uz: 'Savol (UZ, bo‘sh bo‘lishi mumkin)', q_opt: 'Variant', q_correct: 'To‘g‘ri javob', q_del_opt: 'Variantni olib tashlash', q_del: 'Savolni o‘chirish', q_add: 'Savol', q_ai: 'AI qoralamasi', q_ai_off: 'AI hozir mavjud emas.', q_ai_bad: 'AI uddalay olmadi — qayta urinib ko‘ring.', q_draft: 'AI qoralamasi: har bir savol va to‘g‘ri javobni tekshiring — model kitobning o‘zini o‘qimagan. «Saqlash» ni bosmaguncha hech narsa o‘zgarmaydi.', q_remove: 'Testni olib tashlash', q_bad: '3 tadan 10 tagacha savol, har birida 2–5 ta turli variant va belgilangan to‘g‘ri javob bo‘lishi kerak.',
  f_save: 'Saqlash', f_cancel: 'Bekor qilish', f_err: 'Nom va havolani tekshiring', note_ph: 'O‘zingiz uchun eslatma (ixtiyoriy)',
};

export function lt(key: string, vars?: Record<string, string | number>): string {
  let s = (app.lang === 'uz' && uz[key]) || ru[key] || key;
  if (vars) for (const [k, v] of Object.entries(vars)) s = s.split(`{${k}}`).join(String(v));
  return s;
}
export const ln = (o: { ru: string; uz: string } | null | undefined) => (o ? (app.lang === 'uz' && o.uz) || o.ru : '');
