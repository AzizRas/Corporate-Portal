/** Паспортные данные сотрудника: серия и номер, ПИНФЛ. Оба поля необязательны; видят и меняют только HR и администратор. */
import type { PoolClient } from 'pg';

export type Passport = { number: string | null; pinfl: string | null };
export type PassportError = 'invalid_passport' | 'invalid_pinfl';

const text = (v: unknown) => (typeof v === 'string' || typeof v === 'number' ? String(v).trim() : '');

export function parsePassport(raw: unknown): { data: Passport } | { error: PassportError } {
  const b = (raw ?? {}) as Record<string, unknown>;
  const number = text(b.number).replace(/\s+/g, '').toUpperCase() || null;
  const pinfl = text(b.pinfl).replace(/\s+/g, '') || null;
  if (number && !/^[A-Z]{2}\d{7}$/.test(number)) return { error: 'invalid_passport' };
  if (pinfl && !/^\d{14}$/.test(pinfl)) return { error: 'invalid_pinfl' };
  return { data: { number, pinfl } };
}

/** Пустые данные — запись удаляется. ПИНФЛ другого сотрудника даёт ошибку 23505 (см. pinflTaken). */
export async function savePassport(c: Pick<PoolClient, 'query'>, userId: number, p: Passport, by: number | null): Promise<void> {
  if (!p.number && !p.pinfl) { await c.query('DELETE FROM employee_passports WHERE user_id=$1', [userId]); return; }
  await c.query(
    `INSERT INTO employee_passports(user_id,number,pinfl,updated_by) VALUES($1,$2,$3,$4)
     ON CONFLICT (user_id) DO UPDATE SET number=$2,pinfl=$3,updated_by=$4,updated_at=now()`,
    [userId, p.number, p.pinfl, by]);
}

export const pinflTaken = (e: any) => e?.code === '23505' && e?.constraint === 'employee_passports_pinfl_key';
