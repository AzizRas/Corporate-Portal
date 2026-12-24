// .ods va .xlsx faylining birinchi varag'ini satrlar massiviga aylantiradi.
import { strFromU8, unzipSync } from 'fflate';
import { SaxesParser } from 'saxes';
import { UserError } from './errors.js';
import { phones } from './phone.js';

const LIMIT = 600 * 1024 * 1024;

function unzip(buf, wanted) {
  let size = 0;
  try {
    return unzipSync(new Uint8Array(buf), {
      filter: (f) => {
        if (!wanted.test(f.name)) return false;
        size += f.originalSize;
        if (size > LIMIT) throw new UserError('Fayl juda katta', 'Файл слишком большой');
        return true;
      },
    });
  } catch (e) {
    if (e instanceof UserError) throw e;
    throw new UserError('Faylni ochib bo‘lmadi. .ods yoki .xlsx fayl yuklang', 'Файл не открывается. Загрузите .ods или .xlsx');
  }
}

function xml(bytes, { open, close, text }) {
  const p = new SaxesParser();
  // ba'zi eksportlar xlsx teglarini «x:» prefiksi bilan yozadi
  const plain = (fn) => (t) => fn(t.name.startsWith('x:') ? { ...t, name: t.name.slice(2) } : t);
  if (open) p.on('opentag', plain(open));
  if (close) p.on('closetag', plain(close));
  if (text) p.on('text', text);
  try {
    p.write(strFromU8(bytes)).close();
  } catch (e) {
    if (e instanceof UserError) throw e;
    throw new UserError('Fayl buzilgan', 'Файл повреждён');
  }
}

function ods(content) {
  const rows = [];
  let row, cell, repeat = 1, inText = 0, sheet = 0;
  xml(content, {
    open: (t) => {
      if (t.name === 'table:table') sheet++;
      if (sheet > 1) return;
      if (t.name === 'table:table-row') row = [];
      else if (t.name === 'table:table-cell' || t.name === 'table:covered-table-cell') {
        cell = '';
        repeat = Math.min(Number(t.attributes['table:number-columns-repeated'] ?? 1), 100);
      } else if (t.name === 'text:p') inText++;
      else if (t.name === 'text:s' && inText) cell += ' ';
    },
    text: (s) => {
      if (inText && sheet === 1) cell += s;
    },
    close: (t) => {
      if (sheet > 1) return;
      if (t.name === 'text:p') inText--;
      else if (t.name === 'table:table-cell' || t.name === 'table:covered-table-cell') {
        for (let i = 0; i < repeat; i++) row.push(cell);
      } else if (t.name === 'table:table-row' && row.some(Boolean)) rows.push(row);
    },
  });
  return rows;
}

const column = (ref) => [...ref.replace(/\d+$/, '')].reduce((n, c) => n * 26 + c.charCodeAt(0) - 64, 0) - 1;

function xlsx(files) {
  const shared = [];
  if (files['xl/sharedStrings.xml']) {
    let cur = '', on = false;
    xml(files['xl/sharedStrings.xml'], {
      open: (t) => {
        if (t.name === 'si') cur = '';
        if (t.name === 't') on = true;
      },
      text: (s) => {
        if (on) cur += s;
      },
      close: (t) => {
        if (t.name === 't') on = false;
        if (t.name === 'si') shared.push(cur);
      },
    });
  }
  const first = Object.keys(files).filter((n) => n.startsWith('xl/worksheets/')).sort((a, b) => a.localeCompare(b, 'en', { numeric: true }))[0];
  const rows = [];
  let row, type, at, value, on = false;
  xml(files[first], {
    open: (t) => {
      if (t.name === 'row') row = [];
      else if (t.name === 'c') {
        type = t.attributes.t;
        at = t.attributes.r ? column(t.attributes.r) : row.length;
        value = '';
      } else if (t.name === 'v' || t.name === 't') on = true;
    },
    text: (s) => {
      if (on) value += s;
    },
    close: (t) => {
      if (t.name === 'v' || t.name === 't') on = false;
      else if (t.name === 'c' && at < 100) row[at] = type === 's' ? shared[Number(value)] ?? '' : value;
      else if (t.name === 'row' && row.some(Boolean)) rows.push(Array.from(row, (v) => v ?? ''));
    },
  });
  return rows;
}

export function readSheet(buf) {
  const files = unzip(buf, /^(content\.xml|xl\/sharedStrings\.xml|xl\/worksheets\/[^/]+\.xml)$/);
  if (files['content.xml']) return ods(files['content.xml']);
  if (Object.keys(files).some((n) => n.startsWith('xl/worksheets/'))) return xlsx(files);
  throw new UserError('Faylni ochib bo‘lmadi. .ods yoki .xlsx fayl yuklang', 'Файл не открывается. Загрузите .ods или .xlsx');
}

/** DCRM'dagi xodim nomi: ichiga yozilgan telefon olib tashlanadi, «Оператор 5 - operator Ism» → «Оператор 5 · Ism». */
const PHONE = /\+\d(?:[\s()-]*\d){6,}|\d{7,}|(?<!\d)\d{2}[\s-]\d{3}[\s-]\d{2}[\s-]\d{2}(?!\d)/g;

