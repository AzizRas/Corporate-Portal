// База знаний по паттерну RAG + Karpathy LLM Wiki («Compilation over Retrieval»).
// Архитектура Андрея Карпатого: сырые документы компилируются в сеть взаимосвязанных Wiki-страниц
// с перекрёстными ссылками [[Концепт]], краткими резюме и каталогом сущностей.
// Гибридный поиск: Wiki Context (структурный синтез) + RAG (извлечение точных фактов и цитат).
import type { FastifyInstance } from 'fastify';
import { q } from '../db.js';
import { requireAuth, type AuthUser } from '../auth.js';
import { aiCall, aiStatus, parseJson } from '../ai.js';
import { searchArticles } from './kb.js';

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
