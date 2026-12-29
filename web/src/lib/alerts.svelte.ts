// Карточки справа вверху и уведомления браузера. Правила:
//   портал в фокусе, открыт этот же чат — ничего; открыт другой раздел — карточка,
//   а если портал установлен как программа — ещё и уведомление системы, как у Telegram: service worker при окне в фокусе молчит;
//   человек в другой вкладке или программе — уведомление браузера (service worker, public/sw.js), а если push на устройстве не подключён — отсюда;
//   карточка при этом ждёт его возвращения: иначе в списке чатов виден только счётчик, и непонятно, откуда сообщение.
// Кому и что показать, решает сервер (push.ts, alertTo): состав чата, заглушённые чаты, тихие часы.
import { app, go, restart } from './state.svelte';
import { onLive } from './live.svelte';
import { personName } from './deleted';
import { attachPush, detachPush } from './push-owner';
import { armSound, chatSound, playSound, type Sound } from './sound';
import { disablePush, enablePush, pushState } from './push';

export type Toast = {
  key: string; title: string; body?: string; link?: string | null; icon?: 'bell';
  author?: { id: number; name: string; avatar_v: number } | null; photo?: string | null;
  /** сообщений из этого чата в одной карточке */ n?: number; mention?: boolean; /** карточка об одном предмете: обновляется, сообщения не считает */ one?: boolean;
  channel?: string; offer?: boolean; /** «без звука» */ silent?: boolean; /** ответ прямо из уведомления */ reply?: { channel: string; id: number };
  /** сотрудник вернулся и ждёт проверки: сигнал заметнее */ urgent?: boolean;
  ms?: number; left?: number;
};
/** На телефоне карточки закрывали пол-экрана: там видна одна, самая новая (остальное — в колокольчике); предложение включить уведомления — вторым. */
const max = (list: Toast[]) => (globalThis.matchMedia?.('(max-width: 880px)').matches ? (list.some((x) => x.offer) ? 2 : 1) : 3);
const MS = 6000, STEP = 200;
export const toasts = $state({ list: [] as Toast[], more: 0 });
/** Карточку держат: курсор, фокус с клавиатуры или палец (задаёт Toasts.svelte). */
export const hold = { on: () => false };
const uz = () => app.lang === 'uz';

let timer: ReturnType<typeof setInterval> | undefined;
// время идёт, только пока человек в портале и на карточку не навели курсор
function step() {
  if (hold.on() || away()) return;
  let gone = false;
  for (const x of toasts.list) if (x.left !== undefined && (x.left -= STEP) <= 0) gone = true;
  if (gone) toasts.list = toasts.list.filter((x) => x.left === undefined || x.left > 0);
  settle();
}
function settle() {
  if (toasts.list.every((x) => x.offer)) toasts.more = 0;
  if (!toasts.list.length) { clearInterval(timer); timer = undefined; }
}
export function addToast(x: Toast) {
  const old = x.channel ? toasts.list.find((y) => y.key === x.key) : undefined;
  const card: Toast = { ...x, n: x.one ? 1 : (old?.n ?? 0) + 1, mention: x.mention || old?.mention, left: x.offer ? undefined : x.ms ?? MS };
  const rest = toasts.list.filter((y) => y.key !== x.key);
  // новое — сверху; лишнее уходит в строку «Ещё N». Предложение включить уведомления не вытесняется
  const list = x.offer ? [...rest, card] : [card, ...rest];
  while (list.length > max(list)) {
    let i = list.length - 1;
    if (list[i].offer) i--;
    const [out] = list.splice(i, 1);
    if (out.channel) toasts.more += out.n ?? 1;
  }
  toasts.list = list;
  timer ??= setInterval(step, STEP);
}
export function closeToast(key: string) { toasts.list = toasts.list.filter((x) => x.key !== key); settle(); }
export function closeAll() { toasts.list = []; settle(); }

