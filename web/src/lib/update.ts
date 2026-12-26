// Новая версия портала: после выкладки открытая вкладка сама узнаёт о ней и предлагает обновиться.
// Выкладка обрывает поток /api/live, поэтому проверяем сразу после переподключения; запасные случаи — возврат на вкладку и раз в 10 минут.
import { mount } from 'svelte';
import UpdateBar from '../components/UpdateBar.svelte';
import { vp } from '../chat/voice.svelte';
import { onLive } from './live.svelte';
import { canReload, newBuild } from './update-core';

const KEY = 'update-reload';
let build: string | null = null, touched = false, hiddenAt = document.hidden ? Date.now() : 0, lastCheck = 0, busy = false;
let later: ReturnType<typeof setTimeout> | undefined;

const loaded = () => [...document.querySelectorAll('script[src], link[href]')].map((e) => new URL((e as HTMLScriptElement).src || (e as HTMLLinkElement).href, location.href).pathname);

async function check() {
  if (build) return;
  // слишком часто — не пропускаем, а откладываем: иначе проверка сразу после выкладки могла потеряться
  const wait = busy ? 5_000 : lastCheck + 5_000 - Date.now();
  if (wait > 0) { clearTimeout(later); later = setTimeout(() => void check(), wait); return; }
  busy = true; lastCheck = Date.now();
  try {
    const r = await fetch('/', { cache: 'no-store' });
    if (r.ok) build = newBuild(await r.text(), loaded());
  } catch { /* нет сети — проверим в следующий раз */ } finally { busy = false; }
  if (build) mount(UpdateBar, { target: document.body });
}

// человек что-то нажимал или вводил на этой странице — сами не перезагружаем, только предлагаем
for (const ev of ['input', 'change', 'click', 'drop', 'paste']) document.addEventListener(ev, () => { touched = true; }, true);
window.addEventListener('hashchange', () => { touched = false; });
document.addEventListener('visibilitychange', () => {
  hiddenAt = document.hidden ? Date.now() : 0;
  if (!document.hidden) void check();
});
onLive('update', (ev) => { if (ev.type === 'resync') void check(); });
setInterval(() => void check(), 10 * 60_000);
setInterval(() => {
  if (!build || !hiddenAt) return;
  let tried: string | null = null;
  try { tried = sessionStorage.getItem(KEY); } catch { return; }   // без отметки можно зациклиться — остаётся кнопка
  const calm = canReload({
    hiddenMs: Date.now() - hiddenAt, touched, build, triedBuild: tried, online: navigator.onLine,
    dialog: !!document.querySelector('dialog[open], [aria-modal="true"]'),
    playing: vp.playing || [...document.querySelectorAll('video, audio')].some((m) => !(m as HTMLMediaElement).paused),
  });
  if (!calm) return;
  try { sessionStorage.setItem(KEY, build); } catch { return; }
  location.reload();
}, 15_000);
void check();
