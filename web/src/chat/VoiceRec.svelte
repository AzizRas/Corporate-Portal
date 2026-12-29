<script lang="ts">
  // Запись голосового, как в Telegram: держите микрофон и говорите — отпустили в поле — ушло, отпустили за его пределами — отмена,
  // довели до замка сверху — рука свободна. Короткое нажатие (и клавиатура) сразу включает запись «на замке».
  // Кнопка не пересоздаётся: иначе палец потерял бы её посреди записи. Полоса записи ложится поверх поля ввода (родитель — position: relative).
  import { onDestroy } from 'svelte';
  import { esc } from '../lib/esc';
  import { hush } from '../lib/sound';
  import { wt } from '../lib/w18n';
  import { startRecording, type Recording } from './recorder';
  import { toggle, vp } from './voice.svelte';

  type Result = NonNullable<Awaited<ReturnType<Recording['stop']>>>;
  let { active = $bindable(false), disabled = false, small = false, onsend, onerror }: {
    active?: boolean; disabled?: boolean; small?: boolean; onsend: (r: Result) => void; onerror: (text: string) => void;
  } = $props();

  const TAP = 350, LOCK_UP = 70;   // мс короткого нажатия; на сколько пикселей поднять до замка
  let rec: Recording | null = null, mode = $state<'off' | 'hold' | 'lock'>('off'), ms = $state(0), level = $state(0), out = $state(false), up = $state(0);
  let btn: HTMLButtonElement | undefined = $state(), timer: ReturnType<typeof setInterval> | undefined;
  let run = 0, pressed = 0, pid = -1, x0 = 0, y0 = 0, skipClick = false;
  const time = $derived(`${String(Math.floor(ms / 60000)).padStart(2, '0')}:${String(Math.floor(ms / 1000) % 60).padStart(2, '0')},${Math.floor(ms / 100) % 10}`);

  function reset() {
    run++; clearInterval(timer);
    const r = rec; rec = null; mode = 'off'; active = false; ms = level = up = 0; out = false; pid = -1;
    return r;
  }
  export function cancel() { reset()?.cancel(); }
  $effect(() => { hush.on = active; });   // сигнал уведомления не должен попасть в запись
  onDestroy(() => { hush.on = false; run++; clearInterval(timer); rec?.cancel(); });

  async function start(m: 'hold' | 'lock') {
    const my = ++run;
    mode = m; active = true; ms = level = up = 0; out = false;
    let r: Recording;
    try { r = await startRecording(); }
    catch { if (my === run) { reset(); onerror(wt('ch_mic_denied')); } return; }
    if (my !== run) { r.cancel(); return; }   // отменили, пока браузер включал микрофон
    rec = r;
    if (vp.playing) toggle();   // своя музыка не должна попасть в запись
    timer = setInterval(() => { ms = r.elapsed(); level = r.level(); }, 100);
  }
  async function send() {
    const r = reset(), res = await r?.stop();
    if (res) onsend(res);
  }

  function down(e: PointerEvent) {
    if (e.button !== 0 || disabled) return;
    skipClick = mode === 'off';
    if (mode !== 'off') return;
    pid = e.pointerId; pressed = performance.now(); x0 = e.clientX; y0 = e.clientY;
    btn?.setPointerCapture(e.pointerId);   // отпустить могут и за краем окна
    void start('hold');
  }
  const inField = (e: PointerEvent) => {
    const f = btn?.parentElement?.getBoundingClientRect();
    return !!f && e.clientX > f.left - 16 && e.clientX < f.right + 24 && e.clientY > f.top - 14 && e.clientY < f.bottom + 24;
  };
  function move(e: PointerEvent) {
    if (mode !== 'hold' || e.pointerId !== pid) return;
    const near = Math.abs(e.clientX - x0) < 44;
    up = near ? Math.max(0, Math.min(1, (y0 - e.clientY) / LOCK_UP)) : 0;
    out = !inField(e) && !near;
    if (up === 1) { mode = 'lock'; up = 0; out = false; navigator.vibrate?.(15); }
  }
  function release(e: PointerEvent) {
    if (mode !== 'hold' || e.pointerId !== pid) return;
    // короткое нажатие, либо микрофон ещё не включился (браузер спрашивал разрешение) — продолжаем без удержания
    if (e.type === 'pointercancel' || performance.now() - pressed < TAP || !rec) { mode = 'lock'; up = 0; out = false; return; }
    if (inField(e)) void send(); else cancel();
  }
  function click(e: MouseEvent) {
    if (e.detail && skipClick) { skipClick = false; return; }   // щелчок того же нажатия, которым запись началась
    if (mode === 'lock') void send(); else if (mode === 'off' && !disabled) void start('lock');
  }