/* ---- уведомления браузера ---- */
let push: Awaited<ReturnType<typeof pushState>> = 'off';
const granted = () => 'Notification' in window && Notification.permission === 'granted';
const away = () => document.hidden || !document.hasFocus();
const OFF = 'push-offer';
/** Включить на этом устройстве; без ключей push на сервере остаётся уведомление, пока портал открыт. */
export async function enableAlerts(): Promise<'on' | 'denied'> {
  push = await enablePush().catch(() => 'off' as const);
  if (push === 'off' && 'Notification' in window && Notification.permission === 'default') await Notification.requestPermission();
  return granted() ? 'on' : 'denied';
}
export async function togglePush(on: boolean) { if (on) return (push = await enablePush()); await disablePush(); try { localStorage.setItem(OFF, '1'); } catch { /* */ } return (push = 'idle'); }   // выключил сам — не предлагаем
const asked = () => { try { return !!localStorage.getItem(OFF); } catch { return true; } };
export function answerOffer(yes: boolean) {
  try { localStorage.setItem(OFF, '1'); } catch { /* приватный режим */ }
  closeToast('offer');
  if (yes) void enableAlerts().then((r) => addToast({ key: 'offer-r', icon: 'bell', title: r === 'on'
    ? (uz() ? 'Bildirishnomalar yoqildi' : 'Уведомления включены')
    : (uz() ? 'Brauzer sozlamalarida bloklangan' : 'Запрещены в настройках браузера') }));
}
function offer() {
  if (asked() || !('Notification' in window) || Notification.permission === 'denied') return;
  if (push !== 'idle' && !(push === 'off' && Notification.permission === 'default')) return;
  if (toasts.list.some((x) => x.offer)) return;
  addToast({ key: 'offer', offer: true, icon: 'bell', title: uz() ? 'Yangi xabarlarni o‘tkazib yubormang' : 'Не пропускайте новые сообщения',
    body: uz() ? 'Boshqa oyna yoki dasturda bo‘lsangiz ham bildirishnoma keladi' : 'Уведомление придёт, даже если вы в другом окне или программе' });
}

// вкладок портала бывает несколько: та, что в фокусе, сообщает остальным «показано», и они молчат
const bc = typeof BroadcastChannel === 'undefined' ? null : new BroadcastChannel('qadam-alerts');
const shown = new Set<string>();
const seenElsewhere = (id: string) => { shown.add(id); if (shown.size > 200) shown.delete(shown.values().next().value!); };
if (bc) bc.onmessage = (e) => seenElsewhere(String(e.data));

