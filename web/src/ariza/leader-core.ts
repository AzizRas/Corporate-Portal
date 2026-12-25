// Расчёты карты руководителя без DOM: перенесены из дашборда (leader-share.js), числа обязаны совпадать.
import { sumOpen, type Row } from './map-core';

export interface LeaderBrand { id: number; name: string; logo: number | null; uploaded: string | null; src?: string }
export interface LeaderData { today: string; updated: string | null; days: number; token?: string | null; regions: { id: number; name: string }[]; brands: LeaderBrand[]; rows: { region: number | null; brand_id: number; open: number; overdue: number }[]; incoming: { region: number | null; brand_id: number; day: string; n: number }[] }

/** brand 0 — все бренды. */
export const chosen = (d: LeaderData, brand: number) => { const ids = new Set(d.brands.filter((b) => !brand || b.id === brand).map((b) => b.id)); return d.rows.filter((r) => ids.has(r.brand_id)); };
/** По регионам: open — все незакрытые, overdue — из них просроченные. */
export const leaderStats = (d: LeaderData, brand: number) => { const rows = chosen(d, brand); return d.regions.map(({ id, name }) => ({ id, name, ...sumOpen(rows.filter((r) => r.region === id)) }) as Row); };
/** Бренды: больше просроченных — выше, при равенстве — у кого больше заявок. */
export const brandRank = (d: LeaderData) => d.brands.map((b) => ({ ...b, ...sumOpen(d.rows.filter((r) => r.brand_id === b.id)) })).sort((a, b) => b.overdue - a.overdue || b.open - a.open);
export const isEmpty = (d: LeaderData) => !d.updated && !d.brands.some((b) => b.uploaded) && !d.incoming.length;
/** Ключ стоит после #: браузер не отправляет его серверу в адресе. */
export const leaderLink = (token: string) => `${location.origin}/rahbar#${token}`;
