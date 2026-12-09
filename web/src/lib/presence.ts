/** Telegram-like last-seen text, using Tashkent calendar dates. */
export function presenceText(at: string | null | undefined, hidden: boolean, lang: string, now = Date.now()): string {
  if (hidden) return lang === 'uz' ? 'Yaqinda faol edi' : 'Был(а) недавно';
  // времени нет (давно не заходил) — как в Telegram «был(а) давно», а не «не в сети»
  if (!at) return lang === 'uz' ? 'Ancha oldin faol edi' : 'Был(а) давно';

  const date = new Date(at);
  const locale = lang === 'uz' ? 'uz-UZ' : 'ru-RU';
  const time = new Intl.DateTimeFormat(locale, { timeZone: 'Asia/Tashkent', hour: '2-digit', minute: '2-digit' }).format(date);
  const dateKey = (value: Date) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Tashkent', year: 'numeric', month: '2-digit', day: '2-digit' }).format(value);
  const todayKey = dateKey(new Date(now));
  const seenKey = dateKey(date);
  const today = new Date(`${todayKey}T00:00:00Z`).getTime();
  const seen = new Date(`${seenKey}T00:00:00Z`).getTime();
  const days = Math.max(0, Math.round((today - seen) / 86_400_000));

  if (days === 0) return lang === 'uz' ? `Bugun soat ${time} da` : `Был(а) сегодня в ${time}`;
  if (days === 1) return lang === 'uz' ? `Kecha soat ${time} da` : `Был(а) вчера в ${time}`;
  // раньше вчерашнего дня — дата и время, как в Telegram: «был(а) 2 дек. в 17:41»
  const olderThanYear = now - date.getTime() >= 365 * 86_400_000;
  const [yy, mm, dd] = dateKey(date).split('-').map(Number);
  const MONTHS_UZ = ['yan', 'fev', 'mar', 'apr', 'may', 'iyn', 'iyl', 'avg', 'sen', 'okt', 'noy', 'dek'];
  const ruDate = new Intl.DateTimeFormat('ru-RU', { timeZone: 'Asia/Tashkent', day: 'numeric', month: 'short', ...(olderThanYear ? { year: 'numeric' as const } : {}) }).format(date);
  // в браузерах нет узбекских названий месяцев («M12 6»), поэтому для uz собираем строку сами
  const shortDate = lang === 'uz' ? `${dd} ${MONTHS_UZ[mm - 1]}${olderThanYear ? ` ${yy}` : ''}` : ruDate;
  return lang === 'uz' ? `${shortDate}, soat ${time} da` : `Был(а) ${shortDate} в ${time}`;
}
