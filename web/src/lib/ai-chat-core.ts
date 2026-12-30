// Разговор с ИИ между страницами и перезагрузками: чистые функции (их проверяет тест). Хранится во вкладке (sessionStorage), только для своего человека и не дольше рабочего дня.
export interface Msg { role: 'user' | 'assistant'; content: string; kb?: any; kbBusy?: boolean; ai?: any; aiBusy?: boolean; act?: Act; q?: string; asking?: boolean; askErr?: boolean }
/** Команда вместо вопроса: карточка, которую сотрудник подтверждает кнопкой. done — уже сделано, off — отменено. */
export interface Act {
  kind: 'write' | 'group' | 'break' | 'open' | 'no' | 'off' | 'task' | 'done' | 'ask' | 'day' | 'say'; id: string; state?: 'done' | 'off';
  to?: any; channel?: string; people?: any[]; more?: boolean; guess?: boolean; body?: string; pick?: string | null; why?: 'many' | 'deny' | 'lead'; pages?: { title: string; href: string; topic?: any }[]; query?: string;
  groups?: { id: string; name_ru: string; name_uz: string; n: number }[]; mode?: 'day' | 'vacation' | 'sick'; from?: string; to_day?: string; note?: string; title?: string; due?: string;
  text?: string; ai?: boolean; stay?: boolean; fix?: boolean;
  tasks?: { id: number; title: string; due: string | null; ok?: boolean }[]; ask?: 'question' | 'suggestion'; anon?: boolean;
}
export const KEY = 'ai-chat';
const KEEP = 30, TTL = 12 * 3600_000;

export const pack = (user: number, msgs: Msg[], now: number): string => {
  let list = msgs.slice(-KEEP);
  if (list[0]?.role === 'assistant') list = list.slice(1);      // ответ без своего вопроса не нужен
  return JSON.stringify({ user, at: now, msgs: list });
};

/** Что из разговора уходит ИИ: команды и имена коллег ему не нужны. */
export const history = (msgs: Msg[]) => msgs.filter((m, i) => !m.act && !msgs[i + 1]?.act).map((m) => ({ role: m.role, content: m.role === 'user' ? m.content : (m.ai?.answer || '') })).filter((m) => m.content).slice(-8);

/** Что было до новой фразы — чтобы «unga yana yoz» и «yo‘q, ertaga» было понятно, о чём речь. */
export const before = (msgs: Msg[]) => msgs.flatMap((m, i) => {
  const r = msgs[i + 1], a = r?.act;
  if (m.role !== 'user' || r?.role !== 'assistant') return [];
  const card = a && a.kind !== 'say' && a.kind !== 'open' && a.kind !== 'no' && a.kind !== 'day' ? { kind: a.kind, state: a.state, to: a.to?.id, body: a.body, title: a.title, mode: a.mode, from: a.from, to_day: a.to_day, due: a.due } : undefined;
  return [{ q: m.content, a: a?.text ?? r.ai?.answer ?? '', card }];
}).slice(-3);

/** Куда вести по «открой…»: точное название раздела важнее темы справки, но тема того же раздела ещё и подсветит кнопку. */
export function pagesFor(query: string, nav: { label: string; href: string }[], topics: any[], lang: 'ru' | 'uz') {
  const fold = (s: string) => s.toLowerCase().replace(/ё/g, 'е').replace(/['’‘ʻʼ`]/g, ''), words = fold(query).split(/\s+/).filter(Boolean);
  const stem = (w: string) => (w.length > 5 ? w.slice(0, -1) : w);
  const byTopic = topics.map((t) => ({ title: t.title[lang] as string, href: t.route as string, topic: t }));
  const once = <T extends { href: string }>(l: T[]) => l.filter((x, i) => l.findIndex((y) => y.href === x.href) === i);      // пять тем об одной странице — это одна страница
  const hit = nav.filter((n) => { const l = fold(n.label).split(/[^\p{L}\p{N}]+/u); return words.some((w) => w.length > 2) && words.every((w) => l.some((x) => x.startsWith(stem(w)))); });
  // «chat» — это «Chatlar», а не «Chat sozlamalari»: название без лишних слов точнее
  const exact = hit.filter((n) => fold(n.label) === fold(query)), whole = hit.filter((n) => fold(n.label).split(/[^\p{L}\p{N}]+/u).filter(Boolean).length === words.length), best = once(exact.length ? exact : whole.length ? whole : hit);
  if (!best.length) return once(byTopic);
  return best.slice(0, 4).map((n) => { const same = byTopic.filter((t) => t.href === n.href); return same.length === 1 ? { ...same[0], title: n.label } : { title: n.label, href: n.href }; });
}

/** Разговор из хранилища. retry — вопрос, ответ на который перезагрузка оборвала: его задаём заново. */
export function unpack(raw: string | null, user: number, now: number): { msgs: Msg[]; retry: string } {
  const none = { msgs: [], retry: '' };
  try {
    const d = JSON.parse(raw ?? '');
    if (d?.user !== user || !Array.isArray(d.msgs) || !(now - d.at < TTL)) return none;
    const msgs = d.msgs as Msg[], last = msgs[msgs.length - 1], ask = msgs[msgs.length - 2];
    if (last?.aiBusy && ask?.role === 'user') return { msgs: msgs.slice(0, -2), retry: ask.content };
    return { msgs, retry: '' };
  } catch { return none; }
}
