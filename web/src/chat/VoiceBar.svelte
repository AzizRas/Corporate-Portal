<script lang="ts">
  // Полоса сверху чата, пока играет голосовое или музыка (как в Telegram Desktop): назад, пауза, вперёд, автор и когда, время, звук, скорость, закрыть.
  import { dtf } from '../lib/dtf';
  import { app } from '../lib/state.svelte';
  import { wt } from '../lib/w18n';
  import { fmtDay } from '../lib/format';
  import { vp, toggle, next, prev, cycleRate, toggleMute, close, seek } from './voice.svelte';
  let { onopen }: { onopen: (msgId: number, channel: string) => void } = $props();
  const fmt = (s: number) => `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
  const idx = $derived(vp.item ? vp.queue.findIndex((x) => x.id === vp.item!.id) : -1);
  function when(iso: string) {
    const d = new Date(iso), loc = app.lang === 'uz' ? 'uz' : 'ru';
    const key = (x: Date) => dtf('en-CA', { timeZone: 'Asia/Tashkent' }).format(x);
    const t = dtf(loc, { timeZone: 'Asia/Tashkent', hour: '2-digit', minute: '2-digit' }).format(d);
    if (key(d) === key(new Date())) return wt('ch_today_at', { t });
    return `${fmtDay(iso)}, ${t}`;
  }
  const pct = $derived(vp.item && vp.dur ? Math.min(100, (vp.pos / vp.dur) * 100) : 0);
</script>

{#if vp.item}
  <div class="vb">
    <button type="button" class="vb-ib" aria-label={wt('ch_prev')} disabled={idx <= 0 && vp.pos < 2} onclick={prev}><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M11 6v12L3 12zM21 6v12l-8-6z" /></svg></button>
    <button type="button" class="vb-ib vb-play" aria-label={vp.playing ? wt('ch_pause') : wt('ch_play')} onclick={toggle}>
      {#if vp.playing}<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="6" y="5" width="4" height="14" rx="1" /><rect x="14" y="5" width="4" height="14" rx="1" /></svg>
      {:else}<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 5.5v13a1 1 0 0 0 1.5.86l10.5-6.5a1 1 0 0 0 0-1.72L9.5 4.64A1 1 0 0 0 8 5.5z" /></svg>{/if}
    </button>
    <button type="button" class="vb-ib" aria-label={wt('ch_next')} disabled={idx < 0 || idx >= vp.queue.length - 1} onclick={next}><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M13 6v12l8-6zM3 6v12l8-6z" /></svg></button>
    <button type="button" class="vb-who" onclick={() => vp.item && onopen(vp.item.msgId, vp.item.channel)}>{#if vp.item.music}<b>{vp.item.music.title}</b> <span>{vp.item.music.performer}</span>{:else}<b>{vp.item.author}</b> <span>{when(vp.item.at)}</span>{/if}</button>
    <span class="vb-time">{fmt(vp.pos)} / {fmt(vp.dur)}</span>
    <button type="button" class="vb-ib" aria-label={vp.muted ? wt('ch_sound_on') : wt('ch_sound_off')} onclick={toggleMute}>
      <svg viewBox="0 0 24 24" aria-hidden="true" class="stroke"><path d="M4 9v6h4l5 4V5L8 9z" />{#if vp.muted}<path d="M17 9l5 6M22 9l-5 6" />{:else}<path d="M16.5 8.5a5 5 0 0 1 0 7M19 6a8.5 8.5 0 0 1 0 12" />{/if}</svg>
    </button>
    <button type="button" class="vb-rate" class:on={vp.rate !== 1} aria-label={wt('ch_speed')} onclick={cycleRate}>{vp.rate}X</button>
    <button type="button" class="vb-ib" aria-label={wt('ch_close')} onclick={close}><svg viewBox="0 0 24 24" aria-hidden="true" class="stroke"><path d="M6 6l12 12M18 6L6 18" /></svg></button>
    <button type="button" class="vb-progress" aria-label={wt('ch_seek')} onclick={(e) => { const r = e.currentTarget.getBoundingClientRect(); seek((e.clientX - r.left) / r.width); }}><i style:width="{pct}%"></i></button>
  </div>
{/if}

<style>
  .vb { flex: none; position: relative; display: flex; align-items: center; gap: 4px; padding: 6px 12px 8px; border-bottom: 1px solid var(--border); background: var(--card); }
  .vb-ib { flex: none; width: 30px; height: 30px; border: 0; border-radius: 50%; background: none; color: var(--accent-ink, var(--accent)); display: grid; place-items: center; cursor: pointer; }
  .vb-ib:disabled { opacity: .35; cursor: default; }
  .vb-ib:hover:not(:disabled) { background: var(--card-2); }
  .vb-ib svg { width: 18px; height: 18px; fill: currentColor; }
  .vb-ib svg.stroke { fill: none; stroke: currentColor; stroke-width: 2; stroke-linecap: round; stroke-linejoin: round; color: var(--muted); }
  .vb-play svg { width: 20px; height: 20px; }
  .vb-who { flex: 1; min-width: 0; text-align: left; border: 0; background: none; color: var(--text); font: inherit; font-size: 13.5px; cursor: pointer; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; margin-left: 6px; }
  .vb-who span { color: var(--muted); }
  .vb-time { flex: none; font-size: 12.5px; color: var(--muted); font-variant-numeric: tabular-nums; margin-right: 4px; }
  .vb-rate { flex: none; border: 0; border-radius: 6px; background: none; color: var(--muted); font: inherit; font-size: 11.5px; font-weight: 700; padding: 3px 6px; cursor: pointer; border-bottom: 1.5px dashed currentColor; }
  .vb-rate.on { color: var(--accent-ink, var(--accent)); }
  .vb-progress { position: absolute; left: 0; right: 0; bottom: 0; height: 3px; padding: 0; border: 0; background: color-mix(in srgb, var(--accent) 15%, transparent); cursor: pointer; }
  .vb-progress i { display: block; height: 100%; background: var(--accent); }
  @media (max-width: 600px) { .vb-time { display: none; } }
</style>
