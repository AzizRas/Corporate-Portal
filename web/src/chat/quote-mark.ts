// Ответ на часть текста: что выделено в сообщении и подсветка этого места после перехода по цитате.
export const QUOTE_MAX = 300;

/** Выделенный фрагмент, если он целиком внутри текста этого сообщения; иначе пусто */
export function pickedText(row: Element | null | undefined): string {
  const s = window.getSelection(), body = row?.querySelector('.ch-body');
  if (!s || s.isCollapsed || !body || !s.rangeCount) return '';
  const r = s.getRangeAt(0);
  if (!body.contains(r.startContainer) || !body.contains(r.endContainer)) return '';
  // скрытое под спойлер не цитируем: в цитате оно стало бы видно всем (сервер такое тоже отклонит)
  for (const x of body.querySelectorAll('.ch-spoiler')) if (r.intersectsNode(x)) return '';
  return s.toString().trim().slice(0, QUOTE_MAX);
}

let timer: ReturnType<typeof setTimeout> | undefined;
export function markQuote(row: Element | null | undefined, quote: string) {
  const body = row?.querySelector('.ch-body'), reg = (CSS as any).highlights, H = (window as any).Highlight;
  if (!body || !quote || !reg || !H) return;
  // пробелы и переносы в вёрстке и в цитате могут отличаться — сравниваем без них
  const at: [Text, number][] = []; let all = '';
  const w = document.createTreeWalker(body, NodeFilter.SHOW_TEXT);
  for (let n = w.nextNode() as Text | null; n; n = w.nextNode() as Text | null) for (let i = 0; i < n.data.length; i++) if (!/\s/.test(n.data[i])) { all += n.data[i]; at.push([n, i]); }
  const need = quote.replace(/\s+/g, ''), i = need ? all.indexOf(need) : -1;
  if (i < 0) return;
  const r = document.createRange(), a = at[i], b = at[i + need.length - 1];
  r.setStart(a[0], a[1]); r.setEnd(b[0], b[1] + 1);
  reg.set('ch-quote', new H(r));
  clearTimeout(timer); timer = setTimeout(() => reg.delete('ch-quote'), 2600);
}
