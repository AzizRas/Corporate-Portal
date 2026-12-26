// «Запросы в работе» (request-drafts): обращения, которые в DCRM ещё не стали заявками. Только просмотр, в подсчёт заявок не входят.
// Имя, телефоны и адрес клиента в базу не пишутся: они живут в памяти процесса и после перезапуска приходят из DCRM заново.
import type pg from 'pg';
import { audit } from './data.js';
import { tx } from './db.js';
import { UserError } from './errors.js';
import { cleanName, cleanText, readSheet } from './sheet.js';

interface Note { at: string | null; by: string; text: string }
interface Secret { client: string; clientCode: string; phone: string; phone2: string; address: string; description: string; cancelReason: string; comments: Note[] }
export interface Draft { row: Record<string, unknown> & { id: number }; secret: Secret }
/** Данные клиентов: только в памяти, ни в базу, ни в журналы. */
export const secrets = new Map<string, Secret>();

const PAGE = 50;
const text = (v: unknown, max = 200) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
/** Время в DCRM ташкентское: «30-09-2026 18-19-32», «30.09.2026 18:19» или ISO. */
export function draftTime(v: unknown): string | null {
  const s = text(v, 40), m = /^(\d\d)[-.](\d\d)[-.](\d{4})(?:[ T](\d\d)[-:](\d\d)(?:[-:](\d\d))?)?/.exec(s);
  const d = new Date(m ? `${m[3]}-${m[2]}-${m[1]}T${m[4] ?? '00'}:${m[5] ?? '00'}:${m[6] ?? '00'}+05:00` : /^\d{4}-\d\d-\d\dT[\d:.]+$/.test(s) ? `${s}+05:00` : s);
  return !s || Number.isNaN(d.getTime()) || d.getUTCFullYear() < 2000 ? null : d.toISOString();   // «01.01.0001» — пустая дата
}
const draftDay = (v: unknown) => { const at = draftTime(v); return at && new Date(Date.parse(at) + 5 * 36e5).toISOString().slice(0, 10); };
const yes = (v: unknown) => v === true || /^(ha|да|yes|true)$/i.test(text(v));
const number = (v: unknown) => (/^\d{1,15}$/.test(text(v)) ? Number(text(v)) : null);

function draft(r: Record<string, any>, where: [string, string]): Draft {
  const id = number(r.id), created = draftTime(r.created);
  if (id === null) throw new UserError(`${where[0]}: ID noto‘g‘ri`, `${where[1]}: неверный ID`);
  if (!created) throw new UserError(`${where[0]}: yaratilgan vaqt noto‘g‘ri`, `${where[1]}: неверное время создания`);
  const comments: Note[] = (Array.isArray(r.comments) ? r.comments : text(r.comments, 2000) ? [{ comment: r.comments }] : [])
    .map((c: any) => ({ at: draftTime(c.postTime), by: text(`${c.firstName ?? ''} ${c.lastName ?? ''}`), text: text(c.comment, 2000) })).filter((c: Note) => c.text);
  return {
    row: {
      id, created_at: created, client_type: text(r.clientType), brand: text(r.brand), product: text(r.product), model: text(r.model), kind: text(r.kind), status: text(r.status),
      amo_profile: text(r.amoProfile), amo_lead: text(r.amoLead, 40), registered: draftDay(r.registered), sold: draftDay(r.sold), description: cleanText(r.description),
      converted: yes(r.converted), request_id: number(r.requestId), closed_at: draftTime(r.closed), cancelled: yes(r.cancelled), cancel_reason: cleanText(r.cancelReason),
      comments: comments.map((c) => ({ at: c.at, by: cleanName(c.by), text: cleanText(c.text) })),
    },
    secret: { client: text(r.client), clientCode: text(r.clientCode, 40), phone: text(r.phone, 60), phone2: text(r.phone2, 60), address: text(r.address, 300), description: text(r.description, 2000), cancelReason: text(r.cancelReason, 500), comments },
  };
}

