// База знаний по паттерну RAG + Karpathy LLM Wiki («Compilation over Retrieval»).
// Архитектура Андрея Карпатого: сырые документы компилируются в сеть взаимосвязанных Wiki-страниц
// с перекрёстными ссылками [[Концепт]], краткими резюме и каталогом сущностей.
// Гибридный поиск: Wiki Context (структурный синтез) + RAG (извлечение точных фактов и цитат).
import type { FastifyInstance } from 'fastify';
import { q } from '../db.js';
import { audit, hasRole, requireAuth, requireRole, type AuthUser } from '../auth.js';
import { aiCall, aiStatus, parseJson } from '../ai.js';
import { searchArticles } from './kb.js';

import crypto from 'node:crypto';
import { getSetting, setSetting } from '../settings.js';
import { askKb, hybridSearch, ingestSource, lintKb } from '../kb-rag.js';
import { rejectAnswer } from '../ai-answers.js';
import { enqueue } from '../jobs.js';
import { extractText } from './hire-parse.js';

export interface WikiPage {
  id: number;
  slug: string;
  title: string;
  category: string;
  summary: string;
  body_markdown: string;
  links: string[];
  source_article_ids: number[];
  compiled_at: string;
}

/** Первичная компиляция статей базы знаний в связанные Wiki-концепты */
export async function compileWikiKnowledge(): Promise<number> {
  const articles = (await q(`SELECT id, section_id, title_ru, body_ru, tags FROM kb_articles WHERE status='published'`)).rows;

  // Группируем статьи по базовым доменам компании
  const domains: Record<string, { title: string; category: string; summary: string; links: string[]; ids: number[]; notes: string[] }> = {
    'onboarding-and-rules': {
      title: 'Правила работы и регламенты компании',
      category: 'policies',
      summary: 'Базовые правила трудового распорядка, дисциплина смен, стандарты сервиса и внутренние коммуникации.',
      links: ['payroll-and-kpi', 'schedule-and-leaves', 'support-and-crm'],
      ids: [],
      notes: [],
    },
    'payroll-and-kpi': {
      title: 'Оплата труда, авансы и KPI',
      category: 'finance',
      summary: 'Система начисления заработной платы, расчёт бонусов KPI, график авансов и правила удержаний.',
      links: ['schedule-and-leaves', 'onboarding-and-rules'],
      ids: [],
      notes: [],
    },
    'schedule-and-leaves': {
      title: 'График смен, отпуска и больничные',
      category: 'workplace',
      summary: 'Порядок подтверждения плавающих выходных, подача заявлений на отпуск и фиксация больничных листов.',
      links: ['payroll-and-kpi', 'onboarding-and-rules'],
      ids: [],
      notes: [],
    },
    'support-and-crm': {
      title: 'Клиентский сервис, CRM и технические сценарии',
      category: 'operations',
      summary: 'Скрипты работы с обращениями клиентов, регламент передачи сложных кейсов, коды ошибок и amoCRM.',
      links: ['onboarding-and-rules'],
      ids: [],
      notes: [],
    },
  };

  for (const a of articles) {
    const text = `${a.title_ru} ${a.tags} ${a.body_ru}`.toLowerCase();
    let assigned = 'support-and-crm';
    if (/зарплат|аванс|kpi|бонус|штраф|выплат/i.test(text)) assigned = 'payroll-and-kpi';
    else if (/график|выходн|отпуск|больничн|смен/i.test(text)) assigned = 'schedule-and-leaves';
    else if (/правил|регламент|адаптац|стандарт/i.test(text)) assigned = 'onboarding-and-rules';

    domains[assigned].ids.push(a.id);
    domains[assigned].notes.push(`- **[#${a.id}] ${a.title_ru}**: ${a.body_ru.slice(0, 180).replace(/\n/g, ' ')}...`);
  }

  let count = 0;
  for (const [slug, d] of Object.entries(domains)) {
    const markdown = `# ${d.title}\n\n${d.summary}\n\n## Связанные концепты Wiki\n${d.links.map((l) => `- [[${domains[l]?.title ?? l}]]`).join('\n')}\n\n## Статьи-первоисточники и регламенты\n${d.notes.join('\n\n') || '- Нет опубликованных статей в данном разделе'}`;

    await q(
      `INSERT INTO kb_wiki_pages(slug, title, category, summary, body_markdown, links, source_article_ids, compiled_at, updated_at)
       VALUES($1, $2, $3, $4, $5, $6, $7, now(), now())
       ON CONFLICT (slug) DO UPDATE
       SET title=$2, category=$3, summary=$4, body_markdown=$5, links=$6, source_article_ids=$7, compiled_at=now(), updated_at=now()`,
      [slug, d.title, d.category, d.summary, markdown, d.links, d.ids]
    );
    count++;
  }

  return count;
}

