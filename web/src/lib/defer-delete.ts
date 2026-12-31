// Мягкое удаление с «Отменить»: запись убирается из списка сразу, настоящее удаление — через несколько секунд, если не отменили. Чистый модуль: проверяется тестом.
export const UNDO_MS = 5000;
/** keep — удаление уже подтверждено в окне: если вкладку закрыли до срока, выполнить его сразу (flushDeletes), а не забыть. */
export interface DeferOptions { hide: () => void; restore: () => void; commit: () => Promise<unknown>; ms?: number; keep?: boolean }
export interface DeferHooks { onAdd: (item: { id: number; ms: number; undo: () => void }) => void; onDrop: (id: number) => void; onFail: () => void }

let seq = 0;
const waiting = new Map<number, { keep: boolean; run: () => Promise<void> }>();
/** Возвращает id. undo до срока возвращает запись и отменяет удаление; после срока вызывается commit, а при его ошибке запись возвращается и вызывается onFail. */
export function scheduleDelete(o: DeferOptions, h: DeferHooks): number {
  const id = ++seq, ms = o.ms ?? UNDO_MS;
  o.hide();
  // true — ещё ждали: плашку убираем, таймер больше не нужен
  const settle = () => { if (!waiting.delete(id)) return false; clearTimeout(timer); h.onDrop(id); return true; };
  const run = async () => {
    if (!settle()) return;
    try { await o.commit(); } catch { o.restore(); h.onFail(); }
  };
  const timer = setTimeout(run, ms);
  waiting.set(id, { keep: !!o.keep, run });
  h.onAdd({ id, ms, undo: () => { if (settle()) o.restore(); } });
  return id;
}
/** Не ждать срока: выполнить удаление сейчас. */
export const commitDelete = (id: number) => waiting.get(id)?.run();
/** Вкладку закрывают: выполнить подтверждённые удаления. */
export function flushDeletes() { for (const w of [...waiting.values()]) if (w.keep) void w.run(); }