</script>

{#if mode !== 'off'}
  <div class="vr" class:small use:esc={cancel}>
    <span class="vr-dot"></span><span class="vr-time" role="timer">{time}</span>
    {#if mode === 'hold'}<span class="vr-hint" class:out>{wt(out ? 'ch_rec_out' : 'ch_rec_hold')}</span>
    {:else}<button type="button" class="vr-cancel" onclick={cancel}>{wt('ch_cancel_rec')}</button>{/if}
  </div>
  {#if mode === 'hold'}<span class="vr-lock" class:small style:--up={up} aria-hidden="true"><svg viewBox="0 0 24 24"><rect x="5" y="11" width="14" height="9" rx="2" /><path d={up > 0.6 ? 'M8 11V8a4 4 0 0 1 8 0v3' : 'M8 11V6a4 4 0 0 1 7.5-2'} /></svg><svg viewBox="0 0 24 24"><path d="M6 15l6-6 6 6" /></svg></span>{/if}
{/if}
<button bind:this={btn} type="button" class="vr-mic" class:small class:on={mode !== 'off'} class:out style:--lv={Math.min(1, level * 6)} {disabled}
  title={mode === 'off' ? wt('ch_rec_tip') : undefined} aria-label={mode === 'lock' ? wt('ch_send') : wt('ch_voice')}
  onmousedown={(e) => e.preventDefault()} onpointerdown={down} onpointermove={move} onpointerup={release} onpointercancel={release} onclick={click} oncontextmenu={(e) => e.preventDefault()}>
  {#if mode === 'lock'}<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 19V5M6 11l6-6 6 6" /></svg>
  {:else}<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="9" y="3" width="6" height="11" rx="3" /><path d="M5 11a7 7 0 0 0 14 0M12 18v3" /></svg>{/if}
</button>

<style>
  /* с запасом сверху и снизу: под полосой осталось поле ввода с рамкой фокуса */
  .vr { position: absolute; inset: -5px 0; z-index: 7; display: flex; align-items: center; gap: 12px; padding: 0 62px 0 10px; background: var(--card); }
  .vr-dot { flex: none; width: 11px; height: 11px; border-radius: 50%; background: #e5353b; animation: vr-blink 1s ease-in-out infinite; }
  @keyframes vr-blink { 50% { opacity: .1; } }
  .vr-time { flex: none; min-width: 66px; font-size: 15px; font-variant-numeric: tabular-nums; }
  .vr-hint { flex: 1; min-width: 0; text-align: center; color: var(--muted); font-size: 14px; line-height: 1.2; }
  .vr-hint.out { color: var(--bad); }
  .vr-cancel { margin: 0 auto; padding: 8px 18px; border: 0; border-radius: 10px; background: none; color: var(--accent-ink, var(--accent)); font: inherit; font-size: 15px; font-weight: 600; cursor: pointer; }
  .vr-cancel:hover { background: var(--card-2); }
  .vr-mic { position: relative; flex: none; width: 44px; height: 44px; padding: 0; border: 0; border-radius: 50%; background: var(--grad, var(--accent)); color: var(--grad-ink); display: grid; place-items: center; cursor: pointer; touch-action: none; user-select: none; -webkit-user-select: none; -webkit-touch-callout: none; }
  .vr-mic:disabled { opacity: .5; cursor: default; }
  .vr-mic.small:not(.on) { width: 42px; height: 42px; background: none; color: var(--muted); }
  .vr-mic.small:not(.on):hover { color: var(--accent); }
  .vr-mic.on { z-index: 9; scale: 1.12; box-shadow: 0 0 0 calc(3px + var(--lv) * 12px) color-mix(in srgb, var(--accent) 28%, transparent); transition: box-shadow .1s, scale .15s; }
  .vr-mic.on.out { background: var(--bad); color: #fff; box-shadow: none; }
  svg { width: 22px; height: 22px; stroke: currentColor; fill: none; stroke-width: 2; stroke-linecap: round; stroke-linejoin: round; pointer-events: none; }
  /* замок над кнопкой: поднимается вместе с пальцем */
  .vr-lock { position: absolute; right: 4px; bottom: calc(100% + 16px); z-index: 8; display: flex; flex-direction: column; align-items: center; gap: 4px; padding: 10px 7px; border-radius: 18px; background: var(--card); border: 1px solid var(--border); color: var(--muted); box-shadow: 0 6px 20px rgba(0,0,0,.3); translate: 0 calc(var(--up) * -10px); pointer-events: none; }
  .vr-lock.small { right: 13px; }
  @media (max-width: 600px) { .vr { gap: 8px; } .vr-time { min-width: 60px; } .vr-hint { font-size: 12.5px; } }
</style>