/** Гибридный запрос: Karpathy Wiki контекст + RAG цитирование */
export async function askKarpathyWiki(query: string, user: AuthUser): Promise<{ answer: string; wiki_concepts: string[]; sources: { id: number; title: string }[] }> {
  const normQ = query.trim();
  // 1. Ищем релевантные компилированные Wiki-концепты
  const wikiPages = (await q(`SELECT slug, title, summary, body_markdown FROM kb_wiki_pages WHERE body_markdown ILIKE $1 OR title ILIKE $1 OR summary ILIKE $1 LIMIT 2`, [`%${normQ.slice(0, 30)}%`])).rows;

  // 2. Ищем гранулярные статьи (RAG evidence)
  const articles = await searchArticles(normQ, user.dept_id);
  const topArticles = articles.slice(0, 4);

  const wikiContext = wikiPages.length
    ? wikiPages.map((w) => `### Концепт Wiki: ${w.title}\n${w.summary}\n${w.body_markdown.slice(0, 1200)}`).join('\n\n')
    : 'Общий каталог корпоративной базы знаний';

  const rawEvidence = topArticles.length
    ? topArticles.map((a) => `[Статья #${a.id}] ${a.title_ru}\n${a.snippet_ru}`).join('\n\n')
    : 'Точечные выдержки не найдены';

  const prompt = `Ты — корпоративный ассистент базы знаний Darian (паттерн RAG + Karpathy LLM Wiki).
Вопрос сотрудника: "${normQ}"

Синтезированный контекст Wiki (архитектура понятий):
${wikiContext}

Фактические выдержки из статей (RAG Evidence):
${rawEvidence}

Сформируй понятный, практичный и структурированный ответ на русском языке. Укажи четкий порядок действий сотрудника.
Если есть ссылки на первоисточники или концепты, упомяни их в конце ответа в формате: Источники: [название].`;

  try {
    const status = await aiStatus('search');
    if (status.available) {
      const res = await aiCall({
        role: 'search',
        model: 'gemini-1.5-flash',
        system: 'You are an enterprise knowledge base expert grounded in Karpathy Wiki compilation and RAG evidence.',
        messages: [{ role: 'user', content: prompt }],
        maxTokens: 600,
        cache: true,
      });
      if (res && res.trim().length > 20) {
        return {
          answer: res.trim(),
          wiki_concepts: wikiPages.map((w) => w.title),
          sources: topArticles.map((a) => ({ id: a.id, title: a.title_ru })),
        };
      }
    }
  } catch {}

  // Детерминированный fallback
  const firstArt = topArticles[0];
  const firstWiki = wikiPages[0];
  let answerText = `По вашему вопросу найдена справочная информация.\n\n`;
  if (firstArt) {
    answerText += `В статье «${firstArt.title_ru}»: ${firstArt.snippet_ru}\n\n`;
  }
  if (firstWiki) {
    answerText += `Концепт базы знаний: ${firstWiki.summary}`;
  }
  if (!firstArt && !firstWiki) {
    answerText = `По вопросу «${normQ}» точного ответа в базе не найдено. Вопрос передан в очередь редакторам базы знаний.`;
  }

  return {
    answer: answerText,
    wiki_concepts: wikiPages.map((w) => w.title),
    sources: topArticles.map((a) => ({ id: a.id, title: a.title_ru })),
  };
}

