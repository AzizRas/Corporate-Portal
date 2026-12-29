// Звук уведомлений, пока портал открыт хотя бы в одной вкладке. Файлов нет: два коротких сигнала собирает WebAudio.
// Закрытый портал звучит системным звуком: свой звук для push браузеры не разрешают.
// Настройка — на устройстве (localStorage). Одна серия сообщений и несколько вкладок дают один сигнал.
export type Sound = 'msg' | 'urgent';
const KEY = 'qadam-sound', AT = 'qadam-sound-at', GAP = 1500;
export type SoundPrefs = { on: boolean; vol: number };

export function soundPrefs(): SoundPrefs {
  try {
    const p = JSON.parse(localStorage.getItem(KEY) ?? '{}') ?? {};
    return { on: p.on !== false, vol: typeof p.vol === 'number' && p.vol >= 0 && p.vol <= 1 ? p.vol : 0.6 };
  } catch { return { on: true, vol: 0.6 }; }
}
export function saveSound(p: SoundPrefs) { try { localStorage.setItem(KEY, JSON.stringify(p)); } catch { /* приватный режим */ } }

/** Идёт запись голосового: сигнал попал бы в неё. */
export const hush = { on: false };

let ctx: AudioContext | null = null, sleep: ReturnType<typeof setTimeout> | undefined;
/** Звук браузер разрешает только после первого нажатия на странице; null — пока нельзя. */
async function ready(): Promise<AudioContext | null> {
  if (typeof AudioContext === 'undefined') return null;
  // до первого нажатия контекст не создаём: браузер всё равно его остановит и напишет предупреждение
  if (!ctx && (navigator as any).userActivation?.hasBeenActive === false) return null;
  try {
    ctx ??= new AudioContext();
    clearTimeout(sleep);
    if (ctx.state !== 'running') await Promise.race([ctx.resume(), new Promise((r) => setTimeout(r, 300))]);
    return (ctx.state as string) === 'running' ? ctx : null;
  } catch { return null; }
}
const rest = () => { clearTimeout(sleep); sleep = setTimeout(() => void ctx?.suspend().catch(() => {}), 1500); };   // не держим звуковую карту занятой

// [частота, начало, длина, громкость]
const NOTES: Record<Sound, [number, number, number, number][]> = {
  msg: [[1046.5, 0, 0.32, 0.5], [1568, 0.07, 0.42, 0.4]],
  urgent: [[784, 0, 0.2, 0.6], [987.8, 0.14, 0.2, 0.6], [1318.5, 0.28, 0.5, 0.7]],
};
function ring(c: AudioContext, kind: Sound, vol: number) {
  const t = c.currentTime + 0.02;
  for (const [f, at, len, g] of NOTES[kind]) {
    const o = c.createOscillator(), a = c.createGain();
    o.type = kind === 'msg' ? 'sine' : 'triangle'; o.frequency.value = f;
    a.gain.setValueAtTime(0.0001, t + at);
    a.gain.exponentialRampToValueAtTime(Math.max(0.0002, g * vol * vol), t + at + 0.012);
    a.gain.exponentialRampToValueAtTime(0.0001, t + at + len);
    o.connect(a).connect(c.destination); o.start(t + at); o.stop(t + at + len + 0.02);
  }
  rest();
}

/** Сигнал с учётом настройки. true — системному уведомлению звучать не нужно: прозвучали сами (или только что, в том числе в другой вкладке) либо человек выключил звук. */
export async function playSound(kind: Sound): Promise<boolean> {
  const p = soundPrefs();
  if (hush.on || !p.on || !p.vol) return true;
  const c = await ready();
  if (!c) return false;
  const go = () => {
    const k = `${AT}-${kind}`;
    try {
      const past = Date.now() - Number(localStorage.getItem(k) ?? 0);
      if (past >= 0 && past < GAP) return;
      localStorage.setItem(k, String(Date.now()));
    } catch { /* без хранилища вкладки не договорятся — лучше лишний сигнал, чем никакого */ }
    ring(c, kind, p.vol);
  };
  // замок: вкладки проверяют и ставят отметку по очереди
  if (navigator.locks) await navigator.locks.request(AT, go); else go();
  return true;
}
/** «Прослушать» в настройках: без проверки серии и выключателя. */
export async function testSound(kind: Sound, vol: number) { const c = await ready(); if (c) ring(c, kind, vol); }

/** Safari разрешает звук только из обработчика нажатия: готовим контекст при первом. */
export function armSound() {
  const wake = () => { removeEventListener('click', wake, true); removeEventListener('keydown', wake, true); void ready().then((c) => { if (c) rest(); }); };
  addEventListener('click', wake, true); addEventListener('keydown', wake, true);
  // push пришёл, а портал не в фокусе: service worker спрашивает, прозвучит ли сигнал здесь
  navigator.serviceWorker?.addEventListener('message', (e) => {
    if (e.data?.type !== 'sound?' || !e.ports[0]) return;
    void playSound(e.data.kind === 'urgent' ? 'urgent' : 'msg').then((ok) => e.ports[0].postMessage(ok), () => e.ports[0].postMessage(false));
  });
}
