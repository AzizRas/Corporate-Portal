// Названия должностей: сравнение написаний и подсказка «похоже на…». Чистый модуль — покрыт тестом positions.test.ts.
export interface PosName { name: string; n: number }
export interface PosCode { code: string; ru: string; uz: string }

const CYR: Record<string, string> = { а: 'a', б: 'b', в: 'v', г: 'g', д: 'd', е: 'e', ё: 'yo', ж: 'j', з: 'z', и: 'i', й: 'y', к: 'k', л: 'l', м: 'm', н: 'n', о: 'o', п: 'p',
  р: 'r', с: 's', т: 't', у: 'u', ф: 'f', х: 'x', ц: 'ts', ч: 'ch', ш: 'sh', щ: 'sh', ъ: '', ы: 'i', ь: '', э: 'e', ю: 'yu', я: 'ya', ў: 'o', қ: 'q', ғ: 'g', ҳ: 'h' };
/** «Ғуломов Ўткир» и «G‘ulomov O'tkir» → «gulomov otkir». */
export const latin = (s: string) => [...s.toLowerCase()].map((c) => CYR[c] ?? c).join('').replace(/['‘’ʻʼ`´]/g, '').replace(/\s+/g, ' ').trim();
export const posKey = (p: string | null | undefined) => (p ?? '').toLowerCase().replace(/\s+/g, ' ').trim();

/** Число правок (вставка, удаление, замена, перестановка соседних букв), но не больше max+1. */
export function distance(a: string, b: string, max = 2): number {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++) for (let j = 1; j <= b.length; j++) {
    d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1);
  }
  return Math.min(d[a.length][b.length], max + 1);
}

export interface Positions {
  /** Принятые названия для выбора: справочник и те, что в ходу, без похожих на опечатку. */
  options: string[];
  /** Как, вероятно, должно быть написано; null — вопросов нет. */
  suggest: (name: string | null) => string | null;
  /** Код по названию из справочника; null — название своё. */
  code: (name: string | null) => string | null;
}
export function positionIndex(names: PosName[], catalog: PosCode[]): Positions {
  const cat = new Map(catalog.map((p) => [posKey(p.ru), p]));
  const used = new Map<string, PosName>();   // по ключу: самое частое написание и сколько всего людей
  for (const x of [...names].sort((a, b) => b.n - a.n)) {
    const k = posKey(x.name); if (!k) continue;
    const e = used.get(k); if (e) e.n += x.n; else used.set(k, { name: x.name.replace(/\s+/g, ' ').trim(), n: x.n });
  }
  const label = (k: string) => cat.get(k)?.ru ?? used.get(k)?.name;
  const nums = (s: string) => s.replace(/\D+/g, ' ').trim();
  const typo = new Map<string, string | null>();
  function fix(k: string): string | null {
    if (cat.has(k)) return null;
    if (typo.has(k)) return typo.get(k)!;
    const me = latin(k), n = used.get(k)?.n ?? 0, max = me.length >= 8 ? 2 : me.length >= 5 ? 1 : 0;
    let best: string | null = null, bd = max + 1;
    for (const c of new Set([...cat.keys(), ...[...used].filter(([, v]) => v.n > n).map(([x]) => x)])) {
      if (c === k || nums(c) !== nums(k)) continue;      // «Оператор 1» и «Оператор 2» — разные должности
      const d = distance(me, latin(c), max);
      if (d < bd) { bd = d; best = label(c)!; }
    }
    typo.set(k, best);
    return best;
  }
  return {
    options: [...new Set([...cat.keys(), ...used.keys()])].filter((k) => !fix(k)).map((k) => label(k)!).sort((a, b) => a.localeCompare(b, 'ru')),
    suggest(name) { const k = posKey(name); if (!k) return null; const f = fix(k); if (f) return f; const l = label(k); return l && l !== name ? l : null; },
    code: (name) => cat.get(posKey(name))?.code ?? null,
  };
}
/** Написания с числом людей из списка сотрудников. */
export function countNames(users: { position: string | null; is_system?: boolean }[]): PosName[] {
  const m = new Map<string, number>();
  for (const u of users) if (!u.is_system && u.position?.trim()) m.set(u.position, (m.get(u.position) ?? 0) + 1);
  return [...m].map(([name, n]) => ({ name, n }));
}
