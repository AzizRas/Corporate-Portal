// Подключение модуля заявок: своя схема и свой разбор типов.
// Портал читает bigint как число, а правила дашборда сравнивают номера заявок как строки: на общем пуле каждая заявка выглядела бы новой.
import pg from 'pg';
import { config } from '../config.js';
import { guardPool } from '../db.js';

export const sslFor = (url: string) => (/localhost|127\.0\.0\.1|railway\.internal/.test(url) ? false : { rejectUnauthorized: false });
const asText = (v: string) => v;
const types = { getTypeParser: (oid: number, format?: any) => ([20, 1082, 1700].includes(oid) ? asText : pg.types.getTypeParser(oid, format)) } as pg.CustomTypesConfig;

/** jit=off: у коротких запросов компиляция дольше самого запроса. Общие таблицы портала указываются явно: public.users. */
export const createArizaPool = (url = config.databaseUrl) => guardPool(new pg.Pool({ connectionString: url, ssl: sslFor(url), max: 6, types, options: '-c search_path=arizalar -c jit=off' }), 'заявки');

let shared: pg.Pool | null = null;
export const arizaPool = () => (shared ??= createArizaPool());
export const closeArizaPool = async () => { const p = shared; shared = null; await p?.end(); };
