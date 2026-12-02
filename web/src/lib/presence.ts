/** Telegram-like last-seen text, using Tashkent calendar dates. */
export function presenceText(at: string | null | undefined, hidden: boolean, lang: string, now = Date.now()): string {
  if (hidden) return lang === 'uz' ? 'Yaqinda faol edi' : 'Был(а) недавно';
  if (!at) return lang === 'uz' ? 'Faol emas' : 'Не в сети';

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
  if (days < 7) {
    if (lang === 'uz') return `${days} kun oldin, soat ${time} da`;
    const unit = days % 10 === 1 && days % 100 !== 11 ? 'день' : days % 10 >= 2 && days % 10 <= 4 && (days % 100 < 12 || days % 100 > 14) ? 'дня' : 'дней';
    return `Был(а) ${days} ${unit} назад, в ${time}`;
  }

  const olderThanYear = now - date.getTime() >= 365 * 86_400_000;
  const shortDate = new Intl.DateTimeFormat(locale, { timeZone: 'Asia/Tashkent', day: 'numeric', month: 'short', ...(olderThanYear ? { year: 'numeric' as const } : {}) }).format(date);
  return lang === 'uz' ? `${shortDate} faol bo‘lgan` : `Был(а) ${shortDate}`;
}
