// Доступ к заявкам: роль, регионы, бренды и внутренний номер. Задаётся в карточке сотрудника и при оформлении нового.
import type { PoolClient } from 'pg';
import { q } from './db.js';

export const ARIZA_ROLES = ['admin', 'senior', 'supervisor', 'operator', 'manager', 'brand', 'akt'] as const;
export type ArizaRole = (typeof ARIZA_ROLES)[number];
export interface ArizaAccess { role: ArizaRole | null; regions: number[]; brands: number[]; lines: { brand_id: number; ext: string }[] }
export type RegionHolder = { id: number; name: string; user_id: number; user_name: string };

/** Ошибка, которую форма показывает словами; taken — занятые регионы и их менеджеры. */
export class ArizaError extends Error {
  constructor(public code: 'invalid_arizalar' | 'region_taken' | 'ext_taken', public status: number, public taken?: RegionHolder[]) { super(code); }
}

const isId = (x: unknown): x is number => Number.isInteger(x) && (x as number) > 0 && (x as number) <= 2147483647;
const ids = (v: unknown): number[] => {
  if (v == null) return [];
  if (!Array.isArray(v) || !v.every(isId)) throw new ArizaError('invalid_arizalar', 400);
  return [...new Set(v)];
};

/** Разбор тела запроса. Лишнее для роли отбрасывается: регионы — только у менеджера, бренды — у бренд-менеджера, номера — у оператора. */
export function parseArizaAccess(b: any): ArizaAccess {
  if (!b || typeof b !== 'object') throw new ArizaError('invalid_arizalar', 400);
  const role = (b.role || null) as ArizaRole | null;
  if (role !== null && !ARIZA_ROLES.includes(role)) throw new ArizaError('invalid_arizalar', 400);
  let lines: ArizaAccess['lines'] = [];
  if (role === 'operator' && b.lines != null) {
    if (!Array.isArray(b.lines)) throw new ArizaError('invalid_arizalar', 400);
    lines = b.lines.map((l: any) => ({ brand_id: l?.brand_id, ext: String(l?.ext ?? '').trim() }));
    if (lines.some((l) => !isId(l.brand_id) || !/^\d{1,10}$/.test(l.ext)) || new Set(lines.map((l) => l.brand_id)).size !== lines.length) throw new ArizaError('invalid_arizalar', 400);
  }
  return { role, regions: role === 'manager' ? ids(b.regions) : [], brands: role === 'brand' ? ids(b.brands) : [], lines };
}

export async function arizaAccessOf(userId: number): Promise<ArizaAccess> {
  const r = (await q(
    `SELECT (SELECT role FROM arizalar.access WHERE user_id=$1) AS role,
            COALESCE((SELECT array_agg(id ORDER BY id) FROM arizalar.regions WHERE user_id=$1),'{}') AS regions,
            COALESCE((SELECT array_agg(brand_id ORDER BY brand_id) FROM arizalar.user_brands WHERE user_id=$1),'{}') AS brands,
            COALESCE((SELECT json_agg(json_build_object('brand_id',brand_id,'ext',ext) ORDER BY brand_id) FROM arizalar.user_lines WHERE user_id=$1),'[]') AS lines`, [userId])).rows[0];
  return r as ArizaAccess;
}

