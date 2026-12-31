// Звонки операторов из OnlinePBX по расписанию портала. До последней копии их приносит перенос из дашборда: опрос начинается после неё.
import { liveBus } from '../live.js';
import { getSetting, setSetting } from '../settings.js';
import { canImport } from './dcrm.js';
import { UserError } from './errors.js';
import { arizaPool } from './pool.js';
import type { ArizaEvent } from './notices.js';
import { pbxAccounts, pbxClient, syncBrand } from './pbx.js';

type Fault = { ru: string; uz: string };
type Account = { brand: string; domain: string; key: string; name: string };
type Client = ReturnType<typeof pbxClient>;
const KEY = 'ariza_pbx';

/** Неверный домен в настройках не мешает порталу запуститься: такой набор просто не опрашивается, причина — в журнале. */
export function accounts(env = process.env): Account[] {
  try { return pbxAccounts(env); } catch (e) { console.error('[ariza_pbx]', (e as Error).message); return []; }
}
/** Ошибки по брендам. В settings, а не в памяти: АТС опрашивает один экземпляр портала, показать нужно со всех. */
export const pbxErrors = () => getSetting<Record<string, Fault>>(KEY, {});

/** Один проход. Бренды независимы: если один не отвечает, остальные обновляются. */
export async function runPbx(list: { brand: string; client: Client }[], days: number): Promise<number> {
  if (!(await canImport())) return 0;
  const before = await pbxErrors(), errors: Record<string, Fault> = {};
  const added = await Promise.all(list.map(async ({ brand, client }) => {
    try { return await syncBrand(arizaPool(), brand, client, { days }); }
    catch (e) {
      const known = e instanceof UserError ? (e as UserError & { ru: string }) : null;
      errors[brand] = known ? { ru: known.ru, uz: known.message } : { ru: 'нет связи', uz: 'aloqa xatosi' };
      // повторяющаяся ошибка пишется один раз: опрос идёт каждые полминуты
      if (before[brand]?.ru !== errors[brand].ru) console.error(`[ariza_pbx] ${brand}:`, known ? known.ru : e);
      return 0;
    }
  }));
  const sorted = (o: Record<string, Fault>) => JSON.stringify(Object.keys(o).sort().map((k) => [k, o[k].ru, o[k].uz]));
  if (sorted(before) !== sorted(errors)) await setSetting(KEY, errors);
  const n = added.reduce((a, b) => a + b, 0);
  if (n) callsChanged();
  return n;
}
export const callsChanged = () => { liveBus.emit('ariza', { kind: 'calls', manager: null, to: [] } satisfies ArizaEvent); };

/** Клиенты АТС одни на процесс и помнят сеанс: опросом звонков и поиском записей пользуются вместе. */
let shared: Map<string, Client> | null = null;
export const pbxClients = () => (shared ??= new Map(accounts().map((a) => [a.brand, pbxClient(a)])));

/** Для планировщика; null — ни одной АТС не подключено. */
export function pbxJob(): { every: number; run: () => Promise<unknown> } | null {
  const list = [...pbxClients()].map(([brand, client]) => ({ brand, client })), env = process.env;
  if (!list.length) return null;
  return { every: Math.max(10, Number(env.ONPBX_INTERVAL) || 30) * 1000, run: () => runPbx(list, Math.max(1, Number(env.ONPBX_DAYS) || 62)) };
}
