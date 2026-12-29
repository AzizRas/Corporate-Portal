// Общее для страниц «Заявки клиентов»: слова, ошибки, подписи статусов, сжатие фото.
import { dtf } from '../lib/dtf';
import { api, ApiError } from '../lib/api';
import { app } from '../lib/state.svelte';
import { addToast } from '../lib/alerts.svelte';

export const t = (ru: string, uz: string) => (app.lang === 'uz' ? uz : ru);
export const role = () => app.user?.arizalar_role ?? '';
export const isManager = () => role() === 'manager';
export const canAsk = () => ['admin', 'senior', 'supervisor', 'operator'].includes(role());

export interface ArizaState { role: string; readOnly: boolean; phone: boolean; /** бренды, у которых есть логотип */ brands?: { id: number; name: string; logo: number }[]; day: string | null; today: string; regions: number | null; /** только руководству: идёт ли обмен с DCRM */ sync: { on: boolean; at: string | null; error: { ru: string; uz: string } | null } | null }
export const st = $state({ cur: null as ArizaState | null });
/** Вкладка может быть открыта сутками: после полуночи «сегодня» уже другое. */
export const stale = () => !st.cur || st.cur.today !== dtf('en-CA', { timeZone: 'Asia/Tashkent' }).format(new Date());
export const loadState = async () => { st.cur = await api.get<ArizaState>('/api/ariza/state'); };

export const errText = (e: unknown): string => (e instanceof ApiError
  ? e.body?.message ?? (e.code === 'ariza_import_closed' ? t('Загрузка откроется после последней копии дашборда', 'Yuklash dashboarddan yakuniy ko‘chirishdan keyin ochiladi') : e.code === 'ariza_read_only' ? t('Пока изменения вносятся в дашборде заявок', 'Hozircha o‘zgarishlar arizalar dashboardida kiritiladi') : t('Не получилось. Попробуйте ещё раз.', 'Bajarib bo‘lmadi. Qayta urinib ko‘ring.'))
  : t('Нет связи с сервером', 'Server bilan aloqa yo‘q'));

export const dmy = (d: string) => d.split('-').reverse().join('.');
export const addDays = (d: string, n: number) => new Date(Date.parse(`${d}T00:00:00Z`) + n * 864e5).toISOString().slice(0, 10);
export const regionName = (r: { region_id?: number; regionId?: number | null; region: string }) => ((r.region_id ?? r.regionId) ? r.region : t('Без региона', 'Hududsiz'));
const PLACES: Record<string, string> = { 'Toshkent viloyati': 'Ташкентская область', 'Toshkent vil.': 'Ташкентская обл.', 'Toshkent shahri': 'город Ташкент', 'Toshkent sh.': 'г. Ташкент', Namangan: 'Наманган', Andijon: 'Андижан', 'Farg‘ona': 'Фергана', Samarqand: 'Самарканд', Buxoro: 'Бухара', Navoiy: 'Навои', Xorazm: 'Хорезм', 'Qoraqalpog‘iston': 'Каракалпакстан', Qashqadaryo: 'Кашкадарья', Surxondaryo: 'Сурхандарья', Jizzax: 'Джизак', Sirdaryo: 'Сырдарья', 'QOZOG‘ISTON': 'КАЗАХСТАН', 'QIRG‘IZISTON': 'КЫРГЫЗСТАН', TOJIKISTON: 'ТАДЖИКИСТАН', TURKMANISTON: 'ТУРКМЕНИСТАН', 'AFG‘ONISTON': 'АФГАНИСТАН', 'Orol dengizi': 'Аральское море' };
/** Название места на карте: в базе узбекское, в русском интерфейсе — русское. */
export const place = (name: string) => (app.lang === 'uz' ? name : PLACES[name] ?? name);
/** Сколько ждут ответа. */
export const waited = (iso: string) => { const h = Math.max(0, Math.floor((Date.now() - Date.parse(iso)) / 36e5)); return h < 1 ? t('меньше часа', '1 soatdan kam') : h < 48 ? `${h} ${t('ч', 'soat')}` : `${Math.round(h / 24)} ${t('дн.', 'kun')}`; };
/** Строка заявки → карточка переписки о сроке (EtaCard). */
export const etaFromRow = (r: any) => ({ ...r.eta, request: r.id, requestStatus: r.status, open: r.open ?? true, age: Math.round((Date.parse(st.cur!.today) - Date.parse(r.received)) / 864e5), brand: r.brand, product: r.product, model: r.model, filial: r.filial, region: r.region, region_id: r.region_id ?? r.eta.regionId, received: r.received, description: r.description });
export const photoUrl = (file: string) => `/api/ariza/foto/${file}`;

