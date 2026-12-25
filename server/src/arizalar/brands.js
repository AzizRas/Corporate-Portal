import { audit } from './data.js';
import { tx } from './db.js';
import { UserError } from './errors.js';

const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

/** Xarita va statistikadagi tugma rasmi. buf: null — olib tashlash. */
export function saveLogo(pool, user, id, buf) {
  if (buf && !buf.subarray(0, PNG.length).equals(PNG)) throw new UserError('Rasm PNG bo‘lishi kerak', 'Нужна картинка PNG');
  return tx(pool, async (c) => {
    const { rows } = await c.query(
      `UPDATE brands SET logo = $1::bytea, logo_at = CASE WHEN $1::bytea IS NULL THEN NULL ELSE now() END WHERE id = $2
       RETURNING name, floor(extract(epoch FROM logo_at))::int AS logo`,
      [buf, id],
    );
    if (!rows[0]) throw new UserError('Topilmadi', 'Не найдено');
    await audit(c, user, 'Sozlama', `Brend ${rows[0].name}: logotip ${buf ? 'yuklandi' : 'olib tashlandi'}`);
    return { logo: rows[0].logo };
  });
}
