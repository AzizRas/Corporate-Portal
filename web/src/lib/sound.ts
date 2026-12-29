// Звуки, пока портал открыт хотя бы в одной вкладке: уведомления (msg, urgent) и открытый чат (sent — ушло, in — пришло). Сами сигналы — в sound-synth.ts.
// Закрытый портал звучит системным звуком: свой звук для push браузеры не разрешают.
// Настройка — на устройстве (localStorage). Одна серия сообщений и несколько вкладок дают один сигнал.
export type Sound = 'msg' | 'urgent' | 'sent' | 'in';
const KEY = 'qadam-sound', AT = 'qadam-sound-at';
// в чате пишут быстро: там пауза между сигналами короче
const GAP: Record<Sound, number> = { msg: 1500, urgent: 1500, in: 400, sent: 0 };
export type SoundPrefs = { on: boolean; chat: boolean; vol: number };   // on — уведомления, chat — внутри открытого чата

export function soundPrefs(): SoundPrefs {
  try {
    const p = JSON.parse(localStorage.getItem(KEY) ?? '{}') ?? {};
    return { on: p.on !== false, chat: (p.chat ?? p.on) !== false, vol: typeof p.vol === 'number' && p.vol >= 0 && p.vol <= 1 ? p.vol : 0.6 };
  } catch { return { on: true, chat: true, vol: 0.6 }; }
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
const rest = () => { clearTimeout(sleep); sleep = setTimeout(() => void ctx?.suspend().catch(() => {}), 2500); };   // не держим звуковую карту занятой

async function ring(c: AudioContext, kind: Sound, vol: number) {
  const b = await (await import('./sound-synth')).soundBuffer(kind);
  const s = c.createBufferSource(), a = c.createGain();
  a.gain.value = vol * vol * 1.35; s.buffer = b;
  s.connect(a).connect(c.destination); s.start();
  rest();
}

/** Сигнал с учётом настройки. true — системному уведомлению звучать не нужно: прозвучали сами (или только что, в том числе в другой вкладке) либо человек выключил звук. */
export async function playSound(kind: Sound): Promise<boolean> {
  const p = soundPrefs();
  if (hush.on || !(kind === 'sent' || kind === 'in' ? p.chat : p.on) || !p.vol) return true;
  const c = await ready();
  if (!c) return false;
  let skip = false;
  const go = () => {
    const k = `${AT}-${kind}`;
    try {
      const past = Date.now() - Number(localStorage.getItem(k) ?? 0);
      if (past >= 0 && past < GAP[kind]) { skip = true; return; }
      localStorage.setItem(k, String(Date.now()));
    } catch { /* без хранилища вкладки не договорятся — лучше лишний сигнал, чем никакого */ }
  };
  // замок: вкладки проверяют и ставят отметку по очереди
  if (navigator.locks) await navigator.locks.request(AT, go); else go();
  if (!skip) await ring(c, kind, p.vol);
  return true;
}
/** «Прослушать» в настройках: без проверки серии и выключателя. */
export async function testSound(kind: Sound, vol: number) { const c = await ready(); if (c) await ring(c, kind, vol).catch(() => {}); }
/** Сигнал внутри чата: ошибка звука чату не мешает. */
export const chatSound = (kind: 'sent' | 'in') => void playSound(kind).catch(() => {});

/** Safari разрешает звук только из обработчика нажатия: готовим контекст при первом. */
export function armSound() {
  const wake = () => { removeEventListener('click', wake, true); removeEventListener('keydown', wake, true); void ready().then((c) => { if (c) rest(); }); void import('./sound-synth').then((m) => m.warm()).catch(() => {}); };
  addEventListener('click', wake, true); addEventListener('keydown', wake, true);
  // push пришёл, а портал не в фокусе: service worker спрашивает, прозвучит ли сигнал здесь
  navigator.serviceWorker?.addEventListener('message', (e) => {
    if (e.data?.type !== 'sound?' || !e.ports[0]) return;
    void playSound(e.data.kind === 'urgent' ? 'urgent' : 'msg').then((ok) => e.ports[0].postMessage(ok), () => e.ports[0].postMessage(false));
  });
}
