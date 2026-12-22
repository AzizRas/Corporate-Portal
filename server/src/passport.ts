/** Паспортные данные сотрудника (серия и номер, ПИНФЛ, когда и кем выдан). Все поля необязательны; видят и меняют только HR и администратор. */
import type { PoolClient } from 'pg';

export type Passport = { number: string | null; pinfl: string | null; issued_on: string | null; expires_on: string | null; issued_by: string | null };
export type PassportError = 'invalid_passport' | 'invalid_pinfl' | 'invalid_passport_date';

const text = (v: unknown) => (typeof v === 'string' || typeof v === 'number' ? String(v).trim() : '');
/** null — пусто, undefined — не дата (в том числе несуществующая вроде 31.02). */
const day = (v: unknown): string | null | undefined => {
  const s = text(v);
  if (!s) return null;
  const ms = /^\d{4}-\d{2}-\d{2}$/.test(s) ? Date.parse(`${s}T00:00:00Z`) : NaN;
  return !Number.isNaN(ms) && new Date(ms).toISOString().startsWith(s) ? s : undefined;
};

export function parsePassport(raw: unknown): { data: Passport } | { error: PassportError } {
  const b = (raw ?? {}) as Record<string, unknown>;
  const number = text(b.number).replace(/\s+/g, '').toUpperCase() || null;
  const pinfl = text(b.pinfl).replace(/\s+/g, '') || null;
  const issued_on = day(b.issued_on), expires_on = day(b.expires_on);
  if (number && !/^[A-Z]{2}\d{7}$/.test(number)) return { error: 'invalid_passport' };
  if (pinfl && !/^\d{14}$/.test(pinfl)) return { error: 'invalid_pinfl' };
  if (issued_on === undefined || expires_on === undefined || (issued_on && expires_on && expires_on <= issued_on)) return { error: 'invalid_passport_date' };
  return { data: { number, pinfl, issued_on, expires_on, issued_by: text(b.issued_by).slice(0, 200) || null } };
}

export const passportEmpty = (p: Passport) => Object.values(p).every((v) => !v);

/** Пустые данные — запись удаляется. ПИНФЛ другого сотрудника даёт ошибку 23505 (см. pinflTaken). */
export async function savePassport(c: Pick<PoolClient, 'query'>, userId: number, p: Passport, by: number | null): Promise<void> {
  if (passportEmpty(p)) { await c.query('DELETE FROM employee_passports WHERE user_id=$1', [userId]); return; }
  await c.query(
    `INSERT INTO employee_passports(user_id,number,pinfl,issued_on,expires_on,issued_by,updated_by) VALUES($1,$2,$3,$4,$5,$6,$7)
     ON CONFLICT (user_id) DO UPDATE SET number=$2,pinfl=$3,issued_on=$4,expires_on=$5,issued_by=$6,updated_by=$7,updated_at=now()`,
    [userId, p.number, p.pinfl, p.issued_on, p.expires_on, p.issued_by, by]);
}

export const pinflTaken = (e: any) => e?.code === '23505' && e?.constraint === 'employee_passports_pinfl_key';
