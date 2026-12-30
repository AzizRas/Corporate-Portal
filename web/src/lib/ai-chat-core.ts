// Разговор с ИИ между страницами и перезагрузками: чистые функции (их проверяет тест). Хранится во вкладке (sessionStorage), только для своего человека и не дольше рабочего дня.
export interface Msg { role: 'user' | 'assistant'; content: string; kb?: any; kbBusy?: boolean; ai?: any; aiBusy?: boolean }
export const KEY = 'ai-chat';
const KEEP = 30, TTL = 12 * 3600_000;

export const pack = (user: number, msgs: Msg[], now: number): string => {
  let list = msgs.slice(-KEEP);
  if (list[0]?.role === 'assistant') list = list.slice(1);      // ответ без своего вопроса не нужен
  return JSON.stringify({ user, at: now, msgs: list });
};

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