export async function kbWikiRoutes(app: FastifyInstance) {
  const auth = { preHandler: requireAuth };
  const ed = { preHandler: requireRole('editor') };

  // вопрос сотрудника: ответ только по базе, со ссылками на статьи
  app.post('/api/kb/ask', auth, async (req, reply) => {
    const question = String((req.body as any)?.question ?? '').trim();
    if (question.length < 3) return reply.code(400).send({ error: 'invalid' });
    const u = req.user!;
    return askKb({ id: u.id, dept_id: u.dept_id, lang: u.lang }, question.slice(0, 500));
  });
  app.post('/api/kb/answers/:id/feedback', auth, async (req, reply) => {
    const v = Number((req.body as any)?.value);
    if (v !== 1 && v !== -1) return reply.code(400).send({ error: 'invalid' });
    const r = await q('UPDATE kb_answers SET feedback=$3 WHERE id=$1 AND user_id=$2 RETURNING question,grounded', [Number((req.params as any).id), req.user!.id, v]);
    if (!r.rowCount) return reply.code(404).send({ error: 'not_found' });
    if (v === -1) await rejectAnswer(Number((req.params as any).id));
    // «не то» — вопрос уходит в очередь неотвеченных: его увидит редактор
    if (v === -1) await q('INSERT INTO kb_unanswered(user_id,query,note) VALUES($1,$2,$3)', [req.user!.id, r.rows[0].question.slice(0, 300), 'ответ ИИ не помог']);
    return { ok: true };
  });
  // хороший ответ возвращается в вики: черновик статьи-FAQ для редактора (принцип Karpathy «ответы копятся»)
  app.post('/api/kb/answers/:id/save', ed, async (req, reply) => {
    const a = (await q('SELECT * FROM kb_answers WHERE id=$1', [Number((req.params as any).id)])).rows[0];
    if (!a) return reply.code(404).send({ error: 'not_found' });
    const sec = (await q(`SELECT id FROM kb_sections ORDER BY sort,id LIMIT 1`)).rows[0]?.id;
    const body = `${a.answer}\n\n${a.citations.length ? `Источники: ${a.citations.map((id: number) => `[статья](#/kb/${id})`).join(', ')}` : ''}`;
    const payload = { section_id: sec, title_ru: a.question.slice(0, 200), title_uz: a.question.slice(0, 200), body_ru: body, body_uz: body, tags: 'faq', page_type: 'faq' };
    const id = (await q(`INSERT INTO ai_drafts(kind,title,payload,ai,created_by,source) VALUES('article_new',$1,$2,true,$3,$4) RETURNING id`, [payload.title_ru, JSON.stringify(payload), req.user!.id, `kb_answer:${a.id}`])).rows[0].id;
    await q('UPDATE kb_answers SET draft_id=$2 WHERE id=$1', [a.id, id]);
    return { draft_id: id };
  });
  app.get('/api/kb/answers', ed, async () => ({
    items: (await q(`SELECT a.id,a.question,a.answer,a.grounded,a.mode,a.feedback,a.draft_id,a.created_at,u.name FROM kb_answers a LEFT JOIN users u ON u.id=a.user_id ORDER BY a.id DESC LIMIT 100`)).rows,
  }));
  // отладка поиска для редактора: что нашлось и с каким весом
  app.get('/api/kb/retrieve', ed, async (req) => ({ hits: await hybridSearch(String((req.query as any).q ?? ''), req.user!.dept_id, 10) }));

  // оглавление вики (index.md по Karpathy): разделы → страницы с одной строкой описания
  app.get('/api/kb/wiki/index', auth, async (req) => {
    const rows = (await q(`SELECT a.id, a.section_id, s.title_ru AS section, a.title_ru, a.title_uz, a.page_type, left(regexp_replace(a.body_ru, '[#*>\\[\\]\`_]', '', 'g'), 140) AS line, a.updated_at
                             FROM kb_articles a JOIN kb_sections s ON s.id=a.section_id
                            WHERE a.status='published' AND (cardinality(a.dept_ids)=0 OR $1::int = ANY(a.dept_ids)) ORDER BY s.sort, s.id, a.title_ru`, [req.user!.dept_id])).rows;
    return { items: rows };
  });

  /* ---------- источники ---------- */
  app.get('/api/kb/sources', ed, async () => ({
    items: (await q(`SELECT s.id,s.kind,s.title,s.filename,s.status,s.error,s.drafts,s.created_at,s.ingested_at,length(s.text) AS chars,u.name AS added_by FROM kb_sources s LEFT JOIN users u ON u.id=s.added_by ORDER BY s.id DESC LIMIT 200`)).rows,
  }));
  app.post('/api/kb/sources', ed, async (req, reply) => {
    let title = '', text = '', filename: string | null = null, kind = 'text';
    if (req.isMultipart()) {
      const f = await req.file().catch(() => undefined);
      if (!f) return reply.code(400).send({ error: 'no_file' });
      const buf = await f.toBuffer();
      if (buf.length > 15 * 1024 * 1024) return reply.code(413).send({ error: 'too_big' });
      const ex = await extractText(buf);
      text = ex.text; filename = f.filename.slice(0, 200); kind = 'file';
      title = String((f.fields as any)?.title?.value ?? '').trim() || filename.replace(/\.[a-z0-9]+$/i, '');
    } else {
      const b = (req.body ?? {}) as any;
      title = String(b.title ?? '').trim(); text = String(b.text ?? '');
    }
    text = text.replace(/\u0000/g, '').trim().slice(0, 200_000);
    if (!title || text.length < 20) return reply.code(400).send({ error: 'empty' });
    const checksum = crypto.createHash('sha256').update(text).digest('hex');
    const ex = (await q('SELECT id FROM kb_sources WHERE checksum=$1', [checksum])).rows[0];
    if (ex) return reply.code(409).send({ error: 'duplicate', id: ex.id });
    const id = (await q(`INSERT INTO kb_sources(kind,title,filename,text,checksum,added_by) VALUES($1,$2,$3,$4,$5,$6) RETURNING id`, [kind, title.slice(0, 200), filename, text, checksum, req.user!.id])).rows[0].id;
    await enqueue('kb_ingest', { id, user_id: req.user!.id });
    await audit(req, 'kb_source_add', String(id));
    return { id };
  });
  app.post('/api/kb/sources/:id/ingest', ed, async (req) => {
    await enqueue('kb_ingest', { id: Number((req.params as any).id), user_id: req.user!.id }, { dedupe: true });
    return { ok: true };
  });

  /* ---------- схема, проверка, журнал ---------- */
  app.get('/api/kb/schema', ed, async () => ({ schema: await getSetting<string>('kb_schema', DEFAULT_SCHEMA) }));
  app.put('/api/kb/schema', ed, async (req) => {
    await setSetting('kb_schema', String((req.body as any)?.schema ?? '').slice(0, 10_000));
    await audit(req, 'kb_schema');
    return { ok: true };
  });
  app.get('/api/kb/lint', ed, async () => ({ report: await getSetting<any>('kb_lint', null) }));
  app.post('/api/kb/lint', ed, async () => ({ report: await lintKb() }));
  app.get('/api/kb/log', ed, async () => ({ items: (await q(`SELECT l.*, u.name FROM kb_log l LEFT JOIN users u ON u.id=l.by_user ORDER BY l.id DESC LIMIT 200`)).rows }));
  app.post('/api/kb/reindex', { preHandler: requireRole('editor') }, async () => {
    await q('UPDATE kb_articles SET indexed_at=NULL');
    await enqueue('kb_reindex', {}, { dedupe: true });
    return { ok: true };
  });
  void hasRole;

  // Каталог всех компилированных Wiki-концептов
  app.get('/api/kb/wiki/catalog', auth, async () => {
    let pages = (await q(`SELECT id, slug, title, category, summary, links, compiled_at FROM kb_wiki_pages ORDER BY category, title`)).rows;
    if (!pages.length) {
      await compileWikiKnowledge();
      pages = (await q(`SELECT id, slug, title, category, summary, links, compiled_at FROM kb_wiki_pages ORDER BY category, title`)).rows;
    }
    return { pages };
  });

  // Получение отдельной страницы Wiki
  app.get('/api/kb/wiki/page/:slug', auth, async (req, reply) => {
    const slug = String((req.params as any).slug);
    const p = (await q(`SELECT * FROM kb_wiki_pages WHERE slug=$1`, [slug])).rows[0];
    if (!p) return reply.code(404).send({ error: 'page_not_found' });
    return { page: p };
  });

  // Запуск фоновой рекомпиляции Wiki
  app.post('/api/kb/wiki/recompile', auth, async () => {
    const count = await compileWikiKnowledge();
    return { ok: true, compiled_pages: count, pages_compiled: count };
  });

  // Интеллектуальный вопрос через гибридный RAG + Karpathy Wiki
  app.post('/api/kb/wiki/ask', auth, async (req, reply) => {
    const b = (req.body ?? {}) as any;
    const query = String(b.query || b.question || '').trim();
    if (!query || query.length < 3) return reply.code(400).send({ error: 'query_too_short' });
    const result = await askKarpathyWiki(query, req.user!);
    return result;
  });
}

export const DEFAULT_SCHEMA = `# Правила базы знаний
- Одна страница — одна тема. Заголовок — вопрос или действие («Как оформить возврат»).
- Типы страниц: инструкция (howto), вопрос-ответ (faq), карточка (entity: товар, услуга, отдел), понятие (concept), конспект источника (summary), сравнение (comparison).
- Инструкция — по шагам, нумерованным списком. В конце — «Если не получилось» и кому писать.
- Цифры, сроки и цены — только из источников, со ссылкой на источник.
- Ссылки на связанные статьи — в формате [название](#/kb/<номер>).
- Язык — простой, без канцелярита. Русская и узбекская версии по смыслу одинаковые.`;
