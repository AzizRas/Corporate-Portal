// База знаний «RAG + LLM Wiki» (ТЗ №3, ЭПИК H).
// Слои по Karpathy: источники (kb_sources, неизменяемые) → вики (kb_articles; ИИ предлагает страницы через черновики ai_drafts, публикует редактор) → схема (настройка kb_schema).
// Поиск по образцу qmd: лексический (Postgres FTS по фрагментам + нечёткий поиск статей) и, если настроен провайдер эмбеддингов, векторный;
// слияние RRF (k = 60, бонус за первые места), переранжирование (Jev) с учётом позиции, ответ ИИ только по найденному и со ссылками, проверка обоснованности.
import { q } from './db.js';
import { AiUnavailable, aiCall, aiStatus, logHelperCost, parseJson } from './ai.js';
import { findAnswer, saveAnswer, safeReply, type Cite } from './ai-answers.js';
import { decide, decideAvailable } from './ai-decide.js';
import { getSetting, setSetting } from './settings.js';
import { expandWords, searchArticles } from './modules/kb.js';
import { searchAssist, trustFind, type AssistFound } from './assist-search.js';

/* ---------------- нарезка ---------------- */
const CYR: Record<string, string> = { а: 'a', б: 'b', в: 'v', г: 'g', д: 'd', е: 'e', ё: 'yo', ж: 'j', з: 'z', и: 'i', й: 'y', к: 'k', л: 'l', м: 'm', н: 'n', о: 'o', п: 'p', р: 'r', с: 's', т: 't', у: 'u', ф: 'f', х: 'x', ц: 'ts', ч: 'ch', ш: 'sh', щ: 'sh', ъ: '', ы: 'i', ь: '', э: 'e', ю: 'yu', я: 'ya', ў: 'o', қ: 'q', ғ: 'g', ҳ: 'h' };
export const toLatin = (s: string) => s.toLowerCase().replace(/[а-яёўқғҳ]/g, (c) => CYR[c] ?? c);
export const tokensOf = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}\s]/gu, ' ').split(/\s+/).filter((t) => t.length > 1);
/** ≈ 900 токенов (≈ 3600 символов) с перекрытием 15%; режем по заголовкам и абзацам, а не посреди фразы. */
export function chunkText(text: string, maxChars = 3600, overlap = 0.15): string[] {
  const paras = text.replace(/\r/g, '').split(/\n(?=#)|\n{2,}/).map((p) => p.trim()).filter(Boolean);
  const out: string[] = [];
  let cur = '';
  for (const p of paras) {
    if (cur && cur.length + p.length + 2 > maxChars) {
      out.push(cur);
      const tail = cur.slice(Math.max(0, cur.length - Math.round(maxChars * overlap)));
      cur = tail.slice(tail.indexOf(' ') + 1) + '\n\n' + p;
    } else cur = cur ? `${cur}\n\n${p}` : p;
    while (cur.length > maxChars * 1.5) { out.push(cur.slice(0, maxChars)); cur = cur.slice(maxChars - Math.round(maxChars * overlap)); }
  }
  if (cur.trim()) out.push(cur);
  return out;
}

/* ---------------- эмбеддинги (необязательно) ---------------- */
// Любой OpenAI-совместимый /embeddings: EMBED_API_URL, EMBED_API_KEY (или OPENROUTER_API_KEY), EMBED_MODEL. Для русского и узбекского нужна многоязычная модель.
export const embedConfigured = () => !!process.env.EMBED_MODEL && !!(process.env.EMBED_API_KEY || process.env.OPENROUTER_API_KEY);
type Embedder = (texts: string[]) => Promise<number[][]>;
const embedReal: Embedder = async (texts) => {
  const r = await fetch(process.env.EMBED_API_URL || 'https://openrouter.ai/api/v1/embeddings', {
    method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${process.env.EMBED_API_KEY || process.env.OPENROUTER_API_KEY}` },
    body: JSON.stringify({ model: process.env.EMBED_MODEL, input: texts }), signal: AbortSignal.timeout(30_000),
  });
  if (!r.ok) throw new Error(`embed_${r.status}`);
  const j: any = await r.json();
  await logHelperCost(process.env.EMBED_MODEL!, Number(j.usage?.prompt_tokens ?? 0), Number(j.usage?.cost ?? 0));
  return (j.data as any[]).sort((a, b) => a.index - b.index).map((d) => d.embedding as number[]);
};
let embedder: Embedder = embedReal;
export const setEmbedder = (fn: Embedder | null) => { embedder = fn ?? embedReal; vecCache = null; queryVecs.clear(); };
const useEmbed = () => embedConfigured() || embedder !== embedReal;
/** Вектор вопроса: один и тот же вопрос нужен и кэшу ответов, и поиску — считаем (и платим) один раз. */
const queryVecs = new Map<string, number[]>();
async function embedQuery(text: string): Promise<number[] | null> {
  if (!useEmbed()) return null;
  const had = queryVecs.get(text);
  if (had) return had;
  const v = (await embedder([text]))[0] ?? null;
  if (queryVecs.size > 200) queryVecs.clear();
  if (v) queryVecs.set(text, v);
  return v;
}
const cosine = (a: ArrayLike<number>, b: ArrayLike<number>) => { let d = 0, x = 0, y = 0; for (let i = 0; i < a.length; i++) { d += a[i] * b[i]; x += a[i] * a[i]; y += b[i] * b[i]; } return x && y ? d / Math.sqrt(x * y) : 0; };
let vecCache: { stamp: string; rows: { id: number; article_id: number; v: Float32Array }[] } | null = null;
async function vectors() {
  const st = (await q(`SELECT count(*)::text||'/'||COALESCE(max(id),0)::text AS s FROM kb_chunks WHERE embedding IS NOT NULL`)).rows[0].s;
  if (vecCache && vecCache.stamp === st) return vecCache.rows;
  const rows = (await q(`SELECT id, article_id, embedding FROM kb_chunks WHERE embedding IS NOT NULL`)).rows.map((r) => ({ id: Number(r.id), article_id: r.article_id, v: Float32Array.from(r.embedding) }));
  vecCache = { stamp: st, rows };
  return rows;
}

/* ---------------- индексация ---------------- */
export async function indexArticle(id: number) {
  const a = (await q('SELECT id,title_ru,title_uz,body_ru,body_uz,tags FROM kb_articles WHERE id=$1', [id])).rows[0];
  if (!a) return 0;
  const parts: { lang: string; text: string }[] = [];
  for (const c of chunkText(`${a.title_ru}\n\n${a.body_ru}`)) parts.push({ lang: 'ru', text: c });
  if (a.body_uz && a.body_uz !== a.body_ru) for (const c of chunkText(`${a.title_uz || a.title_ru}\n\n${a.body_uz}`)) parts.push({ lang: 'uz', text: c });
  let emb: number[][] | null = null;
  if (useEmbed() && parts.length) emb = await embedder(parts.map((p) => p.text)).catch(() => null);
  await q('DELETE FROM kb_chunks WHERE article_id=$1', [id]);
  for (const [i, p] of parts.entries()) {
    const lex = `${p.text} ${a.tags ?? ''} ${toLatin(p.text)}`;
    await q(`INSERT INTO kb_chunks(article_id,seq,lang,text,tsv,embedding,embed_model) VALUES($1,$2,$3,$4,to_tsvector('simple',$5),$6,$7)`,
      [id, i, p.lang, p.text, lex, emb?.[i] ?? null, emb ? process.env.EMBED_MODEL ?? 'test' : null]);
  }
  // ссылки на другие статьи (#/kb/123) — для проверки «страниц-сирот»
  const links = [...new Set([...`${a.body_ru} ${a.body_uz}`.matchAll(/#\/kb\/(\d+)/g)].map((m) => Number(m[1])).filter((x) => x !== id))];
  await q('UPDATE kb_articles SET indexed_at=now(), links=$2 WHERE id=$1', [id, links]);
  return parts.length;
}
/** Переиндексация изменённых статей (вызывается по расписанию и после публикации). */
export async function reindexStale(limit = 50) {
  const ids = (await q(`SELECT id FROM kb_articles WHERE indexed_at IS NULL OR indexed_at < updated_at ORDER BY updated_at LIMIT $1`, [limit])).rows.map((r) => r.id as number);
  for (const id of ids) await indexArticle(id);
  if (ids.length) await q(`INSERT INTO kb_log(op,ref,summary) VALUES('reindex',$1,$2)`, [ids.slice(0, 20).join(','), `переиндексировано статей: ${ids.length}`]);
  return ids.length;
}

/* ---------------- гибридный поиск ---------------- */
export interface Hit { chunk_id: number; article_id: number; title: string; text: string; score: number }
const RRF_K = 60;
/** Слияние ранжированных списков (RRF) с бонусом за первые места — как в qmd. */
export function rrf(lists: number[][]): Map<number, number> {
  const s = new Map<number, number>();
  for (const list of lists) list.forEach((id, rank) => {
    s.set(id, (s.get(id) ?? 0) + 1 / (RRF_K + rank + 1) + (rank === 0 ? 0.05 : rank <= 2 ? 0.02 : 0));
  });
  return s;
}
/** Смешивание с переранжированием по позиции: верх списка больше доверяет поиску, хвост — переранжированию. */
export const blend = (pos: number, retrieval: number, rerank: number) => {
  const w = pos < 3 ? 0.75 : pos < 10 ? 0.6 : 0.4;
  return w * retrieval + (1 - w) * rerank;
};

/** find — тот же вопрос без опечаток (см. route в ai-act.ts): второй взгляд на случай, когда исходные слова ничего не находят. */
export async function hybridSearch(query: string, deptId: number | null, limit = 8, find = ''): Promise<Hit[]> {
  const asks = [query, find].filter((x) => tokensOf(x).length);
  if (!asks.length) return [];
  // доступ: только опубликованные и разрешённые отделу — фильтр ДО поиска, чтобы не показать отрывки закрытых статей
  const allowedSql = `a.status='published' AND (cardinality(a.dept_ids)=0 OR $2::int = ANY(a.dept_ids))`;
  const ftsOf = async (toks: string[]) => (!toks.length ? [] : (await q(`SELECT c.id FROM kb_chunks c JOIN kb_articles a ON a.id=c.article_id
                         WHERE ${allowedSql} AND c.tsv @@ to_tsquery('simple', $1) ORDER BY ts_rank_cd(c.tsv, to_tsquery('simple', $1)) DESC LIMIT 30`,
    [toks.map((t) => `${t}:*`).join(' | '), deptId])).rows.map((r) => Number(r.id)));
  const lists: number[][] = [];
  for (const ask of asks) {
    lists.push(await ftsOf(await expandWords(ask)));
    const fuzzyArticles = (await searchArticles(ask, deptId, false)).slice(0, 15).map((a) => a.id);
    const firstChunk = fuzzyArticles.length ? new Map((await q(`SELECT DISTINCT ON (article_id) article_id, id FROM kb_chunks WHERE article_id = ANY($1::int[]) ORDER BY article_id, seq`, [fuzzyArticles])).rows.map((r) => [r.article_id, Number(r.id)])) : new Map();
    lists.push(fuzzyArticles.map((id) => firstChunk.get(id)).filter((x): x is number => !!x));
  }
  if (useEmbed()) {
    const qv = await embedQuery(query).catch(() => null);
    if (qv) {
      const allowed = new Set((await q(`SELECT a.id FROM kb_articles a WHERE ${allowedSql.replace('$2', '$1')}`, [deptId])).rows.map((r) => r.id));
      lists.push((await vectors()).filter((r) => allowed.has(r.article_id)).map((r) => ({ id: r.id, s: cosine(qv, r.v) })).sort((a, b) => b.s - a.s).slice(0, 30).map((x) => x.id));
    }
  }
  const fused = [...rrf(lists).entries()].sort((a, b) => b[1] - a[1]).slice(0, 30);
  if (!fused.length) return [];
  const rows = new Map((await q(`SELECT c.id, c.article_id, c.text, a.title_ru FROM kb_chunks c JOIN kb_articles a ON a.id=c.article_id WHERE c.id = ANY($1::bigint[])`, [fused.map(([id]) => id)])).rows.map((r) => [Number(r.id), r]));
  const max = fused[0][1];
  let ranked = fused.filter(([id]) => rows.has(id)).map(([id, s]) => ({ id, s: s / max }));
  // переранжирование: одним запросом «отвечает ли фрагмент на вопрос» (Jev)
  if (ranked.length > 1 && (await decideAvailable('rerank'))) {
    const top = ranked.slice(0, 15);
    const qs: Record<string, any> = {};
    top.forEach((x, i) => { qs[`f${i}`] = { type: 'noul', instructions: `Фрагмент ${i + 1} содержит ответ на вопрос пользователя?` }; });
    const state = `Вопрос: ${query}\n\n${top.map((x, i) => `[${i + 1}] ${rows.get(x.id)!.text.slice(0, 700)}`).join('\n\n')}`;
    const ans = await decide('rerank', state, qs);
    if (ans) {
      ranked = top.map((x, i) => { const a = ans[`f${i}`]; const rr = a ? (a.yes ? a.confidence : 1 - a.confidence) : 0.5; return { id: x.id, s: blend(i, x.s, rr) }; })
        .sort((a, b) => b.s - a.s).concat(ranked.slice(15));
    }
  }
  // не больше двух фрагментов одной статьи
  const per = new Map<number, number>(), out: Hit[] = [];
  for (const x of ranked) {
    const r = rows.get(x.id)!;
    if ((per.get(r.article_id) ?? 0) >= 2) continue;
    per.set(r.article_id, (per.get(r.article_id) ?? 0) + 1);
    out.push({ chunk_id: x.id, article_id: r.article_id, title: r.title_ru, text: r.text, score: Math.round(x.s * 1000) / 1000 });
    if (out.length >= limit) break;
  }
  return out;
}

/* ---------------- ответ со ссылками ---------------- */
export interface Answer { id: number; answer: string; /** готовый текст клиенту; пусто, если вопрос не о клиенте */ reply: string; grounded: boolean; mode: 'ai' | 'extract' | 'none'; citations: Cite[] }
const NO_ANSWER = { ru: 'Точного ответа в базе знаний нет. Можно отправить вопрос эксперту — ответ добавят в базу.', uz: 'Bilimlar bazasida aniq javob yo‘q. Savolni ekspertga yuborish mumkin — javob bazaga qo‘shiladi.' };
const ASK_RULES = `Как понимать вопрос: сотрудники колл-центра пишут быстро — с опечатками, разговорно, по-русски и по-узбекски вперемешку («чо делать», «nma qilay», «стералка»). Пойми, что имелось в виду, и отвечай по сути; на ошибки не указывай.
Код ошибки: E03, E3, Е-03 и «е3» — одна запись. Если вид техники и модель названы — ответь только про них. Если нет, а у разной техники код значит разное, — дай краткий список «техника — что значит — что делать», начиная с точного написания кода, одинаковые значения объедини, и в конце спроси вид техники и модель. Это полноценный ответ: grounded=true.
Неисправность: сначала безопасность, затем что спросить и проверить с клиентом по телефону, затем когда нужен мастер. Служебные метки вида (a), (b1) в ответ не переноси.
Вопрос слишком общий — дай то полезное, что есть, и задай один уточняющий вопрос. Фрагменты только похожи по словам, но не об этом (другая техника, другой код, другое правило) — grounded=false.
Длина ответа — до 900 знаков.`;
export async function askKb(u: { id: number; dept_id: number | null; lang: string }, question: string, o: { /** искать и в «Помощнике оператора» */ assist?: boolean; find?: string } = {}): Promise<Answer> {
  const find = trustFind(question, o.find ?? '');
  const bare = question.replace(/(?<!\p{L})[a-z]{1,3}[\s-]?\d+[a-z]?(?!\p{L})/giu, '');      // «E03» — код, а не узбекское слово
  const lang = /[a-z]/i.test(bare) && !/[а-яё]/i.test(bare) ? 'uz' : (u.lang === 'uz' ? 'uz' : 'ru');
  // сначала готовые ответы: тот же или похожий вопрос уже задавали → сохранённый ответ другими словами, без дорогой модели
  const cached = await findAnswer({ ...u, assist: o.assist }, lang, question, embedQuery);
  if (cached.hit) return { id: await logAnswer(u.id, question, cached.hit.answer, cached.hit.citations, true, 'ai', cached.hit.id), answer: cached.hit.answer, reply: cached.hit.reply, grounded: true, mode: 'ai', citations: cached.hit.citations };
  const guide: AssistFound = o.assist ? await searchAssist(question, lang, find) : { docs: [], missing: null, codes: [] };
  const coded = guide.docs.some((d) => d.code) && guide.codes.length > 0;
  const found = await hybridSearch(question, u.dept_id, coded ? 3 : 6, find);
  const own = guide.docs.map((d) => ({ article_id: null, href: d.href, title: d.sub ? `${d.title} (${d.sub})` : d.title, text: d.text, score: 1 }));
  const arts = found.map((h) => ({ article_id: h.article_id, href: undefined, title: h.title, text: h.text, score: h.score }));
  const hits = coded ? [...own, ...arts] : [...arts, ...own];
  const spent: { cost?: number } = {};
  const cites: Cite[] = hits.map((h, i) => ({ n: i + 1, article_id: h.article_id, title: h.title, ...(h.href ? { href: h.href } : {}) }));
  let answer = '', reply = '', grounded = false, mode: Answer['mode'] = 'none', used: number[] = [];
  if (hits.length) {
    const st = await aiStatus('search', u.id);
    if (st.available) {
      try {
        const schema = await getSetting<string>('kb_schema', '');
        type Reply = { answer?: string; reply?: string; citations?: number[]; grounded?: boolean };
        const ask = (again: boolean) => aiCall({
          role: 'search', user: u, model: process.env.KB_MODEL || 'claude-sonnet-5-5', maxTokens: 1300, cache: cached.retry || again ? false : 12, keep: (t) => !!parseJson(t), ref: 'kb_ask', used: spent,
          system: `Ты отвечаешь сотрудникам по базе знаний компании. Отвечай ТОЛЬКО по фрагментам ниже, без догадок. После каждого утверждения ставь ссылку [n] на фрагмент. Если во фрагментах ответа нет — верни grounded=false.\n${ASK_RULES}\nЯзык ответа: ${lang === 'uz' ? 'узбекский, только латиницей, даже если вопрос написан кириллицей или по-русски; грамотно и просто, без русских слов, кроме названий полей CRM и кнопок' : 'русский'}. Без приветствия, вопрос не пересказывай. Коротко и по шагам.${schema ? `\nПравила базы знаний:\n${schema.slice(0, 2000)}` : ''}\nОтветь JSON: {"answer": "...", "reply": "вежливый текст клиенту до 300 знаков теми же фактами и без ссылок [n], только если вопрос касается клиента, иначе пусто", "citations": [номера], "grounded": true|false}`,
          messages: [{ role: 'user', content: `Вопрос: ${question}${find ? `\nТот же вопрос без опечаток (подсказка поиску, может быть неточной): ${find}` : ''}${guide.missing ? `\nКода ${guide.missing} для этой техники в таблицах нет.` : ''}\n\nФрагменты:\n${hits.map((h, i) => `[${i + 1}] (${h.title})\n${h.text.slice(0, 2000)}`).join('\n\n')}\n\nВерни один JSON-объект и ничего больше: первый символ ответа — {.${again ? ' Прошлый ответ был обычным текстом, программа его не прочла.' : ''}` }],
        });
        // изредка модель отвечает обычным текстом вместо JSON: просим ещё раз, а если не помогло — берём сам текст, когда в нём есть ссылки на фрагменты
        let text = await ask(false), j = parseJson<Reply>(text);
        if (!j) { text = await ask(true); j = parseJson<Reply>(text); }
        if (!j && !text.trim().startsWith('{')) { const refs = [...new Set([...text.matchAll(/\[(\d+)\]/g)].map((m) => Number(m[1])))]; if (refs.length) j = { answer: text, citations: refs, grounded: true }; }
        answer = String(j?.answer ?? '').trim(); reply = safeReply(answer, String(j?.reply ?? '')); used = (j?.citations ?? []).map(Number).filter((n) => n >= 1 && n <= hits.length);
        grounded = !!j?.grounded && !!answer && used.length > 0; if (j) mode = 'ai';      // не прочли и со второго раза — ответ соберём из самой базы
      } catch (e) { if (!(e instanceof AiUnavailable)) console.error('[kb_ask]', e); }
    }
    // без ИИ: код ошибки отвечаем строками таблицы, вопрос по статье — её фрагментом; дерево вопросов само по себе не ответ
    if (mode !== 'ai' && coded) { const top = own.slice(0, 5); answer = top.map((h, i) => `${h.text} [${i + 1}]`).join('\n\n').slice(0, 2400); used = top.map((_, i) => i + 1); grounded = true; mode = 'extract'; }
    else if (mode !== 'ai' && arts.length) { answer = hits[0].text.slice(0, 900); used = [1]; grounded = hits[0].score >= 0.5; mode = 'extract'; }
    // вторая проверка обоснованности (Jev): ответ подтверждается фрагментами?
    if (mode === 'ai' && grounded && (await decideAvailable('ground'))) {
      const d = await decide('ground', `Вопрос: ${question}\nОтвет: ${answer}${reply ? `\nТекст клиенту: ${reply}` : ''}\nФрагменты:\n${hits.map((h, i) => `[${i + 1}] ${h.text.slice(0, 600)}`).join('\n')}`, { ok: { type: 'noul', instructions: 'Ответ полностью подтверждается приведёнными фрагментами, без выдуманных фактов?' } });
      if (d?.ok && d.ok.yes === false && d.ok.confidence >= 0.6) grounded = false;
    }
  }
  if (!grounded && mode === 'ai') answer = `${NO_ANSWER[lang]}${answer ? `\n\n${answer}` : ''}`;
  if (!hits.length || mode === 'none') answer = NO_ANSWER[lang];
  if (!grounded) reply = '';
  const citations = cites.filter((c) => used.includes(c.n));
  const saved = grounded && mode === 'ai' ? await saveAnswer(cached, lang, question, answer, citations, spent.cost ?? 0, embedQuery, reply) : null;
  return { id: await logAnswer(u.id, question, answer, citations, grounded, mode, saved), answer, reply, grounded, mode, citations };
}
async function logAnswer(userId: number, question: string, answer: string, citations: Answer['citations'], grounded: boolean, mode: Answer['mode'], aiAnswerId: number | null) {
  const id = Number((await q(`INSERT INTO kb_answers(user_id,question,answer,citations,grounded,mode,ai_answer_id) VALUES($1,$2,$3,$4,$5,$6,$7) RETURNING id`,
    [userId, question.slice(0, 500), answer.slice(0, 8000), citations.map((c) => c.article_id).filter((x) => x != null), grounded, mode, aiAnswerId])).rows[0].id);
  await q(`INSERT INTO kb_log(op,ref,summary,by_user) VALUES('query',$1,$2,$3)`, [String(id), `${grounded ? 'ответ' : 'нет ответа'}: ${question.slice(0, 120)}`, userId]);
  return id;
}

/* ---------------- Ingest: источник → черновики страниц вики ---------------- */
const pageBody = (p: any) => String(p.body_ru ?? '').slice(0, 8000);
export async function ingestSource(id: number, userId: number | null = null) {
  const s = (await q('SELECT * FROM kb_sources WHERE id=$1', [id])).rows[0];
  if (!s) return 0;
  await q(`UPDATE kb_sources SET status='ingesting', error=NULL WHERE id=$1`, [id]);
  try {
    const sections = (await q('SELECT id, slug, title_ru FROM kb_sections ORDER BY sort,id')).rows;
    const catalog = (await q(`SELECT id, title_ru, left(regexp_replace(body_ru, '[#*>\\[\\]\`]', '', 'g'), 120) AS line, version FROM kb_articles WHERE status='published' ORDER BY updated_at DESC LIMIT 200`)).rows;
    let pages: any[] = [], contradictions: any[] = [];
    const st = await aiStatus('editor', userId);
    if (st.available) {
      const schema = await getSetting<string>('kb_schema', '');
      const text = await aiCall({
        role: 'editor', user: userId ? { id: userId } : null, model: process.env.EDITOR_MODEL || 'claude-sonnet-5-5', maxTokens: 6000, ref: `kb_ingest:${id}`,
        system: `Ты ведёшь корпоративную вики (база знаний). Прочитай новый источник и предложи изменения вики: новые страницы и обновления существующих (не больше 10).\nТипы страниц: howto (инструкция), faq, entity (товар, услуга, отдел), concept, summary (конспект источника), comparison.\nРазделы: ${sections.map((x) => `${x.slug} — ${x.title_ru}`).join('; ')}.\nНе выдумывай фактов, которых нет в источнике. Отметь противоречия со страницами каталога.${schema ? `\nПравила вики:\n${schema.slice(0, 2000)}` : ''}\nОтветь JSON: {"pages":[{"action":"create"|"update","article_id":номер для update,"title_ru":"","title_uz":"","page_type":"","section":"slug","body_ru":"markdown","changes":"что изменено"}],"contradictions":[{"article_id":номер,"note":""}]}`,
        messages: [{ role: 'user', content: `Каталог вики (id — заголовок — начало):\n${catalog.map((c) => `${c.id} — ${c.title_ru} — ${c.line}`).join('\n').slice(0, 12000)}\n\nНовый источник «${s.title}»:\n${s.text.slice(0, 30000)}` }],
      });
      const j = parseJson<{ pages?: any[]; contradictions?: any[] }>(text) ?? {};
      pages = (j.pages ?? []).slice(0, 10); contradictions = (j.contradictions ?? []).slice(0, 20);
    }
    if (!pages.length) pages = [{ action: 'create', title_ru: s.title, page_type: 'summary', section: sections[0]?.slug, body_ru: s.text.slice(0, 8000), changes: 'источник без обработки ИИ' }];
    let n = 0;
    for (const p of pages) {
      const sec = sections.find((x) => x.slug === p.section)?.id ?? sections[0]?.id;
      if (!sec || !String(p.title_ru ?? '').trim() || !pageBody(p).trim()) continue;
      const base = { section_id: sec, title_ru: String(p.title_ru).slice(0, 200), title_uz: String(p.title_uz || p.title_ru).slice(0, 200), body_ru: pageBody(p), body_uz: pageBody(p), tags: '', changes: String(p.changes ?? '').slice(0, 400), page_type: p.page_type, source_id: id };
      const cur = p.action === 'update' ? catalog.find((c) => c.id === Number(p.article_id)) : null;
      const kind = cur ? 'article_edit' : 'article_new';
      const payload = cur ? { ...base, article_id: cur.id, base_version: cur.version } : base;
      await q(`INSERT INTO ai_drafts(kind,title,payload,prompt,ai,created_by,source) VALUES($1,$2,$3,$4,$5,$6,$7)`,
        [kind, base.title_ru, JSON.stringify(payload), `Источник: ${s.title}`, st.available, userId, `kb_source:${id}`]);
      n++;
    }
    const note = contradictions.length ? ` Противоречия: ${contradictions.map((c) => `#${c.article_id} — ${String(c.note).slice(0, 120)}`).join('; ')}` : '';
    await q(`UPDATE kb_sources SET status='done', drafts=$2, ingested_at=now() WHERE id=$1`, [id, n]);
    await q(`INSERT INTO kb_log(op,ref,summary,by_user) VALUES('ingest',$1,$2,$3)`, [`source:${id}`, `«${s.title}»: черновиков ${n}.${note}`.slice(0, 2000), userId]);
    return n;
  } catch (e: any) {
    await q(`UPDATE kb_sources SET status='failed', error=$2 WHERE id=$1`, [id, String(e?.message ?? e).slice(0, 500)]);
    throw e;
  }
}

/* ---------------- Lint: проверка здоровья вики ---------------- */
export async function lintKb() {
  const stale = (await q(`SELECT a.id, a.title_ru, a.owner_id, u.name AS owner FROM kb_articles a LEFT JOIN users u ON u.id=a.owner_id
                           WHERE a.status='published' AND COALESCE(a.reviewed_at, a.updated_at) < now() - (a.review_months || ' months')::interval ORDER BY a.updated_at LIMIT 50`)).rows;
  const linked = new Set((await q(`SELECT DISTINCT unnest(links) AS id FROM kb_articles WHERE status='published'`)).rows.map((r) => r.id));
  const all = (await q(`SELECT id, title_ru FROM kb_articles WHERE status='published' ORDER BY id`)).rows;
  const orphans = linked.size ? all.filter((a) => !linked.has(a.id)).slice(0, 50) : [];
  // похожие заголовки: сходство множеств слов (не зависит от локали базы — pg_trgm при lc_ctype=C не видит кириллицу)
  const sets = all.slice(0, 2000).map((a) => ({ id: a.id, t: a.title_ru, w: new Set(tokensOf(a.title_ru).filter((x) => x.length > 2)) }));
  const dups: { a: number; b: number; ta: string; tb: string; sim: number }[] = [];
  for (let i = 0; i < sets.length; i++) for (let j = i + 1; j < sets.length; j++) {
    const A = sets[i].w, B = sets[j].w; if (!A.size || !B.size) continue;
    const inter = [...A].filter((x) => B.has(x)).length, sim = inter / Math.min(A.size, B.size);
    if (sim >= 0.8 && inter >= 2) dups.push({ a: sets[i].id, b: sets[j].id, ta: sets[i].t, tb: sets[j].t, sim: Math.round(sim * 100) / 100 });
  }
  dups.sort((x, y) => y.sim - x.sim); dups.splice(30);
  const gaps = (await q(`SELECT lower(query) AS query, count(*)::int AS n FROM kb_unanswered WHERE NOT resolved GROUP BY 1 ORDER BY 2 DESC LIMIT 20`)).rows;
  const unanswered = (await q(`SELECT lower(question) AS query, count(*)::int AS n FROM kb_answers WHERE NOT grounded AND created_at > now() - interval '30 days' GROUP BY 1 HAVING count(*) >= 2 ORDER BY 2 DESC LIMIT 20`)).rows;
  const report = { at: new Date().toISOString(), stale, orphans, duplicates: dups, gaps, unanswered, total: all.length };
  await setSetting('kb_lint', report);
  // ответственным за устаревшие статьи — задача (не чаще раза в неделю на статью)
  for (const a of stale) if (a.owner_id) {
    const dup = (await q(`SELECT 1 FROM tasks WHERE user_id=$1 AND title=$2 AND created_at > now() - interval '7 days'`, [a.owner_id, `Проверить статью: ${a.title_ru}`.slice(0, 200)])).rows.length;
    if (!dup) await q(`INSERT INTO tasks(user_id,title,note) VALUES($1,$2,$3)`, [a.owner_id, `Проверить статью: ${a.title_ru}`.slice(0, 200), `#/kb/${a.id} — срок пересмотра истёк`]);
  }
  await q(`INSERT INTO kb_log(op,summary) VALUES('lint',$1)`, [`устаревших ${stale.length}, сирот ${orphans.length}, дублей ${dups.length}, пробелов ${gaps.length + unanswered.length}`]);
  return report;
}