export const CHOICES = ['notfound', 'cancelled'];
export const partStatus = (s: string) => ({ asked: t('Запрошена', 'So‘ralgan'), notfound: t('Не найдена', 'Topilmadi'), ordered: t('Заказана', 'Buyurtma berilgan'), arrived: t('Пришла', 'Keldi'), given: t('Передана мастеру', 'Ustaga berilgan'), cancelled: t('Отмена', 'Bekor') } as Record<string, string>)[s] ?? s;
export const aktStatus = (s: string) => ({ accepted: t('Принято', 'Qabul qilindi'), ready: t('Готово', 'Tayyor'), cancelled: t('Отменено', 'Bekor qilindi') } as Record<string, string>)[s] ?? s;
export const partTitle = (i: { kind: string; name: string; qty: number }) => (i.kind === 'firmware' ? t('Прошивка', 'Proshivka') : `${i.name} × ${i.qty}`);
export const CATS = ['urgent', 'repeat', 'overdue', 'info', 'other'];
export const catName = (c: string) => ({ urgent: t('Срочно', 'Juda zarur'), repeat: t('Клиент спрашивает снова', 'Mijoz qayta so‘radi'), overdue: t('Срок прошёл', 'Muddat o‘tdi'), info: t('Просто уточнить', 'Shunchaki aniqlashtirish'), other: t('Другое', 'Boshqa') } as Record<string, string>)[c] ?? c;
export const roleShort = (r: string | null) => ({ admin: t('администратор', 'admin'), senior: t('старший рег. менеджер', 'katta region menejer'), supervisor: t('супервайзер', 'supervayzer'), operator: t('оператор', 'operator'), manager: t('рег. менеджер', 'region menejer'), akt: t('наблюдатель АКТ', 'AKT kuzatuvchi') } as Record<string, string>)[r ?? ''] ?? '';

/** Фото уменьшается в браузере (длинная сторона 1600 px, JPEG): 5 МБ с телефона становятся ~300 КБ, координаты съёмки пропадают. */
export async function toJpeg(file: Blob): Promise<Blob> {
  const img = await createImageBitmap(file).catch(() => { throw new Error(t('Этот файл не открывается как фото', 'Bu faylni rasm sifatida ochib bo‘lmadi')); });
  const k = Math.min(1, 1600 / Math.max(img.width, img.height));
  const c = Object.assign(document.createElement('canvas'), { width: Math.round(img.width * k), height: Math.round(img.height * k) }), x = c.getContext('2d')!;
  x.fillStyle = '#fff'; x.fillRect(0, 0, c.width, c.height); x.drawImage(img, 0, 0, c.width, c.height);
  for (const quality of [0.8, 0.65, 0.5]) { const b = await new Promise<Blob | null>((done) => c.toBlob(done, 'image/jpeg', quality)); if (b && b.size <= 1.4 * 1024 * 1024) return b; }
  throw new Error(t('Фото слишком большое', 'Rasm juda katta'));
}
export const weekday = (d: string) => { const n = new Date(`${d}T00:00:00Z`).getUTCDay(); return t(['воскресенье', 'понедельник', 'вторник', 'среда', 'четверг', 'пятница', 'суббота'][n], ['yakshanba', 'dushanba', 'seshanba', 'chorshanba', 'payshanba', 'juma', 'shanba'][n]); };

