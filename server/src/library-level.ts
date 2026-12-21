// Баллы и уровни библиотеки. Баллы считаются из статусов «Изучено» (library_progress); чистая функция без БД.
// Вес зависит от типа: книга и курс — «основательные» материалы, видео и статья — короткие (четверть балла).
export const WEIGHT: Record<string, number> = { book: 1, course: 3, video: 0.25, article: 0.25, link: 0 };
/** Порог баллов для уровней 1…4: «Читатель», «Знаток», «Эксперт», «Наставник». */
export const LEVELS = [3, 6, 12, 24];

export function libraryStats(byKind: Record<string, number>) {
  let points = 0;
  for (const [k, n] of Object.entries(byKind)) points += (WEIGHT[k] ?? 0) * n;   // кратно 0.25: сумма точна
  const level = LEVELS.filter((t) => points >= t).length;
  const next = LEVELS[level] ?? null;
  return { by_kind: byKind, points, level, levels: LEVELS, next, left: next === null ? 0 : next - points, weight: WEIGHT };
}