/** Ответ DCRM. Названия полей взяты из кода сайта DCRM; где возможны варианты, пробуем каждый (так же делает дашборд). */
export const fromApi = (items: any[]): Draft[] => items.map((r) => draft({
  id: r.id, created: r.createdTime, client: r.clientCardName, clientCode: r.clientCardCode ?? r.clientCode, clientType: r.clientCardType,
  phone: r.clientPhoneNumber, phone2: r.phone1 ?? r.draftPhone, address: r.clientAddress, product: r.itemGroup, brand: r.itemBrand, model: r.itemModel,
  kind: r.requestType, status: r.requestDraftStatus?.name ?? r.requestDraftStatus, amoProfile: r.amoCrmProfile ?? r.amoProfile, amoLead: r.amoCrmLeadId ?? r.amoLeadId ?? r.leadId,
  registered: r.registrationDate ?? r.regDate, sold: r.saleDate, description: r.description, converted: r.isConverted, requestId: r.requestId,
  closed: r.closedTime ?? r.closeTime, cancelled: r.isCanceled, cancelReason: r.cancelReason ?? r.canceledReason, comments: r.comments,
}, [`DCRM, so‘rov ${r.id}`, `DCRM, запрос ${r.id}`]));

const COLUMNS: Record<string, string> = {
  id: 'ID', created: 'Yaratilgan vaqt', clientCode: 'Mijoz kodi', client: 'Mijoz', clientType: 'Mijoz turi', phone: 'Telefon (mijoz)', phone2: 'Telefon (draft)', address: 'Manzil',
  product: 'Mahsulot guruhi', brand: 'Brend', model: 'Model', kind: 'So\'rov turi', status: 'Holati', amoProfile: 'amoCRM profil', amoLead: 'amoCRM lead ID', registered: 'Ro\'yxatdan o\'tgan sana',
  sold: 'Sotuv sanasi', description: 'Muammo tavsifi', converted: 'So\'rovga aylantirilgan', requestId: 'So\'rov ID', closed: 'Yopilgan vaqt', cancelled: 'Bekor qilingan', cancelReason: 'Bekor qilish sababi', comments: 'Izohlar',
};
const REQUIRED = ['id', 'created', 'converted', 'cancelled'];
const plain = (s: string) => s.trim().toLowerCase().replace(/[‘’ʻ`]/g, "'");

/** Файл выгрузки раздела «Jarayondagi so‘rovlar» из DCRM. */
export function fromSheet(buf: Buffer): Draft[] {
  const [head, ...rows] = readSheet(buf) as string[][];
  const names = (head ?? []).map(plain), col = Object.entries(COLUMNS).map(([k, n]) => [k, names.indexOf(plain(n))] as const);
  const missing = col.filter(([k, i]) => i < 0 && REQUIRED.includes(k)).map(([k]) => COLUMNS[k]).join(', ');
  if (missing) throw new UserError(`Bu «Jarayondagi so‘rovlar» fayli emas, ustun yetishmayapti: ${missing}`, `Это не выгрузка «Jarayondagi so‘rovlar»: нет столбцов ${missing}`);
  return rows.map((r, n) => draft(Object.fromEntries(col.map(([k, i]) => [k, r[i]])), [`${n + 2}-qator`, `Строка ${n + 2}`]));
}

/** full — полный список из DCRM: чего в нём нет, то там удалено. Файл может быть отфильтрован, поэтому ничего не удаляет. */
/** Имя, телефоны и адрес клиента — только в памяти процесса. */
export function keepSecrets(drafts: Draft[], full = true) {
  if (full) secrets.clear();
  for (const { row, secret } of drafts) secrets.set(String(row.id), secret);
}
export async function saveDrafts(pool: pg.Pool, drafts: Draft[], { full = false, user = null as string | null } = {}) {
  await tx(pool, async (c: pg.PoolClient) => {
    await c.query('SELECT pg_advisory_xact_lock(6)');
    const rows = [...new Map(drafts.map(({ row }) => [row.id, row])).values()];
    // принятый или отменённый запрос не возвращается в ожидание из-за старого файла
    await c.query(
      `INSERT INTO drafts AS d SELECT * FROM jsonb_populate_recordset(NULL::drafts, $1)
       ON CONFLICT (id) DO UPDATE SET client_type=excluded.client_type, brand=excluded.brand, product=excluded.product, model=excluded.model, kind=excluded.kind, status=excluded.status,
         amo_profile=excluded.amo_profile, amo_lead=excluded.amo_lead, registered=excluded.registered, sold=excluded.sold, description=excluded.description,
         converted=d.converted OR excluded.converted, request_id=COALESCE(excluded.request_id, d.request_id),
         closed_at=COALESCE(excluded.closed_at, d.closed_at, CASE WHEN excluded.converted AND NOT d.converted THEN now() END),
         cancelled=d.cancelled OR excluded.cancelled, cancel_reason=excluded.cancel_reason, comments=excluded.comments`, [JSON.stringify(rows)]);
    if (full) await c.query('DELETE FROM drafts WHERE NOT id = ANY($1)', [rows.map((r) => r.id)]);
    if (user) await audit(c, user, 'drafts.import', `Jarayondagi so‘rovlar fayli: ${rows.length} ta`);
  });
  keepSecrets(drafts, full);
  return { total: drafts.length };
}

export interface DraftFilter { status?: string; converted?: string; cancelled?: string; group?: string; brand?: string; q?: string; page?: number }
/** Новые сверху; пустой фильтр — все. Поиск по имени, телефону и адресу идёт по памяти. */
export async function listDrafts(pool: pg.Pool, { status = '', converted = '', cancelled = '', group = '', brand = '', q = '', page = 0 }: DraftFilter = {}) {
  const all = (await pool.query('SELECT * FROM drafts ORDER BY id DESC')).rows;
  const options = (key: string) => [...new Set<string>(all.map((d) => d[key]).filter(Boolean))].sort();
  const needle = q.trim().toLowerCase(), digits = needle.replace(/\D/g, '');
  const matches = (d: any) => {
    const s = secrets.get(d.id);
    return [d.id, d.request_id, d.amo_lead, d.model, s?.description ?? d.description, s?.client, s?.clientCode, s?.address].join(' ').toLowerCase().includes(needle)
      || (digits.length >= 7 && !!s && [s.phone, s.phone2].some((p) => p.replace(/\D/g, '').includes(digits)));
  };
  const list = all.filter((d) => (!status || d.status === status) && (!converted || d.converted === (converted === 'yes')) && (!cancelled || d.cancelled === (cancelled === 'yes'))
    && (!group || d.product === group) && (!brand || d.brand === brand) && (!needle || matches(d)));
  const pages = Math.max(1, Math.ceil(list.length / PAGE)), at = Math.min(page, pages - 1);
  return {
    statuses: options('status'), groups: options('product'), brands: options('brand'), total: list.length, page: at, pages,
    rows: list.slice(at * PAGE, (at + 1) * PAGE).map((d) => {
      const s = secrets.get(d.id);
      return {
        id: d.id, createdAt: d.created_at, clientType: d.client_type, group: d.product, brand: d.brand, model: d.model, kind: d.kind, status: d.status, amoProfile: d.amo_profile, amoLead: d.amo_lead,
        registered: d.registered, sold: d.sold, converted: d.converted, requestId: d.request_id, closedAt: d.closed_at, cancelled: d.cancelled,
        description: s?.description ?? d.description, cancelReason: s?.cancelReason ?? d.cancel_reason, comments: (s?.comments ?? d.comments) as Note[],
        client: s ? { name: s.client, code: s.clientCode, phones: [...new Set([s.phone, s.phone2].filter(Boolean))], address: s.address } : null,   // null — из DCRM ещё не приходило
      };
    }),
  };
}
