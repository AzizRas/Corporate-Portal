// Разметка сообщений как в Telegram: **жирный**, __курсив__, ~~зачёркнутый~~, `код`, ```блок кода```, ||скрытый текст||.
// Текст хранится как есть; здесь он разбирается в дерево для показа. Ссылки внутри разметки не ломаются:
// перед разбором они заменяются метками и возвращаются на месте.
export type RichNode =
  | { t: 'text' | 'url' | 'mn' | 'code' | 'pre'; s: string; href?: string }
  | { t: 'b' | 'i' | 's' | 'spoiler'; c: RichNode[] };

// последний символ ссылки — не знак препинания и не маркер разметки: «**https://x.uz**» даёт ссылку без звёздочек
const URL_RE = /((?:https?:\/\/|www\.)[^\s<>"|`]*[^\s<>".,;:!?)\]'»*_~|`])/gi;
const MARKS: { re: RegExp; t: 'pre' | 'code' | 'b' | 'i' | 's' | 'spoiler'; raw?: boolean }[] = [
  { re: /```(?:[a-z0-9_+-]*\n)?([\s\S]+?)```/, t: 'pre', raw: true },
  { re: /`([^`\n]+)`/, t: 'code', raw: true },
  { re: /\*\*([\s\S]+?)\*\*/, t: 'b' },
  { re: /__([\s\S]+?)__/, t: 'i' },
  { re: /~~([\s\S]+?)~~/, t: 's' },
  { re: /\|\|([\s\S]+?)\|\|/, t: 'spoiler' }
];
const esc = (v: string) => v.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** names — упоминания вида «@Имя Фамилия» тех, кого реально отметили: подсвечиваются только они */
export function parseRich(body: string, names: string[] = []): RichNode[] {
  const urls: string[] = [];
  const text = body.replace(URL_RE, (u) => `\u0001${urls.push(u) - 1}\u0001`);
  const mnRe = names.length ? new RegExp(`(${[...names].sort((a, b) => b.length - a.length).map(esc).join('|')})`) : null;
  const restore = (s: string) => s.replace(/\u0001(\d+)\u0001/g, (_, i) => urls[+i] ?? '');
  const leaf = (s: string): RichNode[] => {
    const out: RichNode[] = [];
    s.split(/\u0001(\d+)\u0001/).forEach((chunk, i) => {
      if (i % 2 === 1) { const u = urls[+chunk] ?? ''; out.push({ t: 'url', s: u, href: /^www\./i.test(u) ? `https://${u}` : u }); return; }
      if (!chunk) return;
      if (!mnRe) { out.push({ t: 'text', s: chunk }); return; }
      chunk.split(mnRe).forEach((piece, j) => { if (piece) out.push({ t: j % 2 === 1 ? 'mn' : 'text', s: piece }); });
    });
    return out;
  };
  const walk = (s: string): RichNode[] => {
    let best: { m: (typeof MARKS)[number]; r: RegExpExecArray } | null = null;
    for (const m of MARKS) { const r = m.re.exec(s); if (r && (!best || r.index < best.r.index)) best = { m, r }; }
    if (!best) return leaf(s);
    const { m, r } = best;
    const inner: RichNode = m.raw ? { t: m.t as 'pre' | 'code', s: restore(r[1]) } : { t: m.t as 'b' | 'i' | 's' | 'spoiler', c: walk(r[1]) };
    return [...leaf(s.slice(0, r.index)), inner, ...walk(s.slice(r.index + r[0].length))];
  };
  return walk(text);
}

/** Текст без разметки — для превью в списке чатов, цитат и закреплённого; скрытое не раскрываем */
export const plainText = (body: string) => String(body ?? '')
  .replace(/\|\|([\s\S]+?)\|\|/g, (_, s: string) => '•'.repeat(Math.min(8, Math.max(3, s.length))))
  .replace(/```(?:[a-z0-9_+-]*\n)?([\s\S]+?)```/g, '$1')
  .replace(/`([^`\n]+)`/g, '$1')
  .replace(/\*\*([\s\S]+?)\*\*/g, '$1')
  .replace(/__([\s\S]+?)__/g, '$1')
  .replace(/~~([\s\S]+?)~~/g, '$1');

/** Обернуть выделение в маркер (повторное нажатие снимает его) — для кнопок и Ctrl+B / Ctrl+I */
export function toggleMark(value: string, start: number, end: number, mark: string): { value: string; start: number; end: number } {
  const sel = value.slice(start, end), n = mark.length;
  if (value.slice(start - n, start) === mark && value.slice(end, end + n) === mark)
    return { value: value.slice(0, start - n) + sel + value.slice(end + n), start: start - n, end: end - n };
  if (sel.length > 2 * n && sel.startsWith(mark) && sel.endsWith(mark))
    return { value: value.slice(0, start) + sel.slice(n, -n) + value.slice(end), start, end: end - 2 * n };
  return { value: value.slice(0, start) + mark + sel + mark + value.slice(end), start: start + n, end: end + n };
}
