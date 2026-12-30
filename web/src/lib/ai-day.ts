// «Что у меня сегодня»: собираем из обычных запросов портала, без ИИ. Закрытые разделы не спрашиваем.
import { api } from './api';
import { loadAsks } from './asks';
import { notif } from './notify.svelte';
import { can } from './state.svelte';

export interface Day { shift: string | null; off: boolean; tasks: { title: string; late: boolean }[]; left: number; chats: number; asks: number }
export async function loadDay(): Promise<Day> {
  const none = () => null;
  const [t, s, a] = await Promise.all([can('tasks') ? api.get('/api/tasks').catch(none) : null, can('schedule') ? api.get('/api/schedule/me').catch(none) : null, loadAsks().catch(none)]);
  const day = s?.days?.find((d: any) => d.day === s.today), open = (t?.items ?? []).filter((x: any) => !x.done_at), now = open.filter((x: any) => x.overdue || (s?.today && x.due === s.today));
  return { shift: day?.kind === 'work' && day.shift_start ? `${day.shift_start}–${day.shift_end}` : null, off: day?.kind === 'off', tasks: (now.length ? now : open).slice(0, 4).map((x: any) => ({ title: x.title, late: x.overdue })), left: open.length, chats: notif.chat_total ?? 0, asks: a?.items.length ?? 0 };
}
