// Чистая часть проверки новой версии (без DOM и рун) — покрыта тестом server/test/update-core.test.ts.

/** Файлы сборки, на которые ссылается index.html. */
export const assetRefs = (html: string) => [...html.matchAll(/(?:src|href)="(\/assets\/[^"]+)"/g)].map((m) => m[1]);

/** Метка новой сборки или null, если открытая страница собрана из тех же файлов (или ответ — не страница портала). */
export function newBuild(html: string, loaded: string[]): string | null {
  const refs = assetRefs(html);
  if (!refs.some((r) => r.endsWith('.js'))) return null;
  const have = new Set(loaded);
  return refs.every((r) => have.has(r)) ? null : refs.join('|');
}

export type Calm = { hiddenMs: number; touched: boolean; dialog: boolean; playing: boolean; online: boolean; triedBuild: string | null; build: string };
/** Обновиться самим можно, только если вкладка давно в фоне и терять нечего; для одной сборки — один раз. */
export const canReload = (c: Calm) => c.hiddenMs >= 60_000 && !c.touched && !c.dialog && !c.playing && c.online && c.triedBuild !== c.build;
