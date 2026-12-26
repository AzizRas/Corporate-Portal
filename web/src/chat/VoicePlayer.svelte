<script lang="ts">
  // Голосовое в пузыре: кнопка и волна. Играет общий плеер (voice.svelte.ts) — сверху чата появляется его полоса.
  import type { Snippet } from 'svelte';
  import { wt } from '../lib/w18n';
  import { vp, play, seek, cycleRate, type VoiceItem } from './voice.svelte';

  let { file, item, queue, children }: { file: { id: number; duration_ms?: number | null; waveform?: string | null }; item: VoiceItem; queue: () => VoiceItem[]; children?: Snippet } = $props();
  const BARS = 40;
  const active = $derived(vp.item?.id === file.id);
  const dur = $derived(active && vp.dur ? vp.dur : Math.max(0.1, (file.duration_ms ?? 0) / 1000 || 1));
  const pos = $derived(active ? vp.pos : 0);
  const bars = $derived.by(() => {
    const raw = (file.waveform ?? '').split(',').map(Number).filter((n) => Number.isFinite(n));
    if (!raw.length) return Array.from({ length: BARS }, (_, i) => 6 + ((i * 7) % 11));
    return Array.from({ length: BARS }, (_, i) => raw[Math.floor((i * raw.length) / BARS)] ?? 0);
  });
  const fmt = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
  function onWave(e: MouseEvent) {
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
    const f = (e.clientX - r.left) / r.width;
    if (!active) void play(item, queue()).then(() => seek(f)); else seek(f);
  }
</script>

<div class="vp">
  <button type="button" class="vp-btn" aria-label={active && vp.playing ? wt('ch_pause') : wt('ch_play')} onclick={() => play(item, queue())}>
    {#if active && vp.playing}<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="6" y="5" width="4" height="14" rx="1" /><rect x="14" y="5" width="4" height="14" rx="1" /></svg>
    {:else}<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 5.5v13a1 1 0 0 0 1.5.86l10.5-6.5a1 1 0 0 0 0-1.72L9.5 4.64A1 1 0 0 0 8 5.5z" /></svg>{/if}
  </button>
  <div class="vp-col">
    <button type="button" class="vp-wave" aria-label={wt('ch_seek')} onclick={onWave}>
      {#each bars as h, i}<i class:on={active && (i + 0.5) / BARS <= pos / dur} style:height="{Math.max(3, Math.min(31, h)) / 31 * 100}%"></i>{/each}
    </button>
    <div class="vp-meta">
      <span>{fmt(active && (vp.playing || pos > 0) ? pos : dur)}</span>
      {#if active}<button type="button" class="vp-rate" class:on={vp.rate !== 1} onclick={cycleRate} aria-label={wt('ch_speed')}>{vp.rate}x</button>{/if}
      {@render children?.()}
    </div>
  </div>
</div>

<style>
  .vp { display: flex; align-items: center; gap: 10px; min-width: 230px; max-width: 320px; padding: 2px 0; }
  .vp-btn { flex: none; width: 42px; height: 42px; border-radius: 50%; border: 0; background: var(--accent); color: var(--grad-ink); display: grid; place-items: center; cursor: pointer; }
  .vp-btn svg { width: 20px; height: 20px; fill: currentColor; }
  .vp-col { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 3px; }
  .vp-wave { display: flex; align-items: center; gap: 2px; height: 26px; padding: 0; border: 0; background: none; cursor: pointer; width: 100%; }
  .vp-wave i { flex: 1; min-width: 2px; border-radius: 2px; background: color-mix(in srgb, var(--accent) 35%, transparent); }
  .vp-wave i.on { background: var(--accent); }
  .vp-meta { display: flex; align-items: center; gap: 8px; font-size: 11.5px; color: var(--muted); min-height: 16px; }
  .vp-rate { border: 0; border-radius: 6px; padding: 0 5px; font: inherit; font-weight: 700; font-size: 11px; background: color-mix(in srgb, var(--text) 10%, transparent); color: inherit; cursor: pointer; }
  .vp-rate.on { background: var(--accent); color: var(--grad-ink); }
</style>
