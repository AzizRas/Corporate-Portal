// Service Worker портала: оболочка приложения офлайн + Web Push.
// Кэшируем только то, что безопасно: неизменяемые файлы /assets/* (в имени хэш) и иконки. API и страницы всегда идут в сеть —
// данные сотрудников не оседают в кэше. Если сети нет, при открытии портала показываем сохранённую оболочку.
const VERSION = 'qadam-v2';   // новая версия при смене меню: старая оболочка из кэша PWA не должна показать прежнее меню
const SHELL = ['/', '/icon.svg', '/icon-192.png'];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(VERSION).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== VERSION).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== location.origin || url.pathname.startsWith('/api/')) return;
  if (url.pathname.startsWith('/assets/')) {
    // файл с хэшем в имени не меняется: сначала кэш, при промахе — сеть и запись в кэш
    e.respondWith(caches.match(req).then((hit) => hit || fetch(req).then((res) => {
      if (res.ok) { const copy = res.clone(); caches.open(VERSION).then((c) => c.put(req, copy)); }
      return res;
    })));
    return;
  }
  if (req.mode === 'navigate') {
    // страница: всегда свежая из сети, офлайн — сохранённая оболочка
    e.respondWith(fetch(req).catch(() => caches.match('/')));
  }
});

/** Портал открыт, но не в фокусе: пусть прозвучит сама вкладка, тогда уведомление молчит. Не ответила за 0,7 с (спит) или браузер ещё не разрешил ей звук — звучит система. */
function rings(list, kind) {
  if (!list.length) return Promise.resolve(false);
  return new Promise((done) => {
    let left = list.length;
    setTimeout(() => done(false), 700);
    for (const c of list) {
      const ch = new MessageChannel();
      ch.port1.onmessage = (m) => { if (m.data === true) done(true); else if (!--left) done(false); };
      c.postMessage({ type: 'sound?', kind }, [ch.port2]);
    }
  });
}

self.addEventListener('push', (e) => {
  let d = {};
  try { d = e.data ? e.data.json() : {}; } catch { d = { body: e.data ? e.data.text() : '' }; }
  // портал открыт и в фокусе — человек и так видит сообщение (звук/значок обновит сам портал), шторку не засоряем
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(async (list) => {
    if (list.some((c) => c.focused && c.visibilityState === 'visible')) return;
    const rang = !d.silent && await rings(list, d.sticky ? 'urgent' : 'msg');
    return self.registration.showNotification(d.title || 'Qadam', {
    body: d.body || '',
    icon: '/icon-192.png',
    badge: '/badge-72.png',
    data: { url: d.url || '/#/', reply: d.reply || null },
    // «Ответить» прямо из уведомления: где браузер умеет поле ввода — отвечаем сразу, иначе открываем чат
    actions: d.reply ? [{ action: 'reply', type: 'text', title: 'Javob yozish / Ответить', placeholder: 'Javob… / Ответ…' }] : [],
    tag: d.tag || d.url || undefined,       // несколько сообщений из одного чата не копятся в шторке
    renotify: !!(d.tag || d.url) && !d.silent,
    requireInteraction: !!d.sticky,   // срочное не исчезает само
    silent: !!d.silent || rang,  // «отправить без звука» из чата или уже прозвучал сам портал
    });
  }));
});

self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  const data = e.notification.data || {};
  const url = data.url || '/#/';
  const text = typeof e.reply === 'string' ? e.reply.trim() : '';
  if (e.action === 'reply' && text && data.reply && data.reply.channel) {
    // отвечаем от имени сотрудника по его сессии; не вышло (сессия истекла, нет сети) — открываем чат
    e.waitUntil(fetch('/api/chat/' + encodeURIComponent(data.reply.channel), {
      method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ body: text.slice(0, 4096), reply_to: data.reply.id }),
    }).then((r) => { if (!r.ok) throw new Error('send'); }).catch(() => self.clients.openWindow(url)));
    return;
  }
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((list) => {
    // вкладкой управляет не этот worker — перейти в ней нельзя, открываем новую
    for (const c of list) { if ('focus' in c) { return c.focus().then((w) => w.navigate(url)).catch(() => self.clients.openWindow(url)); } }
    return self.clients.openWindow(url);
  }));
});
