// Чаты, которые только что удалили или покинули: в списке их уже нет, но на сервер запрос уйдёт по истечении срока «Отменить».
// Живёт вне Chat.svelte: из раздела можно уйти и вернуться, пока идёт отсчёт.
import { deferDelete } from '../lib/dialog.svelte';
import { commitDelete } from '../lib/defer-delete';

export const removing = $state({ ids: [] as string[] });
const timers = new Map<string, number>();
let reload: () => Promise<unknown> = async () => {};
/** Открытый раздел «Чаты» сообщает, как перечитать свой список. */
export const onRemoved = (f: () => Promise<unknown>) => { reload = f; };

export function removeChat(id: string, text: string, send: () => Promise<unknown>) {
  if (removing.ids.includes(id)) return;
  const show = () => { timers.delete(id); removing.ids = removing.ids.filter((x) => x !== id); };
  timers.set(id, deferDelete(text, {
    full: true, keep: true,
    hide: () => { removing.ids = [...removing.ids, id]; },
    restore: show,
    // сначала свежий список, потом снимаем скрытие — иначе удалённый чат мелькнёт
    commit: async () => { await send(); await reload().catch(() => {}); show(); },
  }));
}
/** Чат открыли снова (например, через поиск), пока идёт отсчёт: удаляем сразу, чтобы не стереть то, что человек сейчас напишет. */
export const removeNow = (id: string) => { const t = timers.get(id); if (t != null) void commitDelete(t); };
