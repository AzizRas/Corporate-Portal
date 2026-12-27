// Список перечитан с сервера, а изменилась обычно одна строка. Прежние объекты неизменившихся строк оставляем,
// тогда Svelte перерисовывает только то, что действительно другое, и прокрутка не останавливается.
export const same = (a: unknown, b: unknown) => a === b || JSON.stringify(a) === JSON.stringify(b);
export function keepRows<T>(prev: T[], next: T[], key: (x: T) => unknown): T[] {
  const old = new Map(prev.map((x) => [key(x), x]));
  let changed = prev.length !== next.length;
  const out = next.map((x, i) => {
    const was = old.get(key(x)), row = was !== undefined && same(was, x) ? was : x;
    if (row !== prev[i]) changed = true;
    return row;
  });
  return changed ? out : prev;
}
