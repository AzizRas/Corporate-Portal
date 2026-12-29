<script lang="ts">
  // Полоса сверху чата, пока играет голосовое или музыка (как в Telegram Desktop): назад, пауза, вперёд, что играет, время, громкость,
  // у музыки — порядок и повтор, скорость, закрыть. Мышью меню открываются наведением, пальцем — нажатием.
  import { dtf } from '../lib/dtf';
  import { app } from '../lib/state.svelte';
  import { wt } from '../lib/w18n';
  import { fmtDay } from '../lib/format';
  import { esc } from '../lib/esc';
  import { fitMenu } from '../lib/fit';
  import { vp, toggle, next, prev, toggleRate, setRate, setVolume, setOrder, cycleRepeat, toggleMute, close, seek, beside } from './voice.svelte';
  let { onopen }: { onopen: (msgId: number, channel: string) => void } = $props();
  const fmt = (s: number) => `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
  function when(iso: string) {
    const d = new Date(iso), loc = app.lang === 'uz' ? 'uz' : 'ru';
    const key = (x: Date) => dtf('en-CA', { timeZone: 'Asia/Tashkent' }).format(x);
    const t = dtf(loc, { timeZone: 'Asia/Tashkent', hour: '2-digit', minute: '2-digit' }).format(d);
    if (key(d) === key(new Date())) return wt('ch_today_at', { t });
    return `${fmtDay(iso)}, ${t}`;
  }
  const pct = $derived(vp.item && vp.dur ? Math.min(100, (vp.pos / vp.dur) * 100) : 0);
  const SPEEDS: [number, string][] = [[0.5, 'ch_sp_05'], [1, 'ch_sp_10'], [1.2, 'ch_sp_12'], [1.5, 'ch_sp_15'], [1.7, 'ch_sp_17'], [2, 'ch_sp_20']];
  const silent = $derived(vp.muted || !vp.volume);
  /* меню под кнопками; menuLock здесь нельзя: он погасил бы щелчок по самой кнопке, над которой меню открылось */
  type Pop = 'vol' | 'order' | 'rate';
  let pop: Pop | null = $state(null), popT: ReturnType<typeof setTimeout> | undefined, byTouch = false;
  const hover = (e: PointerEvent, p: Pop | null) => { if (e.pointerType !== 'mouse') return; clearTimeout(popT); popT = setTimeout(() => (pop = p), p ? 120 : 300); };
  const shut = () => { clearTimeout(popT); pop = null; };
  const tap = (p: Pop) => { clearTimeout(popT); pop = byTouch && pop === p ? null : p; };
  const onKey = (p: Pop) => (e: KeyboardEvent) => { if (e.key === 'ArrowDown') { e.preventDefault(); clearTimeout(popT); pop = p; } };
  // колесо над кнопкой или ползунком: щелчок колеса — 5 %, тачпад — плавно; страница при этом не прокручивается
  function wheel(e: WheelEvent) {
    if (e.ctrlKey || !e.deltaY) return;
    e.preventDefault();
    const by = -Math.max(-1, Math.min(1, e.deltaY / (e.deltaMode ? 3 : 100))) * 0.05;
    if (silent && by < 0) return;
    setVolume(Math.round(((silent ? 0 : vp.volume) + by) * 1000) / 1000);
    clearTimeout(popT); pop = 'vol';
  }
  $effect(() => () => clearTimeout(popT));
  $effect(() => { if (!vp.item) shut(); });
</script>

<svelte:window onpointerdown={(e) => { byTouch = e.pointerType !== 'mouse'; if (pop && !(e.target as Element | null)?.closest?.('.vb-pop')) shut(); }} />

{#if vp.item}
  {@const it = vp.item}
  <div class="vb">
    <button type="button" class="vb-ib" aria-label={wt('ch_prev')} title={wt('ch_prev')} disabled={!beside(-1) && vp.pos < 2} onclick={prev}><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M11 6v12L3 12zM21 6v12l-8-6z" /></svg></button>
    <button type="button" class="vb-ib vb-play" aria-label={vp.playing ? wt('ch_pause') : wt('ch_play')} onclick={toggle}>
      {#if vp.playing}<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="6" y="5" width="4" height="14" rx="1" /><rect x="14" y="5" width="4" height="14" rx="1" /></svg>
      {:else}<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 5.5v13a1 1 0 0 0 1.5.86l10.5-6.5a1 1 0 0 0 0-1.72L9.5 4.64A1 1 0 0 0 8 5.5z" /></svg>{/if}
    </button>
    <button type="button" class="vb-ib" aria-label={wt('ch_next')} title={wt('ch_next')} disabled={!beside(1)} onclick={next}><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M13 6v12l8-6zM3 6v12l8-6z" /></svg></button>
    <button type="button" class="vb-who" onclick={() => onopen(it.msgId, it.channel)}>{#if it.music}{#if it.music.performer}<b>{it.music.performer}</b> – {it.music.title}{:else}<b>{it.music.title}</b>{/if}{:else}<b>{it.author}</b> <span>{when(it.at)}</span>{/if}</button>
    <span class="vb-time">{fmt(vp.pos)}</span>

    <span class="vb-pop vb-vol" role="presentation" onpointerenter={(e) => hover(e, 'vol')} onpointerleave={(e) => hover(e, null)} onwheel={wheel}>
      <button type="button" class="vb-ib" class:on={!silent} aria-label={silent ? wt('ch_sound_on') : wt('ch_sound_off')} onclick={toggleMute} onkeydown={onKey('vol')}>
        <svg viewBox="0 0 24 24" aria-hidden="true" class="stroke"><path d="M4 9v6h4l5 4V5L8 9z" />{#if silent}<path d="M17 9l5 6M22 9l-5 6" />{:else}<path d="M16.5 8.5a5 5 0 0 1 0 7" />{#if vp.volume > 0.5}<path d="M19 6a8.5 8.5 0 0 1 0 12" />{/if}{/if}</svg>
      </button>
      {#if pop === 'vol'}<div class="vb-card vb-volcard" use:esc={shut}>
        <input type="range" class="v" min="0" max="100" value={silent ? 0 : vp.volume * 100} style:--p="{silent ? 0 : vp.volume * 100}%" aria-label={wt('ch_vol')} aria-orientation="vertical" oninput={(e) => setVolume(Number(e.currentTarget.value) / 100)} onpointerup={(e) => e.currentTarget.blur()} />
      </div>{/if}
    </span>

    {#if it.music}
      <span class="vb-pop" role="presentation" onpointerenter={(e) => hover(e, 'order')} onpointerleave={(e) => hover(e, null)}>
        <button type="button" class="vb-ib" class:on={vp.order !== 'normal'} aria-label={wt('ch_order')} aria-haspopup="menu" aria-expanded={pop === 'order'} onclick={() => tap('order')} onkeydown={onKey('order')}>{@render orderIc(vp.order === 'shuffle')}</button>
        {#if pop === 'order'}<div class="vb-card" role="menu" use:fitMenu use:esc={shut}>
          <button type="button" role="menuitemcheckbox" aria-checked={vp.order === 'reverse'} class:on={vp.order === 'reverse'} onclick={() => { setOrder('reverse'); shut(); }}>{@render orderIc(false)}{wt('ch_order_rev')}</button>
          <button type="button" role="menuitemcheckbox" aria-checked={vp.order === 'shuffle'} class:on={vp.order === 'shuffle'} onclick={() => { setOrder('shuffle'); shut(); }}>{@render orderIc(true)}{wt('ch_shuffle')}</button>
        </div>{/if}
      </span>
      <button type="button" class="vb-ib" class:on={vp.repeat !== 'off'} aria-label={wt(`ch_rep_${vp.repeat}`)} title={wt(`ch_rep_${vp.repeat}`)} onclick={cycleRepeat}>
        <svg viewBox="0 0 24 24" aria-hidden="true" class="stroke"><path d="M17 3l3 3-3 3M4 11V9a3 3 0 0 1 3-3h13M7 21l-3-3 3-3M20 13v2a3 3 0 0 1-3 3H4" />{#if vp.repeat === 'one'}<path d="M11 10.5l1.5-1v5.5" />{/if}</svg>
      </button>
    {/if}

    <span class="vb-pop" role="presentation" onpointerenter={(e) => hover(e, 'rate')} onpointerleave={(e) => hover(e, null)}>
      <button type="button" class="vb-rate" class:on={vp.rate !== 1} aria-label={`${wt('ch_speed')}: ${vp.rate}`} aria-haspopup="menu" aria-expanded={pop === 'rate'} onclick={() => { if (byTouch) tap('rate'); else toggleRate(); }} onkeydown={onKey('rate')}>{vp.rate}X</button>
      {#if pop === 'rate'}<div class="vb-card vb-ratecard" role="menu" use:fitMenu use:esc={shut}>
        <div class="vb-slide"><b>{vp.rate.toFixed(1)}x</b><input type="range" min="0.5" max="2.5" step="0.1" value={vp.rate} style:--p="{((vp.rate - 0.5) / 2) * 100}%" aria-label={wt('ch_speed')} oninput={(e) => setRate(Number(e.currentTarget.value))} onpointerup={(e) => e.currentTarget.blur()} /></div>
        {#each SPEEDS as [r, k] (r)}<button type="button" role="menuitemradio" aria-checked={vp.rate === r} class:on={vp.rate === r} onclick={() => { setRate(r); shut(); }}><i>{r === 2 ? '2' : r.toFixed(1)}x</i>{wt(k)}{#if vp.rate === r}<svg viewBox="0 0 24 24" aria-hidden="true" class="stroke ok"><path d="M5 12.5l4.5 4.5L19 7.5" /></svg>{/if}</button>{/each}
      </div>{/if}
    </span>
    <button type="button" class="vb-ib" aria-label={wt('ch_close')} title={wt('ch_close')} onclick={close}><svg viewBox="0 0 24 24" aria-hidden="true" class="stroke"><path d="M6 6l12 12M18 6L6 18" /></svg></button>
    <button type="button" class="vb-progress" aria-label={wt('ch_seek')} onclick={(e) => { const r = e.currentTarget.getBoundingClientRect(); seek((e.clientX - r.left) / r.width); }}><i style:width="{pct}%"></i></button>
  </div>
{/if}

{#snippet orderIc(mix: boolean)}<svg viewBox="0 0 24 24" aria-hidden="true" class="stroke">{#if mix}<path d="M4 6l16 13M20 14v5h-5M4 18l6-5M14 9.5L20 5M15 5h5v5" />{:else}<path d="M8 20V4M4.5 7.5L8 4l3.5 3.5M16 4v16M12.5 16.5L16 20l3.5-3.5" />{/if}</svg>{/snippet}

<style>
  .vb { flex: none; position: relative; z-index: 6; display: flex; align-items: center; gap: 4px; padding: 6px 12px 8px; border-bottom: 1px solid var(--border); background: var(--card); }
  .vb-ib { flex: none; width: 30px; height: 30px; padding: 0; border: 0; border-radius: 50%; background: none; color: var(--accent-ink, var(--accent)); display: grid; place-items: center; cursor: pointer; }
  .vb-ib:disabled { opacity: .35; cursor: default; }
  .vb-ib:hover:not(:disabled) { background: var(--card-2); }
  svg { width: 18px; height: 18px; fill: currentColor; }
  svg.stroke { fill: none; stroke: currentColor; stroke-width: 2; stroke-linecap: round; stroke-linejoin: round; }
  .vb-ib:has(> svg.stroke) { color: var(--muted); }
  .vb-ib.on:has(> svg.stroke) { color: var(--accent-ink, var(--accent)); }
  .vb-play svg { width: 20px; height: 20px; }
  .vb-who { flex: 1; min-width: 0; text-align: left; border: 0; background: none; color: var(--text); font: inherit; font-size: 14px; cursor: pointer; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; margin-left: 6px; }
  .vb-who span { color: var(--muted); }
  .vb-time { flex: none; font-size: 13px; color: var(--muted); font-variant-numeric: tabular-nums; margin-right: 4px; }
  .vb-pop { position: relative; flex: none; display: inline-flex; }
  .vb-rate { min-width: 34px; border: 0; background: none; color: var(--muted); font: inherit; font-size: 12px; font-weight: 700; padding: 3px 4px; cursor: pointer; border-block: 1.5px dashed currentColor; }
  .vb-rate.on, .vb-rate:hover { color: var(--accent-ink, var(--accent)); }
  /* прозрачная кромка сверху — мостик, чтобы меню не закрывалось по дороге от кнопки */
  .vb-card { position: absolute; top: calc(100% + 8px); right: 0; z-index: 40; min-width: 210px; padding: 6px 0; border-radius: 12px; background: var(--card); border: 1px solid var(--border); box-shadow: 0 10px 30px rgba(0,0,0,.35); }
  .vb-card::before { content: ''; position: absolute; left: 0; right: 0; top: -12px; height: 12px; }
  .vb-card button { display: flex; align-items: center; gap: 14px; width: 100%; padding: 9px 16px; border: 0; background: none; color: var(--text); font: inherit; font-size: 14px; text-align: left; white-space: nowrap; cursor: pointer; }
  .vb-card button:hover { background: var(--card-2); }
  .vb-card button.on { color: var(--accent-ink, var(--accent)); }
  .vb-card button i { width: 30px; font-style: normal; font-size: 12px; font-weight: 700; }
  .vb-card .ok { margin-left: auto; }
  .vb-slide { display: flex; align-items: center; gap: 12px; padding: 6px 16px 10px; margin-bottom: 6px; border-bottom: 1px solid var(--border); }
  .vb-slide b { width: 34px; font-size: 13.5px; }
  .vb-volcard { min-width: 0; right: 50%; translate: 50% 0; padding: 10px 6px; }
  input { appearance: none; flex: 1; min-width: 0; height: 18px; margin: 0; padding: 0; border: 0; background: none; cursor: pointer; --to: to right; }
  input.v { display: block; writing-mode: vertical-lr; direction: rtl; width: 18px; height: 110px; --to: to top; }
  input::-webkit-slider-runnable-track { height: 4px; border-radius: 2px; background: linear-gradient(var(--to), var(--accent) var(--p), color-mix(in srgb, var(--text) 22%, transparent) var(--p)); }
  input::-webkit-slider-thumb { appearance: none; width: 12px; height: 12px; margin-top: -4px; border-radius: 50%; background: var(--accent); }
  input.v::-webkit-slider-runnable-track { width: 4px; height: auto; }
  input.v::-webkit-slider-thumb { margin-top: 0; margin-left: -4px; }
  input::-moz-range-track { height: 4px; border-radius: 2px; background: color-mix(in srgb, var(--text) 22%, transparent); }
  input::-moz-range-progress { height: 4px; border-radius: 2px; background: var(--accent); }
  input.v::-moz-range-track, input.v::-moz-range-progress { width: 4px; height: auto; }
  input::-moz-range-thumb { width: 12px; height: 12px; border: 0; border-radius: 50%; background: var(--accent); }
  .vb-progress { position: absolute; left: 0; right: 0; bottom: 0; height: 3px; padding: 0; border: 0; background: color-mix(in srgb, var(--accent) 15%, transparent); cursor: pointer; }
  .vb-progress i { display: block; height: 100%; background: var(--accent); }
  /* на телефоне громкость — кнопками телефона */
  @media (max-width: 600px) { .vb { gap: 2px; padding-inline: 6px; } .vb-time, .vb-vol { display: none; } }
</style>
