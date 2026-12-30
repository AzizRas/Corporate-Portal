// Разговор «Спросить ИИ» живёт здесь, а не в окне: окно закрывается в чатах и на уроке, а вопрос и ответ должны остаться.
import { ApiError, api } from './api';
import { app } from './state.svelte';
import { KEY, pack, unpack, type Msg } from './ai-chat-core';

export const chat = $state({
  msgs: [] as Msg[], busy: false,
  exam: false,        // идёт тест: сервер на вопросы не отвечает
  fresh: false,       // ответ пришёл, пока окно было закрыто
  seen: false,        // окно сейчас открыто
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

// два запроса сразу: быстрый (база знаний + данные портала) показывается тут же, ИИ подключается, когда ответит
export async function ask(t: string) {
  if (chat.busy) return;
  chat.busy = true;
  chat.msgs.push({ role: 'user', content: t });
  const messages = chat.msgs.map((m) => ({ role: m.role, content: m.role === 'user' ? m.content : (m.ai?.answer || '') })).filter((m) => m.content).slice(-8);
  chat.msgs.push({ role: 'assistant', content: '', kbBusy: true, aiBusy: true });
  const m = chat.msgs[chat.msgs.length - 1];
  save(); chat.rev++;
  let cut = false;    // связь оборвалась (в том числе перезагрузкой страницы), а не сервер отказал
  await Promise.all([
    api.post('/api/search/chat/kb', { messages }).then((r) => { m.kb = r; }).catch(() => { m.kb = null; }).finally(() => { m.kbBusy = false; chat.rev++; }),
    api.post('/api/search/chat', { messages }).then((r) => { m.ai = r; })
      .catch((e) => { cut = !(e instanceof ApiError); if (!cut && e.code === 'exam_running') chat.exam = true; m.ai = { mode: 'err' }; }).finally(() => { m.aiBusy = false; chat.rev++; }),
  ]);
  if (chat.exam) chat.msgs.splice(-2);   // вопрос не ушёл: убираем его, вместо разговора — объяснение
  else if (!chat.seen) chat.fresh = true;
  chat.busy = false;
  if (!cut) save();   // при обрыве в хранилище остаётся вопрос без ответа: после перезагрузки он уйдёт снова
}