/** Записывает доступ целиком (в транзакции). Занятый регион переходит только при takeover — после подтверждения в форме. Возвращает переданные регионы. */
export async function saveArizaAccess(c: PoolClient, userId: number, a: ArizaAccess, takeover = false): Promise<RegionHolder[]> {
  const found = (await c.query('SELECT id FROM arizalar.regions WHERE id=ANY($1::int[]) AND active ORDER BY id FOR UPDATE', [a.regions])).rowCount;
  const brandIds = [...a.brands, ...a.lines.map((l) => l.brand_id)];
  const known = (await c.query('SELECT 1 FROM arizalar.brands WHERE id=ANY($1::int[])', [brandIds])).rowCount;
  if (found !== a.regions.length || known !== brandIds.length) throw new ArizaError('invalid_arizalar', 400);
  const taken = (await c.query(
    `SELECT r.id,r.name,r.user_id,u.name AS user_name FROM arizalar.regions r JOIN users u ON u.id=r.user_id WHERE r.id=ANY($1::int[]) AND r.user_id<>$2 ORDER BY r.id`,
    [a.regions, userId])).rows as RegionHolder[];
  if (taken.length && !takeover) throw new ArizaError('region_taken', 409, taken);

  await c.query('UPDATE arizalar.regions SET user_id=NULL WHERE user_id=$1 AND NOT (id=ANY($2::int[]))', [userId, a.regions]);
  await c.query('DELETE FROM arizalar.user_brands WHERE user_id=$1', [userId]);
  await c.query('DELETE FROM arizalar.user_lines WHERE user_id=$1', [userId]);
  if (!a.role) { await c.query('DELETE FROM arizalar.access WHERE user_id=$1', [userId]); return []; }
  await c.query('INSERT INTO arizalar.access(user_id,role) VALUES($1,$2) ON CONFLICT (user_id) DO UPDATE SET role=$2, updated_at=now()', [userId, a.role]);
  await c.query('UPDATE arizalar.regions SET user_id=$1 WHERE id=ANY($2::int[])', [userId, a.regions]);
  for (const b of a.brands) await c.query('INSERT INTO arizalar.user_brands VALUES($1,$2)', [userId, b]);
  for (const l of a.lines) {
    if ((await c.query('INSERT INTO arizalar.user_lines VALUES($1,$2,$3) ON CONFLICT (brand_id,ext) DO NOTHING', [userId, l.brand_id, l.ext])).rowCount !== 1) throw new ArizaError('ext_taken', 409);
  }
  return taken;
}

/** Может ли человек принять регионы: действующий региональный менеджер. */
export const isRegionManager = async (userId: number): Promise<boolean> =>
  isId(userId) && (await q(`SELECT 1 FROM arizalar.access a JOIN users u ON u.id=a.user_id WHERE a.user_id=$1 AND a.role='manager' AND u.active`, [userId])).rows.length > 0;

/** Увольнение: регионы — преемнику или без менеджера, доступ к заявкам закрыт. */
export async function closeArizaAccess(userId: number, regionsTo: number | null = null): Promise<void> {
  await q('UPDATE arizalar.regions SET user_id=$2 WHERE user_id=$1', [userId, regionsTo]);
  await q('DELETE FROM arizalar.access WHERE user_id=$1', [userId]);
}

/* ---------- Чаты заявок ----------
 * Состав не хранится: он вычисляется из ролей и регионов, поэтому передача региона сама меняет участников.
 * rm:all — региональные менеджеры и старший; reg:<id> — менеджер региона, старший и супервайзеры.
 * Операторов здесь нет: регион заявки они не знают, поэтому спрашивают в окне «Заявки» (#/chat/ariza), а запрос сам приходит карточкой в чат нужного региона. */
export const RM_CHAT = 'rm:all';
export interface ArizaChat { id: string; name_ru: string; name_uz: string; /** свой чат — всегда в списке; остальные появляются с первым сообщением */ own: boolean }

export async function arizaChatsOf(userId: number, portalAdmin: boolean): Promise<ArizaChat[]> {
  const role = (await q('SELECT role FROM arizalar.access WHERE user_id=$1', [userId])).rows[0]?.role as ArizaRole | undefined;
  const boss = portalAdmin || role === 'admin' || role === 'senior', everywhere = boss || role === 'supervisor';
  if (!everywhere && role !== 'manager') return [];
  const rows = (await q(`SELECT id,name,COALESCE(user_id=$1,false) AS own FROM arizalar.regions WHERE active AND ($2 OR user_id=$1) ORDER BY id`, [userId, everywhere])).rows;
  return [
    ...(boss || role === 'manager' ? [{ id: RM_CHAT, name_ru: 'Региональные менеджеры', name_uz: 'Hududiy menejerlar', own: role === 'manager' || role === 'senior' }] : []),
    ...rows.map((r) => ({ id: `reg:${r.id}`, name_ru: r.name, name_uz: r.name, own: role === 'manager' && r.own })),
  ];
}

/** Участники чата заявок. Администратор портала сюда не входит: он может читать, но в составе не числится. */
export async function arizaChatMembers(ch: string): Promise<{ id: number; own: boolean; role: ArizaRole }[]> {
  const region = ch === RM_CHAT ? null : Number(ch.slice(4));
  return (await q(
    `SELECT u.id, a.role, (a.role='manager') AS own FROM arizalar.access a JOIN users u ON u.id=a.user_id AND u.active
      WHERE a.role IN ('admin','senior') OR ($1::int IS NOT NULL AND a.role='supervisor')
         OR (a.role='manager' AND ($1::int IS NULL OR EXISTS (SELECT 1 FROM arizalar.regions r WHERE r.id=$1 AND r.user_id=u.id)))`, [region])).rows;
}