/** «1 заявка, 2 заявки, 5 заявок»: в узбекском форма одна. */
export const many = (n: number, one: string, few: string, lots: string, uz: string) => { const a = n % 100, b = n % 10; return `${n} ${app.lang === 'uz' ? uz : a > 10 && a < 15 ? lots : b === 1 ? one : b > 1 && b < 5 ? few : lots}`; };
export const requests = (n: number) => many(n, 'заявка', 'заявки', 'заявок', 'ta ariza');
/** Обещанный день прошёл, а заявка открыта: новую дату менеджер называет в этом же запросе. */
export const isBroken = (r: any) => (r.open ?? true) && !r.superseded && r.status === 'answered' && r.promisedDate < st.cur!.today;
/** Обещание в силе, день ещё не прошёл: можно попросить ускорить, не дожидаясь срока. */
export const isPromised = (r: any) => (r.open ?? true) && !r.superseded && r.status === 'answered' && r.promisedDate >= st.cur!.today;
/** Просят ускорить: ответа ждут, а обещанный раньше день ещё не прошёл и остаётся в силе. */
export const standing = (r: any): string | null => (r.status === 'pending' && r.priorDate && r.priorDate >= st.cur!.today ? r.priorDate : null);
/** «Обещание нарушено, прошёл 1 день, 2-й раз». */
export const brokenText = (r: any) => { const n = Math.round((Date.parse(st.cur!.today) - Date.parse(r.promisedDate)) / 864e5); return `${t('Обещание нарушено', 'Va’da buzildi')}, ${app.lang === 'uz' ? `${n} kun o‘tdi` : `${n % 10 === 1 && n % 100 !== 11 ? 'прошёл' : 'прошло'} ${many(n, 'день', 'дня', 'дней', '')}`}${r.broken > 1 ? `, ${t(`${r.broken}-й раз`, `${r.broken}-marta`)}` : ''}`; };
export const asksText = (n: number) => t(`Клиент спрашивал ${many(n, 'раз', 'раза', 'раз', '')}`, `Mijoz ${n} marta so‘radi`);
/** Короткое сообщение в углу экрана, как в дашборде. */
let toastId = 0;
export const toast = (title: string) => { addToast({ key: `t${++toastId}`, title, ms: 4000 }); };
/** С какого дня стоит статус; у незавершённых — и сколько дней. */
export const since = (r: { statusDay: string; status: string; statusDays: number }) => `${dmy(r.statusDay)}${['given', 'cancelled'].includes(r.status) ? '' : ` · ${r.statusDays ? many(r.statusDays, 'день', 'дня', 'дней', 'kundan beri') : t('с сегодняшнего дня', 'bugundan')}`}`;
const HOUR = 36e5;
/** Время: сегодняшнее — только часы, иначе с датой. */
export const when = (iso: string) => {
  const day = dtf('en-CA', { timeZone: 'Asia/Tashkent' }), clock = new Date(iso).toLocaleTimeString('ru-RU', { timeZone: 'Asia/Tashkent', hour: '2-digit', minute: '2-digit' });
  const d = day.format(new Date(iso)); return d === day.format(new Date()) ? clock : `${dmy(d).slice(0, 5)} · ${clock}`;
};
export const longWait = (iso: string) => Date.now() - Date.parse(iso) >= 24 * HOUR;
export const reminded = (iso: string | null) => !!iso && Date.now() - Date.parse(iso) < 3 * HOUR;   // тот же срок проверяет сервер
/** Скорость ответа менеджера за 90 дней: «5 ч · ответов: 12». */
const hours = (h: number) => (h < 1 ? t('меньше часа', '1 soatdan kam') : h < 48 ? `${Math.round(h)} ${t('ч', 'soat')}` : `${Math.round(h / 24)} ${t('дн.', 'kun')}`);
export const speedText = (speed: Map<string, any>, name: string) => { const v = speed.get(name.trim().toLowerCase()); return v ? `${hours(v.hours)} · ${t(`ответов: ${v.answered}`, `${v.answered} ta javob`)}` : '—'; };
/** Пока раздел — копия дашборда, кнопки на своих местах, но вместо сохранения объясняем, где сейчас вносят. true — сохранять нельзя. */
export function viewOnly(): boolean {
  if (!st.cur!.readOnly) return false;
  toast(t('Пока только просмотр: изменения вносятся в дашборде заявок', 'Hozircha faqat ko‘rish: o‘zgarishlar arizalar dashboardida kiritiladi'));
  return true;
}
/** Окно поверх панели — прямо в body: внутри прокручиваемой панели нажатия уходили в таблицу под ним. */
export const onTop = (n: HTMLElement) => { document.body.append(n); return { destroy: () => n.remove() }; };