/** Erkin matn (tavsif, izoh): telefon raqamlari olib tashlanadi. */
export const cleanText = (s) => String(s ?? '').replace(PHONE, ' ').replace(/\s+/g, ' ').trim().slice(0, 500);

export const cleanName = (s) => s
  .replace(PHONE, ' ')
  .replace(/^(\S+ \d+)(?:\s*-)?\s*operator\s+/i, '$1 · ')
  .replace(/\s+/g, ' ')
  .trim()
  .slice(0, 100);

/** DCRM fayli → arizalar. Mijoz ismi o'qilmaydi; telefon faqat qidiruv kodi uchun (phone.js). */
export function readRequests(buf) {
  const [head, ...rows] = readSheet(buf);
  // DCRM faylining sarlavhalari ruscha yoki o'zbekcha (lotin) bo'lishi mumkin
  const need = { id: 'ID', received: 'Дата приема', deadline: 'Дедлайн', kind: 'Тип', status: 'Статус', filial: 'Филиал', brand: 'Бренд' };
  const uz = { id: 'id', received: 'qabul qilingan sana', deadline: 'muddati', kind: 'turi', status: 'holat', filial: 'filial', brand: 'brend' };
  const names = (head ?? []).map((h) => h.trim().toLowerCase().replace(/ё/g, 'е'));
  const find = (ru, uzbek) => { const i = names.indexOf(ru); return i >= 0 ? i : names.indexOf(uzbek); };
  const col = Object.fromEntries(Object.entries(need).map(([k, n]) => [k, find(n.toLowerCase(), uz[k])]));
  const missing = Object.keys(need).filter((k) => col[k] < 0).map((k) => need[k]);
  if (missing.length) throw new UserError(`Faylda ustun yetishmayapti: ${missing.join(', ')}`, `В файле не хватает столбцов: ${missing.join(', ')}`);
  if (!rows.length) throw new UserError('Faylda ariza yo‘q', 'В файле нет заявок');

  // operator, yopilgan sana va telefon ustunlari ixtiyoriy
  const phone = find('номер телефона клиента', 'mijoz telefon raqami');
  const closed = find('дата закрытия', 'yopilish sanasi');
  const creator = find('создатель', 'yaratgan');
  // texnika turi («Товар»), model va tavsif («Подробности») ustunlari ixtiyoriy
  const extra = { product: find('товар', 'mahsulot'), model: find('модель', 'model'), description: find('подробности', 'batafsil') };
  return checkRequests(rows.map((r) => ({ ...Object.fromEntries(Object.keys(need).map((k) => [k, r[col[k]]])), creator: r[creator], closed: r[closed], phone: r[phone], ...Object.fromEntries(Object.entries(extra).map(([k, i]) => [k, r[i]])) })), (n) => [`${n + 2}-qator`, `Строка ${n + 2}`]);
}

/** Fayldan ham, DCRM API'dan ham kelgan arizalar shu yerda tekshiriladi. */
export function checkRequests(items, where) {
  const need = { received: 'Дата приема', deadline: 'Дедлайн', status: 'Статус', filial: 'Филиал', brand: 'Бренд' };
  const byId = new Map();
  let repeated = 0;
  for (const [n, r] of items.entries()) {
    const get = (k) => String(r[k] ?? '').replace(/\s+/g, ' ').trim();
    const bad = (what) => { const [uz, ru] = where(n); return new UserError(`${uz}: ${what} noto‘g‘ri`, `${ru}: неверно указано «${what}»`); };
    const id = get('id').replace(/\.0+$/, '');
    if (!/^\d{1,15}$/.test(id)) throw bad('ID');
    const req = { id, kind: get('kind'), status: get('status'), filial: get('filial'), brand: get('brand'), creator: cleanName(String(r.creator ?? '')) };
    for (const k of ['received', 'deadline']) {
      req[k] = toDate(get(k));
      if (!req[k]) throw bad(need[k]);
    }
    // bo'sh yoki «01.01.0001» bo'lsa — noma'lum
    const closed = toDate(get('closed'));
    req.closed = closed >= req.received ? closed : null;
    // faqat DCRM'dan keladi; fayl yuklashda noma'lum
    req.delivery = typeof r.delivery === 'boolean' ? r.delivery : null;
    req.product = get('product').slice(0, 100);
    req.model = get('model').slice(0, 100);
    req.description = cleanText(r.description);
    req.phones = phones(r.phone);
    for (const k of ['status', 'filial', 'brand']) if (!req[k] || req[k].length > 100) throw bad(need[k]);
    if (byId.has(id)) repeated++;
    byId.set(id, req);
  }
  return { requests: [...byId.values()], repeated };
}

/** 09.12.2026, 2026-12-09 yoki Excel sana raqami → 2026-12-09 */
export function toDate(s) {
  let m = /^(\d{1,2})\.(\d{1,2})\.(\d{4})/.exec(s);
  let iso = m ? `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}` : /^\d{4}-\d\d-\d\d/.exec(s)?.[0];
  if (!iso && /^\d{5}(\.\d+)?$/.test(s)) iso = new Date(Date.UTC(1899, 11, 30) + Math.floor(Number(s)) * 86400000).toISOString().slice(0, 10);
  if (!iso) return null;
  const d = new Date(`${iso}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === iso ? iso : null;
}
