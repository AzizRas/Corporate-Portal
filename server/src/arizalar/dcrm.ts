// Заявки из DCRM. Официального API нет: те же запросы, что делает сайт dcrm.uz (вход по cookie).
// Имя клиента из ответа о заявках не читается (о запросах в работе — см. drafts.ts), телефон превращается в код для поиска (phone.js).
import { createHash } from 'node:crypto';
import { liveBus } from '../live.js';
import { getSetting, setSetting } from '../settings.js';
import { importRequests, today } from './data.js';
import { type Draft, fromApi, keepSecrets, saveDrafts } from './drafts.js';
import { UserError } from './errors.js';
import { type ArizaEvent, dataMode } from './notices.js';
import { arizaPool } from './pool.js';
import { checkRequests } from './sheet.js';

const PAGE = 50_000, AGENT = 'qadam-portal';
export interface DcrmOptions { url: string; login: string; password: string; from: string; fetch?: typeof fetch }
export type Report = Awaited<ReturnType<typeof importRequests>>;

export function dcrmClient({ url, login, password, from, fetch: send = globalThis.fetch }: DcrmOptions) {
  const cookies = new Map<string, string>();
  let signedIn = false, blocked: UserError | null = null;

  const call = async (path: string, body?: unknown) => {
    const res = await send(`${url}/api/${path}`, {
      method: body ? 'POST' : 'GET', redirect: 'error', signal: AbortSignal.timeout(120_000),
      headers: {
        Accept: 'application/json', 'X-Client': 'web', 'User-Agent': AGENT,
        ...(body ? { 'Content-Type': 'application/json' } : {}),
        ...(cookies.size ? { Cookie: [...cookies].map(([k, v]) => `${k}=${v}`).join('; ') } : {}),
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    for (const line of res.headers.getSetCookie()) {
      const pair = line.split(';')[0], at = pair.indexOf('=');
      cookies.set(pair.slice(0, at), pair.slice(at + 1));
    }
    return res;
  };

  const signIn = async () => {
    // отклонённый вход не повторяем: после нескольких попыток DCRM блокирует учётную запись
    if (blocked) throw blocked;
    cookies.clear(); signedIn = false;
    const res = await call('auth', {
      userName: login, password,
      deviceId: createHash('sha256').update(`${AGENT}:${login}`).digest('hex').slice(0, 32),   // свой, отдельный от дашборда
      deviceInfo: { deviceType: 'desktop', os: 'server', browser: AGENT, vendor: '', model: '', language: 'uz', userAgent: AGENT },
    });
    const data = ((await res.json().catch(() => null)) as any)?.data;
    if (res.status >= 500) throw new UserError(`DCRM ishlamayapti (${res.status})`, `DCRM не работает (${res.status})`);
    if (!res.ok) blocked = new UserError(`DCRM’ga kirib bo‘lmadi (${res.status}): login va parolni tekshiring`, `Не удалось войти в DCRM (${res.status}): проверьте логин и пароль`);
    else if (data?.requiresTwoFactor) blocked = new UserError('DCRM hisobida ikki bosqichli tasdiqlash yoqilgan', 'В учётной записи DCRM включено двухэтапное подтверждение');
    else if (!cookies.size) blocked = new UserError('DCRM’ga kirib bo‘lmadi: sessiya berilmadi', 'Не удалось войти в DCRM: сеанс не выдан');
    if (blocked) throw blocked;
    signedIn = true;
  };

  const get = async (path: string): Promise<any> => {
    if (!signedIn) await signIn();
    let res = await call(path);
    if (res.status === 401) {
      if (!(await call('auth/refresh', {})).ok) await signIn();
      res = await call(path);
    }
    if (!res.ok) throw new UserError(`DCRM xato qaytardi (${res.status})`, `DCRM вернул ошибку (${res.status})`);
    return res.json();
  };

  return {
    /** «Jarayondagi so‘rovlar»: все запросы, включая принятые и отменённые. */
    async drafts(): Promise<Draft[]> {
      const body = await get(`request-drafts?${new URLSearchParams({ Skip: '0', PageSize: String(PAGE) })}`), data = Array.isArray(body) ? body : body?.data;
      if (!Array.isArray(data)) throw new UserError('DCRM javobi kutilgan shaklda emas', 'DCRM ответил в незнакомом виде');
      const total = body.totalCount ?? body.count ?? 0;
      if (total > data.length) throw new UserError(`DCRM javobi to‘liq emas: ${data.length} / ${total}`, `Ответ DCRM неполный: ${data.length} из ${total}`);
      if (!data.length) throw new UserError('DCRM’da jarayondagi so‘rov yo‘q', 'В DCRM нет запросов в работе');   // иначе пустой ответ стёр бы весь список
      return fromApi(data);
    },
    async requests(day = today()) {
      const { data, totalCount } = await get(`requests?${new URLSearchParams({ StartDate: from, EndDate: day, export: 'true', PageSize: String(PAGE) })}`);
      if (!Array.isArray(data)) throw new UserError('DCRM javobi kutilgan shaklda emas', 'DCRM ответил в незнакомом виде');
      if (totalCount > data.length) throw new UserError(`DCRM javobi to‘liq emas: ${data.length} / ${totalCount}`, `Ответ DCRM неполный: ${data.length} из ${totalCount}`);
      if (!data.length) throw new UserError('DCRM’da ariza yo‘q', 'В DCRM нет заявок');
      // только нужные поля, те же, что столбцы файла выгрузки
      const items = data.map((r: any) => ({ id: r.id, received: r.docDate, deadline: r.dueDate, kind: r.requestType, status: r.requestStatus, filial: r.branchName, brand: r.brand, creator: r.createdByUser, closed: r.closeTime, delivery: r.isDelivery, product: r.group, model: r.model, description: r.details ?? r.description, phone: r.clientPhoneNumber }));
      return checkRequests(items, (n: number) => [`DCRM, ariza ${items[n].id}`, `DCRM, заявка ${items[n].id}`]);
    },
  };
}

/** Загружать заявки можно только после последней копии: раньше следующая копия всё заменила бы, а без копий вообще — запретила бы сам перенос (см. copy.ts). */
export const canImport = async (): Promise<boolean> => (await arizaPool().query('SELECT EXISTS(SELECT 1 FROM copy_runs WHERE final) AS ok')).rows[0].ok;

/** Открытые страницы перечитают списки; если не изменилось ничего, их не беспокоим. */
export const announce = (r: Report) => { if (r.added || r.changed) liveBus.emit('ariza', { kind: 'data', manager: null, to: [] } satisfies ArizaEvent); };

export const syncOnce = async (client: ReturnType<typeof dcrmClient>): Promise<Report> => {
  const day = today();
  return importRequests(arizaPool(), 'DCRM', await client.requests(day), { apply: true, day, sync: true });
};

/** at — последнее удачное обновление. Хранится в settings: при нескольких экземплярах DCRM опрашивает один, а показать нужно всем. */
export interface SyncStatus { at: string | null; error: { ru: string; uz: string } | null }
const KEY = 'ariza_dcrm', DRAFTS = 'ariza_dcrm_drafts';
export const syncOn = (env = process.env) => Boolean(env.DCRM_LOGIN);
const statusOf = async (key: string) => ({ on: syncOn(), ...(await getSetting<SyncStatus>(key, { at: null, error: null })) });
export const syncStatus = () => statusOf(KEY);
export const draftStatus = () => statusOf(DRAFTS);

/** Настройки из переменных; null — опрос выключен. Ошибка в них не мешает порталу запуститься. */
export function dcrmConfig(env = process.env): (DcrmOptions & { every: number }) | null {
  if (!syncOn(env)) return null;
  const url = (env.DCRM_URL || 'https://www.dcrm.uz').replace(/\/+$/, ''), from = env.DCRM_FROM ?? '', bad = (what: string) => new UserError(`Sozlama noto‘g‘ri: ${what}`, `Неверная настройка: ${what}`);
  if (!env.DCRM_PASSWORD) throw bad('DCRM_PASSWORD');
  if (!/^\d{4}-\d\d-\d\d$/.test(from)) throw bad('DCRM_FROM (YYYY-MM-DD)');
  if (!url.startsWith('https://')) throw bad('DCRM_URL (https)');
  return { url, login: env.DCRM_LOGIN!, password: env.DCRM_PASSWORD, from, every: Math.max(1, Number(env.DCRM_INTERVAL) || 5) * 60_000 };
}

/** Один проход: после последней копии выполняет work. Ошибка не бросается, а запоминается под своим ключом: её видят на странице. */
async function pass<T>(key: string, work: () => Promise<T>): Promise<T | null> {
  if (!(await canImport())) return null;
  try {
    const r = await work();
    await setSetting(key, { at: new Date().toISOString(), error: null } satisfies SyncStatus);
    return r;
  } catch (e) {
    const known = e instanceof UserError ? (e as UserError & { ru: string }) : null;
    console.error(`[${key}]`, known ? known.ru : e);
    const { at } = await getSetting<SyncStatus>(key, { at: null, error: null });
    await setSetting(key, { at, error: known ? { ru: known.ru, uz: known.message } : { ru: 'Нет связи с DCRM', uz: 'DCRM bilan aloqa yo‘q' } } satisfies SyncStatus);
    return null;
  }
}

type Client = () => ReturnType<typeof dcrmClient>;
export async function runSync(client: Client): Promise<Report | null> {
  const r = await pass(KEY, () => syncOnce(client()));
  if (r) announce(r);
  return r;
}
/** Отдельно от заявок: если запросы в работе не пришли, заявки всё равно обновляются. */
export const runDrafts = (client: Client) => pass(DRAFTS, async () => saveDrafts(arizaPool(), await client().drafts(), { full: true }));

/** Для планировщика: как часто опрашивать и что делать; null — выключено. Клиент один на процесс: он помнит сеанс и отклонённый вход. */
export function dcrmJob(): { every: number; run: () => Promise<unknown> } | null {
  if (!syncOn()) return null;
  let client: ReturnType<typeof dcrmClient> | null = null;
  const make = () => (client ??= dcrmClient(dcrmConfig()!));
  let every = 300_000;
  try { every = dcrmConfig()!.every; } catch { /* причину покажет runSync */ }
  return { every, run: async () => {
    // при мосте заявки и запросы приносит дашборд; отсюда нужны только имя и телефон клиента, которых нет ни в одной базе
    if ((await dataMode()) === 'bridge') { try { keepSecrets(await make().drafts()); } catch (e) { console.error('[ariza_dcrm_drafts]', e instanceof UserError ? (e as any).ru : e); } return; }
    await runSync(make); await runDrafts(make);
  } };
}
