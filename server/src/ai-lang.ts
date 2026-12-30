// На каком языке отвечать в окне «Спросить ИИ»: на языке вопроса, а не интерфейса. Определяем без модели — бесплатно и одинаково для готовых фраз, базы знаний и ИИ.
import { flat } from './ai-actions.js';

export type Lang = 'ru' | 'uz';
const set = (s: string) => new Set(s.split(/\s+/).map(flat));
// слова, по которым язык виден в любой письменности: «канака», «nima» — узбекский, «kak», «что» — русский
const UZ = set(`nima nega nimaga nimalar qanday qanaqa qalay qaysi qayer qayerda qayerga qayerdan qachon qancha necha nechta nechi kim kimsan kimsiz men sen siz biz ular mening meni menga menda sening seni senga sizga bizda bizga unga uni bu shu
  va bilan uchun ham lekin yoki agar kerak kerakmi mumkin mumkinmi mumkinmas emas yoq bor bormi boladi bolmaydi bolsa boldi qil qilay qilish qilib qilsa qilaman qiladi qiling ber bering berish ayt ayting xato xatosi xatolik salom assalomu alaykum rahmat raxmat iltimos yaxshi
  bugun ertaga kecha hozir soat kun mijoz mijozga ishlamayapti ishlamaydi muzlatgich changyutgich konditsioner kir yuvish mashina mashinasi kafolat narxi chegirma tanaffus rahbarim tugadi yordam chiqdi chiqyapti deyapti nma nmaga qande qanaqasiga`);
const RU = set(`как что чо чё где куда когда почему зачем кто какой какая какие какое сколько можно нельзя нужно надо делать сделать если или это этот меня мне мой моя мои у нас вас вы ты мы есть нет не при для работает включается клиент клиенту привет здравствуйте спасибо пожалуйста помоги скажи ошибка гарантия сегодня завтра`);
// названия и сокращения языка не выдают: «Samsung», «Wi-Fi», «KPI»
const NEUTRAL = set(`samsung lg artel shivaki bosch beko indesit ariston haier hisense midea xiaomi apple iphone philips panasonic sony toshiba gorenje electrolux whirlpool avalon roison goodwell premier darian dariana luxury servis service
  wifi wi-fi tv smart led oled qled hdmi usb pin sim crm kpi hr sms ai ok okay hi hello error err kod код model модель`);
const UZ_LETTER = /[ўқғҳ]/iu;
const UZ_TAIL = /(?:yapti|yapman|yapsiz|mayman|maydi|magan|laman|larni|larga|imiz|ingiz|mokchi|kanmi)$/;

/** Язык одной фразы; null — по ней не понять («E03», «Samsung»). */
export function langOf(text: string): Lang | null {
  let uz = 0, ru = 0, cyr = 0, lat = 0;
  for (const m of text.matchAll(/[\p{L}\p{N}'’‘ʻʼ`-]+/gu)) {
    const raw = m[0], w = flat(raw);
    if (/\d/.test(raw) || !/\p{L}/u.test(raw) || NEUTRAL.has(w)) continue;      // коды, модели, марки
    if (UZ_LETTER.test(raw) || UZ.has(w) || (w.length > 6 && UZ_TAIL.test(w))) uz++;
    else if (RU.has(w)) ru++;
    if (/[а-яёўқғҳ]/iu.test(raw)) cyr++; else if (/[a-z]/i.test(raw)) lat++;
  }
  if (uz !== ru) return uz > ru ? 'uz' : 'ru';
  return cyr === lat ? null : cyr > lat ? 'ru' : 'uz';
}

/** Язык ответа: по фразе, а если по ней не понять — по предыдущим (сначала свежие), затем язык интерфейса. */
export function replyLang(said: (string | undefined)[], ui: string): Lang {
  for (const s of said) { const l = s ? langOf(s) : null; if (l) return l; }
  return ui === 'uz' ? 'uz' : 'ru';
}
