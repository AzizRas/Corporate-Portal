// Цвет категории: категории в БД — свободный текст, поэтому цвет выбирается по хэшу названия (один и тот же везде).
const HUES = [212, 28, 350, 160, 268, 190, 45, 320];
export function catColor(cat: string): string {
  if (!cat) return 'hsl(220 8% 55%)';
  let h = 0;
  for (const ch of cat) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return `hsl(${HUES[h % HUES.length]} 55% 42%)`;
}
/** 0.25 → «0,25», 3 → «3» */
export const fmt = (n: number) => (Number.isInteger(n) ? String(n) : String(n).replace('.', ','));
/** id ролика YouTube из адреса встраивания (для превью) */
export const ytThumb = (src: string) => { const m = /\/embed\/([\w-]{11})/.exec(src); return m ? `https://i.ytimg.com/vi/${m[1]}/hqdefault.jpg` : ''; };
