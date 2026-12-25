// Mijoz fikrlari: minnatdorchilik va tavsiyalar uchun brendlar balli. Ballni admin qo‘lda kiritadi.
import { today } from './data.js';
import { UserError } from './errors.js';

const TZ = 'Asia/Tashkent';
const POINTS = { thanks: 1, advice: 2 };

// mijoz raqami saqlanmaydi: izohdagi telefon va @login o‘chiriladi
const PHONE = /(?:\+?998[\s()-]*)?\d(?:[\s()-]*\d){8}/g;
const cleanNote = (s) => s.replace(PHONE, '…').replace(/@\w+/g, '…').replace(/\s+/g, ' ').trim();

/** day: ball qaysi kunga yoziladi (oylik musobaqa shunga qarab hisoblanadi). */
export async function addFeedback(db, { brand, points, day = today(), note = '' }) {
  if (day > today()) throw new UserError('Sana kelajakda bo‘lmasin', 'Дата не может быть в будущем');
  const text = cleanNote(note);
  // o‘tgan kunga kiritilsa, soat 12:00 deb olinadi
  await db.query(
    `INSERT INTO feedback (brand, points, body, at) VALUES ($1,$2,$3, CASE WHEN $4 = $5 THEN now() ELSE ($4::date + time '12:00') AT TIME ZONE '${TZ}' END)`,
    [brand, points, text, day, today()],
  );
  return { day, text };
}

const PERIODS = { month: 0, prev: 1, all: null };

/** period: month | prev | all. brand: '' — hammasi. */
export async function feedbackStats(db, { period = 'month', brand = '' } = {}) {
  if (!Object.hasOwn(PERIODS, period)) throw new UserError('Davr noto‘g‘ri', 'Неверный период');
  const inPeriod = `approved AND NOT removed AND ($1::int IS NULL OR date_trunc('month', at AT TIME ZONE '${TZ}') = date_trunc('month', now() AT TIME ZONE '${TZ}') - make_interval(months => $1))`;
  const totals = await db.query(
    `SELECT brand, sum(points)::int AS points, count(*) FILTER (WHERE points=${POINTS.thanks})::int AS thanks, count(*) FILTER (WHERE points=${POINTS.advice})::int AS advice
     FROM feedback WHERE ${inPeriod} GROUP BY brand`,
    [PERIODS[period]],
  );
  // link faqat eski (bot yozgan) qatorlarda bor
  const rows = await db.query(
    `SELECT id, brand, points, link, body AS text, at FROM feedback WHERE ${inPeriod} AND ($2 = '' OR brand = $2) ORDER BY at DESC, id DESC LIMIT 500`,
    [PERIODS[period], brand],
  );
  // jamoalar musobaqasi: oyma-oy natija, tanlangan davrga bog‘liq emas
  const months = await db.query(
    `SELECT to_char(at AT TIME ZONE '${TZ}', 'YYYY-MM') AS month, brand, sum(points)::int AS points FROM feedback WHERE approved AND NOT removed GROUP BY 1, 2`,
  );
  return { totals: totals.rows, rows: rows.rows, months: months.rows };
}
