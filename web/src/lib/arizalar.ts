// Доступ к заявкам в карточке сотрудника: названия ролей и подтверждение, когда регион уже занят другим менеджером.
import { ApiError } from './api';
import { confirmBox } from './dialog.svelte';

export interface ArizaAccess { role: string | null; regions: number[]; brands: number[]; lines: { brand_id: number; ext: string }[] }
export const emptyAccess = (): ArizaAccess => ({ role: null, regions: [], brands: [], lines: [] });

export const ARIZA_ROLES: [string, string, string][] = [
  ['manager', 'Региональный менеджер', 'Hududiy menejer'], ['senior', 'Старший региональный менеджер', 'Katta hududiy menejer'],
  ['operator', 'Оператор', 'Operator'], ['supervisor', 'Супервайзер', 'Supervayzer'], ['brand', 'Бренд-менеджер', 'Brend menejer'], ['akt', 'Наблюдатель АКТ', 'AKT kuzatuvchi'], ['admin', 'Администратор заявок', 'Arizalar administratori'],
];
export const arizaRoleLabel = (role: string, uz: boolean): string => { const r = ARIZA_ROLES.find(([c]) => c === role); return r ? r[uz ? 2 : 1] : role; };

export const arizaError = (code: string, uz: boolean): string | null => ({
  region_taken: uz ? 'Tanlangan hudud boshqa menejerda' : 'Выбранный регион закреплён за другим менеджером',
  ext_taken: uz ? 'Bu ichki raqam boshqa operatorga biriktirilgan' : 'Этот внутренний номер закреплён за другим оператором',
  invalid_arizalar: uz ? 'Arizalar bo‘limidagi maydonlarni tekshiring: ichki raqam faqat raqamlardan iborat' : 'Проверьте поля доступа к заявкам: внутренний номер — только цифры',
} as Record<string, string>)[code] ?? null;

/** Отправляет send(false); если регионы заняты — спрашивает и повторяет send(true). Отказ оставляет исходную ошибку: форма остаётся открытой. */
export async function withTakeover<T>(uz: boolean, send: (takeover: boolean) => Promise<T>): Promise<T> {
  try { return await send(false); }
  catch (e) {
    if (!(e instanceof ApiError) || e.code !== 'region_taken') throw e;
    const list = (e.body.taken as { name: string; user_name: string }[]).map((r) => `${r.name} — ${r.user_name}`).join(', ');
    if (!(await confirmBox(uz ? `Hududlar hozir boshqa menejerda: ${list}. O‘tkazilsinmi?` : `Регионы сейчас у другого менеджера: ${list}. Передать?`, { ok: uz ? 'O‘tkazish' : 'Передать' }))) throw e;
    return send(true);
  }
}
