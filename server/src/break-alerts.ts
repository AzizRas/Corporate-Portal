// Сигналы контролёру перерывов: сотрудник вышел или вернулся и его нужно проверить.
// Портал открыт на любой странице — карточка; другая вкладка, программа или закрытый портал — уведомление браузера (push).
// В колокольчик не пишем: за день таких событий десятки, история есть в журнале перерывов.
import { q } from './db.js';
import { alertTo, pushTo } from './push.js';
import { presenceOf } from './presence.js';
import type { Kind } from './breaks.js';

const NAMES: Record<Kind, [ru: string, uz: string]> = {
  lunch: ['Обед', 'Tushlik'], tea: ['Чай / кофе', 'Choy / kofe'], prayer: ['Намаз', 'Namoz'], wc: ['Туалет', 'Hojatxona'],
  personal: ['Личное дело', 'Shaxsiy ish'], other: ['Другое', 'Boshqa'], work: ['По работе', 'Ish yuzasidan'],
};

/** what: out — вышел, back — вернулся и ждёт проверки. Получают люди с ролью «Контролёр перерывов», кроме самого сотрудника и тех, кто уже ушёл домой. */
export async function breakAlert(breakId: number, what: 'out' | 'back'): Promise<void> {
  try {
    const b = (await q(
      `SELECT b.user_id, b.kind, b.note, u.name, u.avatar_v, s.room, GREATEST(0, round(extract(epoch FROM b.ended_at - b.started_at) / 60))::int AS min
         FROM breaks b JOIN users u ON u.id=b.user_id LEFT JOIN break_seats s ON s.user_id=b.user_id WHERE b.id=$1`, [breakId])).rows[0];
    if (!b) return;
    const ctl = (await q(
      `SELECT u.id, u.lang FROM users u JOIN user_roles r ON r.user_id=u.id AND r.role='break_control'
        WHERE u.active AND NOT u.is_system AND u.employment<>'dismissed' AND u.id<>$1`, [b.user_id])).rows;
    if (!ctl.length) return;
    const here = await presenceOf(ctl.map((c) => c.id));
    for (const uz of [true, false]) {
      const to = ctl.filter((c) => (c.lang === 'uz') === uz && here.get(c.id)?.state !== 'out').map((c) => c.id as number);
      if (!to.length) continue;
      const title = what === 'out' ? (uz ? `${b.name} tanaffusga chiqdi` : `${b.name}: перерыв`) : (uz ? `Tekshiring: ${b.name} qaytdi` : `Проверьте: ${b.name} на месте?`);
      const body = [NAMES[b.kind as Kind][uz ? 1 : 0] + (b.note ? `: ${b.note}` : ''), what === 'back' && (uz ? `${b.min} daqiqa` : `${b.min} мин`), b.room && (uz ? `${b.room}-xona` : `зал ${b.room}`)].filter(Boolean).join(' · ');
      // ключ один на сотрудника: «вернулся» заменяет «вышел», а не копится рядом
      const key = `b${b.user_id}`, link = '#/breaks';
      void alertTo(to, { key, id: `${breakId}${what}`, title, body, link, author: { id: b.user_id, name: b.name, avatar_v: b.avatar_v } }, { kind: 'break' });
      void pushTo(to, { title, body, url: link, tag: key, sticky: what === 'back' }, { kind: 'break' });
    }
  } catch { /* сигнал не должен мешать отметке перерыва */ }
}
