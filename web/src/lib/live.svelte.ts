// Единый поток событий сервера (GET /api/live) на всю вкладку: чаты, уведомления, найм. Одно соединение вместо опросов —
// браузер держит не больше 6 соединений на сайт, и несколько потоков плюс таймеры тормозили обычные запросы.
// После обрыва и переподключения подписчики получают событие { type: 'resync' }: могли что-то пропустить — перечитать.
export type LiveEvent = { scope?: string; type?: string; channel?: string; [k: string]: any };
type Fn = (ev: LiveEvent) => void;
const subs = new Map<string, Set<Fn>>();
export const live = $state({ connected: false });
let es: EventSource | null = null, wasOpen = false, fails = 0;
let again: ReturnType<typeof setTimeout> | undefined;

function emit(scope: string, ev: LiveEvent) {
  for (const f of [...(subs.get(scope) ?? [])]) { try { f(ev); } catch { /* один подписчик не мешает остальным */ } }
}
export const resyncAll = () => { for (const s of subs.keys()) emit(s, { scope: s, type: 'resync' }); };
export function startLive() {
  if (es || typeof EventSource === 'undefined') return;
  es = new EventSource('/api/live');
  es.onmessage = (e) => {
    let ev: LiveEvent;
    try { ev = JSON.parse(e.data); } catch { return; }
    if (ev.type === 'hello') {
      live.connected = true; fails = 0;
      // переподключились — пропущенное не пришло: все перечитывают своё
      if (wasOpen) resyncAll();
      wasOpen = true;
      return;
    }
    if (ev.scope) emit(ev.scope, ev);
  };
  es.onerror = () => {
    live.connected = false;
    // ответ с ошибкой (502 во время выкладки) закрывает поток насовсем, сам браузер больше не подключится — открываем заново: 3 с, 6 с … до минуты
    if (es?.readyState !== EventSource.CLOSED) return;
    es = null;
    clearTimeout(again);
    again = setTimeout(startLive, Math.min(60_000, 3_000 * 2 ** fails++));
  };
}
export function stopLive() { clearTimeout(again); fails = 0; es?.close(); es = null; live.connected = false; wasOpen = false; }
/** Подписка на события области ('chat' | 'notify' | 'hire'); возвращает отписку. */
export function onLive(scope: string, fn: Fn) {
  let set = subs.get(scope);
  if (!set) subs.set(scope, (set = new Set()));
  set.add(fn);
  return () => { set!.delete(fn); };
}
/** То же внутри компонента: отписка — при его удалении. */
export function useLive(scope: string, fn: Fn) {
  $effect(() => onLive(scope, fn));
}
