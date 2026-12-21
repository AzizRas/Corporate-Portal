// Мини-тест к материалу библиотеки: проверка вопросов, оценка ответов. Чистые функции без БД.
export interface QuizQ { q_ru: string; q_uz: string; o_ru: string[]; o_uz: string[]; a: number }
export const MIN_Q = 3, MAX_Q = 10, PASS_SHARE = 0.8, MAX_TRIES = 3;

const s = (v: unknown, n: number) => String(v ?? '').trim().slice(0, n);
const list = (v: unknown, n: number) => (Array.isArray(v) ? v : []).map((x) => s(x, n));

/** Нормализует вопросы от редактора или ИИ; строка — причина отказа. */
export function parseQuiz(raw: unknown): { ok: QuizQ[] } | { err: string } {
  if (!Array.isArray(raw)) return { err: 'format' };
  if (raw.length < MIN_Q || raw.length > MAX_Q) return { err: 'count' };
  const out: QuizQ[] = [];
  for (const r of raw) {
    const o_ru = list(r?.o_ru, 200), q_ru = s(r?.q_ru, 300), a = Number(r?.a);
    if (!q_ru || o_ru.length < 2 || o_ru.length > 5 || o_ru.some((x) => !x) || !Number.isInteger(a) || a < 0 || a >= o_ru.length) return { err: 'question' };
    if (new Set(o_ru.map((x) => x.toLowerCase())).size !== o_ru.length) return { err: 'duplicate' };
    const o_uz = list(r?.o_uz, 200);
    out.push({ q_ru, q_uz: s(r?.q_uz, 300) || q_ru, o_ru, o_uz: o_uz.length === o_ru.length && o_uz.every(Boolean) ? o_uz : o_ru, a });
  }
  return { ok: out };
}

export const passMark = (total: number) => Math.ceil(total * PASS_SHARE);

export function grade(qs: QuizQ[], answers: unknown): { score: number; total: number; passed: boolean } | null {
  if (!Array.isArray(answers) || answers.length !== qs.length) return null;
  if (answers.some((x) => !Number.isInteger(x))) return null;
  const score = qs.filter((q, i) => answers[i] === q.a).length;
  return { score, total: qs.length, passed: score >= passMark(qs.length) };
}

/** Вопросы для сотрудника — без верных ответов. */
export const publicQuiz = (qs: QuizQ[]) => qs.map(({ q_ru, q_uz, o_ru, o_uz }) => ({ q_ru, q_uz, o_ru, o_uz }));
