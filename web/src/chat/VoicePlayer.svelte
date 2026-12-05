<script lang="ts">
  // Голосовое сообщение как в Telegram: кнопка, волна (прослушанная часть закрашена, по ней можно перематывать),
  // время и скорость 1x / 1.5x / 2x. Длительность берём из сообщения — у записей браузера её часто нет в самом файле.
  import { onDestroy } from 'svelte';
  import { wt } from '../lib/w18n';

  let { file }: { file: { id: number; duration_ms?: number | null; waveform?: string | null } } = $props();
  let audio: HTMLAudioElement | undefined = $state();
  let playing = $state(false), pos = $state(0), rate = $state(1);
  const BARS = 40;
  const dur = $derived(Math.max(0.1, (file.duration_ms ?? 0) / 1000 || (audio && Number.isFinite(audio.duration) ? audio.duration : 0) || 1));
  const bars = $derived.by(() => {
    const raw = (file.waveform ?? '').split(',').map(Number).filter((n) => Number.isFinite(n));
    if (!raw.length) return Array.from({ length: BARS }, (_, i) => 6 + ((i * 7) % 11));
    return Array.from({ length: BARS }, (_, i) => raw[Math.floor((i * raw.length) / BARS)] ?? 0);
  });
  const fmt = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;

  // в чате одновременно звучит одно голосовое
  const stopOthers = () => document.dispatchEvent(new CustomEvent('ch-voice-play', { detail: file.id }));
  const onOther = (e: Event) => { if ((e as CustomEvent).detail !== file.id && playing) audio?.pause(); };
  document.addEventListener('ch-voice-play', onOther);
  onDestroy(() => { document.removeEventListener('ch-voice-play', onOther); audio?.pause(); });

  async function toggle() {
    if (!audio) return;
    if (playing) { audio.pause(); return; }
    stopOthers(); audio.playbackRate = rate;
    try { await audio.play(); } catch { playing = false; }
  }
  function seek(e: MouseEvent) {
    if (!audio) return;
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
    const t = Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)) * dur;
    try { audio.currentTime = t; pos = t; } catch { /* файл без индекса — перемотка недоступна */ }
  }
  function cycleRate() { rate = rate === 1 ? 1.5 : rate === 1.5 ? 2 : 1; if (audio) audio.playbackRate = rate; }
</script>

<div class="vp">
  <audio bind:this={audio} src="/api/chat/file/{file.id}" preload="none"
    onplay={() => (playing = true)} onpause={() => (playing = false)} onended={() => { playing = false; pos = 0; }}
    ontimeupdate={() => (pos = audio?.currentTime ?? 0)}></audio>
  <button type="button" class="vp-btn" aria-label={playing ? wt('ch_pause') : wt('ch_play')} onclick={toggle}>
    {#if playing}<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="6" y="5" width="4" height="14" rx="1" /><rect x="14" y="5" width="4" height="14" rx="1" /></svg>
    {:else}<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 5.5v13a1 1 0 0 0 1.5.86l10.5-6.5a1 1 0 0 0 0-1.72L9.5 4.64A1 1 0 0 0 8 5.5z" /></svg>{/if}
  </button>
  <div class="vp-col">
    <button type="button" class="vp-wave" aria-label={wt('ch_seek')} onclick={seek}>
      {#each bars as h, i}<i class:on={(i + 0.5) / BARS <= pos / dur} style:height="{Math.max(3, Math.min(31, h)) / 31 * 100}%"></i>{/each}
    </button>
    <div class="vp-meta">
      <span>{fmt(playing || pos > 0 ? pos : dur)}</span>
      <button type="button" class="vp-rate" class:on={rate !== 1} onclick={cycleRate} aria-label={wt('ch_speed')}>{rate}x</button>
    </div>
  </div>
</div>

<style>
  .vp { display: flex; align-items: center; gap: 10px; min-width: 230px; max-width: 320px; padding: 2px 0; }
  .vp-btn { flex: none; width: 42px; height: 42px; border-radius: 50%; border: 0; background: var(--accent); color: #fff; display: grid; place-items: center; cursor: pointer; }
  .vp-btn svg { width: 20px; height: 20px; fill: currentColor; }
  .vp-col { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 3px; }
  .vp-wave { display: flex; align-items: center; gap: 2px; height: 26px; padding: 0; border: 0; background: none; cursor: pointer; width: 100%; }
  .vp-wave i { flex: 1; min-width: 2px; border-radius: 2px; background: color-mix(in srgb, var(--accent) 35%, transparent); }
  .vp-wave i.on { background: var(--accent); }
  .vp-meta { display: flex; align-items: center; gap: 8px; font-size: 11.5px; color: var(--muted); }
  .vp-rate { border: 0; border-radius: 6px; padding: 0 5px; font: inherit; font-weight: 700; font-size: 11px; background: color-mix(in srgb, var(--text) 10%, transparent); color: inherit; cursor: pointer; }
  .vp-rate.on { background: var(--accent); color: #fff; }
</style>
