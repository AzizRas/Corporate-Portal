/** Текст найденного: [до, совпадение, после]. Совпадение далеко от начала — начало обрезается, чтобы его было видно в одной строке. */
export function hitParts(text: string, query: string): [string, string, string] {
  const s = text.replace(/\s+/g, ' '), q = query.trim().replace(/\s+/g, ' ');
  const i = q ? s.toLowerCase().indexOf(q.toLowerCase()) : -1;
  if (i < 0) return [s, '', ''];
  return [i > 24 ? `…${s.slice(i - 16, i)}` : s.slice(0, i), s.slice(i, i + q.length), s.slice(i + q.length)];
}
