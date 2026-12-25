// Контур страны для огней на границе. Отдельно от map-core: контуры областей тяжёлые, а расчёты нужны и странице запросов.
import { SHAPES } from './uz-shapes';

/** Внешний контур страны: рёбра, которые принадлежат только одной области, соединены в кольца (длинное первым). */
export function outline(): string[] {
  const key = (a: string, b: string) => (a < b ? `${a}|${b}` : `${b}|${a}`), edges = new Map<string, number>();
  for (const part of SHAPES.flatMap((s) => s.d.split(/(?=M)/))) {
    const n = part.match(/-?[\d.]+/g)!, pts = Array.from({ length: n.length / 2 }, (_, i) => `${n[2 * i]} ${n[2 * i + 1]}`);
    pts.forEach((a, i) => { const b = pts[(i + 1) % pts.length]; if (a !== b) edges.set(key(a, b), (edges.get(key(a, b)) ?? 0) + 1); });
  }
  const next = new Map<string, string[]>();
  for (const [k, count] of edges) if (count === 1) { const [a, b] = k.split('|'); for (const [from, to] of [[a, b], [b, a]]) next.set(from, [...(next.get(from) ?? []), to]); }
  const used = new Set<string>(), rings: string[][] = [];
  for (const [start, ends] of next) for (const end of ends) {
    let a = start, b: string | undefined = end;
    const ring = [start];
    while (b && !used.has(key(a, b))) { used.add(key(a, b)); ring.push(b); const at: string = b; a = at; b = next.get(at)!.find((x) => !used.has(key(at, x))); }
    if (ring.length > 2) rings.push(ring);
  }
  return rings.sort((a, b) => b.length - a.length).map((r) => `M${r.join('L')}Z`);
}
