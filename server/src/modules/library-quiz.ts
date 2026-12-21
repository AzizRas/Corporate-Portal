// Мини-тест к материалу библиотеки. Сотрудник проходит его — и только тогда получает «Изучено» (и баллы). Составляют и правят тест
// те же люди, что ведут библиотеку; ИИ предлагает только черновик, который человек проверяет и сохраняет сам.
import type { FastifyInstance } from 'fastify';
import { q } from '../db.js';
import { AiUnavailable, aiCall, parseJson } from '../ai.js';
import { audit, hasRole, isLead, requireAuth } from '../auth.js';
import { earnedBadges } from './library.js';
import { MAX_TRIES, grade, parseQuiz, passMark, publicQuiz, type QuizQ } from '../library-quiz-core.js';

const canEdit = (u: any) => isLead(u) || hasRole(u, 'editor');
const model = () => process.env.EDITOR_MODEL || process.env.MENTOR_MODEL || 'claude-sonnet-5-5';

export async function libraryQuizRoutes(app: FastifyInstance) {
  const auth = { preHandler: requireAuth };
  const quizOf = async (id: number): Promise<QuizQ[] | null> => (await q('SELECT questions FROM library_quiz WHERE item_id=$1', [id])).rows[0]?.questions ?? null;
  const triesToday = async (uid: number, id: number) => (await q(`SELECT count(*)::int AS n FROM library_quiz_attempts WHERE user_id=$1 AND item_id=$2 AND created_at > now() - interval '24 hours'`, [uid, id])).rows[0].n as number;

  /** Вопросы для прохождения — без верных ответов. */
  app.get('/api/library/:id/quiz', auth, async (req, reply) => {
    const id = Number((req.params as any).id), qs = await quizOf(id);
    if (!qs) return reply.code(404).send({ error: 'not_found' });
    return { questions: publicQuiz(qs), pass: passMark(qs.length), tries_left: Math.max(0, MAX_TRIES - (await triesToday(req.user!.id, id))) };
  });

  app.post('/api/library/:id/quiz/submit', auth, async (req, reply) => {
    const id = Number((req.params as any).id), uid = req.user!.id, qs = await quizOf(id);
    if (!qs) return reply.code(404).send({ error: 'not_found' });
    if ((await triesToday(uid, id)) >= MAX_TRIES) return reply.code(429).send({ error: 'too_many' });
    const g = grade(qs, (req.body as any)?.answers);
    if (!g) return reply.code(400).send({ error: 'invalid' });
    await q('INSERT INTO library_quiz_attempts(user_id,item_id,score,total,passed) VALUES($1,$2,$3,$4,$5)', [uid, id, g.score, g.total, g.passed]);
    const tries_left = Math.max(0, MAX_TRIES - (await triesToday(uid, id)));
    if (!g.passed) return { ...g, pass: passMark(g.total), tries_left, new_badges: [] };   // какие ответы верны — не раскрываем
    await q(`INSERT INTO library_progress(user_id,item_id,status) VALUES($1,$2,'done') ON CONFLICT (user_id,item_id) DO UPDATE SET status='done', updated_at=now()`, [uid, id]);
    return { ...g, pass: passMark(g.total), tries_left, new_badges: await earnedBadges(uid) };
  });

  /** Для редактора: вопросы с верными ответами. */
  app.get('/api/library/:id/quiz/edit', auth, async (req, reply) => {
    if (!canEdit(req.user)) return reply.code(403).send({ error: 'forbidden' });
    return { questions: (await quizOf(Number((req.params as any).id))) ?? [] };
  });

  /** Сохранить тест; пустой список — убрать тест (материал снова отмечается вручную). */
  app.put('/api/library/:id/quiz', auth, async (req, reply) => {
    if (!canEdit(req.user)) return reply.code(403).send({ error: 'forbidden' });
    const id = Number((req.params as any).id);
    if (!(await q('SELECT 1 FROM library_items WHERE id=$1', [id])).rows.length) return reply.code(404).send({ error: 'not_found' });
    const raw = (req.body as any)?.questions;
    if (Array.isArray(raw) && !raw.length) { await q('DELETE FROM library_quiz WHERE item_id=$1', [id]); await audit(req, 'library_quiz_remove', String(id)); return { ok: true, questions: [] }; }
    const r = parseQuiz(raw);
    if ('err' in r) return reply.code(400).send({ error: 'invalid', field: r.err });
    await q(`INSERT INTO library_quiz(item_id,questions,updated_by) VALUES($1,$2,$3) ON CONFLICT (item_id) DO UPDATE SET questions=$2, updated_by=$3, updated_at=now()`, [id, JSON.stringify(r.ok), req.user!.id]);
    await audit(req, 'library_quiz_save', String(id));
    return { ok: true, questions: r.ok };
  });

  /** Черновик от ИИ — не сохраняется: редактор проверяет и сам нажимает «Сохранить». */
  app.post('/api/library/:id/quiz/generate', auth, async (req, reply) => {
    if (!canEdit(req.user)) return reply.code(403).send({ error: 'forbidden' });
    const id = Number((req.params as any).id);
    const it = (await q('SELECT kind,title,author,descr,category,level FROM library_items WHERE id=$1', [id])).rows[0];
    if (!it) return reply.code(404).send({ error: 'not_found' });
    const n = Math.min(10, Math.max(3, Number((req.body as any)?.count) || 5));
    try {
      const out = parseJson<{ questions?: unknown }>(await aiCall({
        role: 'editor', user: req.user!, model: model(), maxTokens: 3000, ref: `libquiz:${id}`,
        system: `Ты составляешь проверочный мини-тест по материалу для сотрудников колл-центра. Составь ${n} вопросов по основным идеям материала. У каждого вопроса 3–4 варианта, один верный; верные ответы распредели по разным позициям. Опирайся только на то, что общеизвестно об этом материале и что сказано в описании; если не уверен в содержании — спрашивай об общих принципах темы, ничего не выдумывай. Узбекский — латиница. Верни ТОЛЬКО JSON {"questions":[{"q_ru","q_uz","o_ru":[],"o_uz":[],"a":индекс_верного_с_нуля}]}.`,
        messages: [{ role: 'user', content: `Тип: ${it.kind}\nНазвание: ${it.title}\nАвтор: ${it.author}\nКатегория: ${it.category}\nОписание: ${it.descr}` }],
      }));
      const r = parseQuiz(out?.questions);
      if ('err' in r) return reply.code(502).send({ error: 'bad_ai_format' });
      return { questions: r.ok, draft: true };
    } catch (e) {
      if (e instanceof AiUnavailable) return reply.code(503).send({ error: 'ai_unavailable' });
      return reply.code(502).send({ error: 'ai_failed' });
    }
  });
}
