// Разговор «Спросить ИИ» живёт здесь, а не в окне: окно закрывается в чатах и на уроке, а вопрос и ответ должны остаться.
import { ApiError, api } from './api';
import { app, go } from './state.svelte';
import { routeOpen, visibleItems } from './nav';
import { KEY, before, history, pack, pagesFor, unpack, type Act, type Msg } from './ai-chat-core';

export const chat = $state({
  msgs: [] as Msg[], busy: false,
  exam: false,        // идёт тест: сервер на вопросы не отвечает
  fresh: false,       // ответ пришёл, пока окно было закрыто
  seen: false,        // окно сейчас открыто
  leave: 0,           // растёт, когда окно пора закрыть: открыли страницу
  rev: 0,             // растёт с каждым новым куском ответа: окно прокручивается к вопросу
});
let loadedFor = 0;

function save() {
  try { if (app.user) sessionStorage.setItem(KEY, pack(app.user.id, chat.msgs, Date.now())); } catch { /* приватный режим или нет места */ }
}

/** Вернуть разговор после перезагрузки страницы. */
export function restore() {
  const id = app.user?.id;
  if (!id || loadedFor === id) return;
  loadedFor = id;
  let raw: string | null = null;
  try { raw = sessionStorage.getItem(KEY); } catch { /* */ }
  const r = unpack(raw, id, Date.now());
  chat.msgs = r.msgs;
  if (r.retry) void ask(r.retry);
}

export function reset() { if (chat.busy) return; chat.msgs = []; chat.fresh = false; save(); }

/** Открыть страницу и подсветить нужную кнопку; окно закрывается, чтобы её не загораживать. */
export function goPage(p: { href: string; title: string; topic?: any }) {
  chat.leave++;
  go(p.href);
  const t = p.topic;
  if (t?.target) setTimeout(() => void import('./tour.svelte').then(({ pointAt }) => pointAt([t.target, 'tab-' + t.target.replace(/^nav-/, ''), 'tab-more'], p.title, '', t.group)), 450);
}

/** Чего хочет человек: карточка действия или готовый ответ. null — вопрос к базе знаний; q — он же, понятный без прошлых фраз. */
async function command(text: string, past: ReturnType<typeof before>, norule = false): Promise<{ act: Act | null; q?: string; find?: string }> {
  const { act, q, find } = await api.post('/api/search/chat/act', { text, before: past, norule });
  if (!act) return { act: null, q, find };
  const id = `ai-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;      // повторное нажатие не отправит сообщение дважды
  if (act.kind === 'write' || act.kind === 'task') return { act: { ...act, id, to: act.people.length === 1 && !act.guess ? act.people[0] : undefined } };
  if (act.kind === 'ask') return { act: { ...act, id, anon: false } };
  if (act.kind !== 'open' && act.kind !== 'no' && act.kind !== 'say') return { act: { ...act, id } };
  const nav = act.kind === 'open' ? visibleItems().map((i) => ({ label: i.label(), href: i.href })) : [];
  const pages = pagesFor(act.query ?? '', nav, act.pages, app.lang === 'uz' ? 'uz' : 'ru').filter((p) => routeOpen(p.href.split('?')[0]));
  if (act.kind === 'open' && !pages.length && !norule) return command(text, past, true);      // правила не нашли такую страницу — пусть фразу поймёт модель
  if (act.kind === 'open' && !pages.length && !act.sure) return { act: null };
  return { act: { ...act, id, pages } };
}

/** Ответа в базе нет — вопрос руководителю, только по кнопке. */
export async function toLeader(m: Msg) {
  if (m.asking || m.ai?.queued || !m.q) return;
  m.asking = true; m.askErr = false;
  try { const r = await api.post('/api/questions', { body: m.q, source: 'search', via: 'ai' }); m.ai = { ...m.ai, queued: true, dup: r.dup }; } catch { m.askErr = true; }
  m.asking = false; save(); chat.rev++;
}

/** Сохранить изменение карточки: выбран человек, отправлено, отменено. */
export const saveChat = () => save();

// два запроса сразу: быстрый (база знаний + данные портала) показывается тут же, ИИ подключается, когда ответит. plain — точно вопрос, команду не ищем
export async function ask(t: string, plain = false) {
  if (chat.busy) return;
  chat.busy = true;
  const past = before(chat.msgs);
  chat.msgs.push({ role: 'user', content: t });
  const messages = history(chat.msgs);
  chat.msgs.push({ role: 'assistant', content: '', kbBusy: true, aiBusy: true });
  const m = chat.msgs[chat.msgs.length - 1];
  save(); chat.rev++;
  let cut = false;    // связь оборвалась (в том числе перезагрузкой страницы), а не сервер отказал
  const fail = (e: unknown) => { cut = !(e instanceof ApiError); if (!cut && (e as ApiError).code === 'exam_running') chat.exam = true; m.ai = { mode: 'err' }; };
  const { act, q, find }: { act: Act | null; q?: string; find?: string } = plain ? { act: null } : await command(t, past).catch((e) => { if (!(e instanceof ApiError) || e.code === 'exam_running') fail(e); return { act: null }; });
  if (q) messages[messages.length - 1].content = q;
  m.q = q || t;
  if (act) {
    const old = chat.msgs[chat.msgs.length - 3]?.act;
    if (act.fix && old && old.kind === act.kind && !old.state) old.state = 'off';      // исправленная карточка заменяет прежнюю: отправить обе нельзя
    m.act = act; m.kbBusy = m.aiBusy = false; chat.rev++;
    if (act.kind === 'open' && act.pages?.length === 1 && !act.stay) { act.state = 'done'; goPage(act.pages[0]); }
  } else if (chat.exam || cut) m.kbBusy = m.aiBusy = false;
  else await Promise.all([
    api.post('/api/search/chat/kb', { messages, find, said: t }).then((r) => { m.kb = r; }).catch(() => { m.kb = null; }).finally(() => { m.kbBusy = false; chat.rev++; }),
    api.post('/api/search/chat', { messages, find, said: t }).then((r) => { m.ai = r; }).catch(fail).finally(() => { m.aiBusy = false; chat.rev++; }),
  ]);
  if (chat.exam) chat.msgs.splice(-2);   // вопрос не ушёл: убираем его, вместо разговора — объяснение
  else if (!chat.seen && act?.state !== 'done') chat.fresh = true;
  chat.busy = false;
  if (!cut) save();   // при обрыве в хранилище остаётся вопрос без ответа: после перезагрузки он уйдёт снова
}