const openChat = () => { const m = /^#\/chat\/([^?]+)/.exec(location.hash); try { return m ? decodeURIComponent(m[1]) : null; } catch { return null; } };
const installed = () => !!globalThis.matchMedia?.('(display-mode: standalone)').matches;
/** Установленная программа в фокусе: уведомление системы показываем сами. tag, data и кнопка — как в public/sw.js: нажатие обработает он же, а push о том же событии заменит, а не удвоит. */
async function system(x: Toast, rang: boolean) {
  if (!installed() || !granted() || push === 'idle') return;   // idle — человек отключил push на этом устройстве
  const url = (x.link || '#/').replace(/^#/, '/#');
  if (x.link && location.hash.split('?')[0] === url.slice(1)) return;   // нужная страница и так открыта
  try {
    const reg = await navigator.serviceWorker.getRegistration(), tag = x.one || (!x.channel && x.icon !== 'bell') ? x.key : url;
    await reg?.showNotification(x.title, { body: x.body ?? '', icon: '/icon-192.png', badge: '/badge-72.png', tag, renotify: !x.silent, silent: !!x.silent || rang,
      data: { url, reply: x.reply ?? null }, actions: x.reply ? [{ action: 'reply', type: 'text', title: 'Javob yozish / Ответить', placeholder: 'Javob… / Ответ…' }] : [] } as NotificationOptions);
  } catch { /* карточка в портале уже показана */ }
}
const ringFor = (x: Toast) => (x.silent ? Promise.resolve(false) : playSound((x.urgent ? 'urgent' : 'msg') as Sound).catch(() => false));
/** id — общий для всех вкладок номер события. */
function deliver(id: string, x: Toast) {
  if (!away()) {
    bc?.postMessage(id);
    if (x.channel && openChat() === x.channel) { if (!x.silent && !x.one) chatSound('in'); return; }   // чат на экране: карточка не нужна, только тихий сигнал; реакция — без звука
    addToast(x);
    void ringFor(x).then((rang) => system(x, rang));   // прозвучали сами — уведомление системы молчит
    if (x.icon !== 'bell') offer();
    return;
  }
  setTimeout(async () => {
    if (shown.has(id)) return;   // показала вкладка, которая в фокусе
    if (!(x.channel && openChat() === x.channel)) addToast(x);   // дождётся возвращения; в открытом чате сообщение видно и так
    if (granted() && push === 'on') return;   // при подключённом push уведомление покажет service worker, он же попросит вкладку прозвучать
    const rang = await ringFor(x);
    if (!granted()) return;
    try {
      const n = new Notification(x.title, { body: x.body, icon: '/icon-192.png', tag: x.one ? x.key : x.channel ?? x.key, silent: !!x.silent || rang });
      n.onclick = () => { window.focus(); closeToast(x.key); if (x.link) go(x.link); n.close(); };
    } catch { /* телефон: только через service worker */ }
  }, 300);
}

/** Уведомление из колокольчика (или «@» и ответ, когда потока событий нет). */
export function notice(i: { id: number; title: string; body: string; link: string | null }) {
  deliver(`n${i.id}`, { key: `n${i.id}`, icon: 'bell', title: i.title, body: i.body?.startsWith('#') ? '' : i.body, link: i.link });
}
// cookie общая на все вкладки: вышли или вошли под другим аккаунтом в одной — остальные не должны показывать прежний
const tabs = typeof BroadcastChannel === 'undefined' ? null : new BroadcastChannel('qadam-session');
export const tellTabs = (id: number | null) => tabs?.postMessage(id);
if (tabs) tabs.onmessage = (e) => { if (app.user && e.data !== app.user.id) void restart(); };
/** Перед выходом: снять push с этого человека; медленная сеть выход не задерживает. */
export const detach = () => Promise.race([detachPush().catch(() => {}), new Promise<void>((r) => setTimeout(r, 2000))]);

let started = false;
export function startAlerts() {
  if (started) return;
  started = true;
  if (app.user) tellTabs(app.user.id);
  armSound();
  void pushState().then((s) => { push = s; if (s === 'on') return attachPush(); }).catch(() => {});
  onLive('alert', (a) => {
    if (a.type === 'resync') return;   // связь восстановилась: это не сообщение, иначе выйдет пустое уведомление без ссылки
    // контролёру: сотрудник вышел или вернулся (server/src/break-alerts.ts); проверить — держим дольше
    if (a.key) return deliver(a.id, { key: a.key, title: a.title, body: a.body, link: a.link, author: a.author, ms: 15000, urgent: String(a.id).endsWith('back') });
    const room = uz() ? a.name_uz || a.name_ru : a.name_ru, who = a.author ? personName(a.author.name) : '';
    if (a.rx) {   // реакция на моё сообщение: одна карточка на сообщение
      const more = a.rx.more ? (uz() ? ` va yana ${a.rx.more} kishi` : ` и ещё ${a.rx.more}`) : '';
      return deliver(`r${a.rx.ev}`, { key: `rx${a.id}`, one: true, channel: a.channel, title: [who + more, room].filter(Boolean).join(' · '), body: a.body, link: a.link, author: a.author });
    }
    deliver(`m${a.id}`, { key: `c${a.channel}`, channel: a.channel, title: [room, who].filter(Boolean).join(' · '), body: a.body, link: a.link,
      author: a.author ?? { id: 0, name: room, avatar_v: 0 }, photo: !a.author && a.photo_v ? `/api/chat/${encodeURIComponent(a.channel!)}/photo?v=${a.photo_v}` : null, mention: a.kind !== 'chat',
      silent: a.silent, reply: { channel: a.channel!, id: a.id } });
  });
  // вернувшегося уже проверили (в том числе другой контролёр) — карточка не нужна
  onLive('breaks', (ev) => { for (const p of ev.people ?? []) if (!p.items.some((i: any) => !i.ended_at || i.check_state === 'pending')) closeToast(`b${p.user_id}`); });
  // чат открыли или прочитали в другой вкладке — его карточка больше не нужна
  const drop = (ch: string | null | undefined) => { if (ch) closeToast(`c${ch}`); };
  onLive('chat', (ev) => { if (ev.type === 'rx' && !ev.n) closeToast(`rx${ev.messageId}`); });   // увидел в другой вкладке или реакцию сняли
  onLive('chat', (ev) => { if (ev.type === 'read' && ev.userId === app.user?.id && !ev.thread_id) drop(ev.channel); });
  addEventListener('hashchange', () => {
    const ch = openChat();
    drop(ch);
    for (const x of toasts.list) if (x.one && x.channel === ch) closeToast(x.key);
    // пришли по уведомлению браузера — та же карточка уже не нужна
    for (const x of toasts.list) if (x.link?.replace(/^\//, '') === location.hash) closeToast(x.key);
  });
}
