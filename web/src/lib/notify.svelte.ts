// Опрос уведомлений: непрочитанные сообщения чата, новости, упоминания, решения по выходным. Браузерные уведомления — если разрешены.
import { dtf } from './dtf';
import { api } from './api';
import { same } from './keep-rows';
import { app } from './state.svelte';
import { st } from './s18n';
import { live, onLive, startLive } from './live.svelte';

export const notif = $state({ prefs: null as null | { quiet_from: string | null; quiet_to: string | null }, chat: {} as Record<string, { n: number; mentions: number; muted?: boolean; marked?: boolean }>, chat_total: 0, inbox_todo: 0, ariza: { eta: 0, akt: 0 }, items: [] as any[], unread: 0, toasts: [] as { id: number; title: string; body: string; link: string | null }[] });
let seen = 0, started = false, timer: ReturnType<typeof setInterval> | undefined, baseTitle = document.title;

// тихие часы: без всплывающих и браузерных уведомлений (счётчики остаются)
function quietNow() {
  const p = notif.prefs; if (!p?.quiet_from || !p.quiet_to) return false;
  const t = dtf('en-GB', { timeZone: 'Asia/Tashkent', hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date());
  const [f, to] = [p.quiet_from, p.quiet_to];
  return f <= to ? t >= f && t < to : t >= f || t < to;
}
const canPush = () => 'Notification' in window && Notification.permission === 'granted';
export async function enableBrowserNotifications() {
  if (!('Notification' in window)) return false;
  return (await Notification.requestPermission()) === 'granted';
}

async function tick() {
  if (!app.user) return;
  try {
    const r = await api.get('/api/notify');
    // ответы и «@» из чата в колокольчик не попадают, но всплывают подсказкой, как прежде
    const all = [...r.items, ...(r.pings ?? [])].sort((a: any, b: any) => b.id - a.id), fresh = all.filter((i: any) => !i.read && i.id > seen);
    const firstRun = seen === 0 && !started;
    if (all.length) seen = Math.max(seen, ...all.map((i: any) => i.id));
    const prevChat = notif.chat_total;
    // счётчики те же — объект не меняем: иначе перерисуется весь список чатов
    if (!same(notif.chat, r.chat)) notif.chat = r.chat;
    notif.chat_total = r.chat_total; notif.inbox_todo = r.inbox_todo ?? 0; notif.items = r.items; notif.unread = r.unread; notif.prefs = r.prefs;
    if (!firstRun && !quietNow()) {
      for (const i of fresh.slice(0, 3)) {
        notif.toasts.push({ id: i.id, title: i.title, body: i.body, link: i.link });
        setTimeout(() => { notif.toasts = notif.toasts.filter((x) => x.id !== i.id); }, 7000);
        if (document.hidden && canPush()) try { new Notification(i.title, { body: i.body }); } catch { /* */ }
      }
      if (r.chat_total > prevChat && document.hidden && canPush()) try { new Notification(st('nt_new_msgs'), { body: `+${r.chat_total - prevChat}` }); } catch { /* */ }
    }
    started = true;
    const n = r.chat_total + r.unread;
    document.title = n ? `(${n}) ${baseTitle}` : baseTitle;
  } catch { /* временно нет связи */ }
}
// пересчёт по событиям потока: пачку событий (несколько сообщений подряд) схлопываем в один запрос
let soon: ReturnType<typeof setTimeout> | undefined;
function tickSoon(ms = 350) { clearTimeout(soon); soon = setTimeout(() => { void tick(); }, ms); }
const meId = () => app.user?.id;
/** Счётчики «Заявок клиентов»: только у тех, у кого есть роль в заявках. */
export async function refreshAriza() {
  if (!app.user?.arizalar_role || app.user.arizalar_role === 'brand') return;
  try { notif.ariza = await api.get('/api/ariza/count'); } catch { /* временно нет связи */ }
}
export function startNotify() {
  if (timer) return;
  startLive();
  tick();
  void refreshAriza();
  onLive('ariza', () => { void refreshAriza(); });
  onLive('notify', () => tickSoon(0));
  onLive('chat', (ev) => {
    if (ev.type === 'resync') { tickSoon(0); return; }
    // счётчик непрочитанного меняют новые и удалённые сообщения, прочтение мной (и в другой вкладке), очистка
    const open = !document.hidden && decodeURIComponent(location.hash.replace(/^#\/chat\//, '').split('?')[0]) === ev.channel;
    if (ev.type === 'new_msg' && ev.message && !ev.thread_id && ev.message.user_id !== meId() && !ev.message.system && !open) {
      // сразу +1 в списке, точное число — запросом следом
      const c = notif.chat[ev.channel!] ?? { n: 0, mentions: 0 };
      const mention = (Array.isArray(ev.message.mentions) && ev.message.mentions.includes(meId())) || (ev.message.reply_user_id === meId() && !ev.channel!.startsWith('dm:'));
      notif.chat[ev.channel!] = { ...c, n: c.n + 1, mentions: c.mentions + (mention ? 1 : 0), marked: false };
      tickSoon(1500);
    } else if (ev.type === 'read' && ev.userId === meId() && !ev.thread_id) tickSoon(100);
    else if (ev.type === 'replies') tickSoon(100);
    else if (ev.type === 'del_msg' || ev.type === 'cleared' || ev.type === 'list') tickSoon(1500);
  });
  // страховка на случай, если поток недоступен (прокси режет SSE): редкий опрос, пока соединения нет
  timer = setInterval(() => { if (!document.hidden && !live.connected) tick(); }, 15000);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) tickSoon(0); });
}
export const refreshNotify = tick;
export async function markRead(ids?: number[]) {
  await api.post('/api/notify/read', ids ? { ids } : { all: true });
  await tick();
}
