<script lang="ts">
  // Запись звонка: дорожка с отметками ошибок, перемотка, скорость. Файл загружается целиком (он маленький), поэтому перемотка мгновенная.
  import { onDestroy } from 'svelte';
  import { mmss, type Fault } from './core';
  import { flt, t, tx } from './state.svelte';
  let { url, talk, faults = [], start = null, pos = $bindable(0), playing = $bindable(false) }: { url: string; talk: number; faults?: Fault[]; start?: number | null; pos?: number; playing?: boolean } = $props();
  let el: HTMLAudioElement | undefined = $state(), src = $state(''), err = $state(''), dur = $state(0), bars: number[] = $state([]), raf = 0;
  const len = $derived(dur || talk || 1), N = 120;

  async function load() {
    err = '';
    try {
      const r = await fetch(url);
      if (!r.ok) { const e = (await r.json().catch(() => ({}))).error; err = e === 'no_recording' ? t('В АТС нет записи этого звонка.', 'ATSda bu qo‘ng‘iroqning yozuvi yo‘q.') : t('АТС не отдала запись. Попробуйте ещё раз.', 'ATS yozuvni bermadi. Qayta urinib ko‘ring.'); return; }
      const blob = await r.blob();
      src = URL.createObjectURL(blob);
      // громкость по времени: видно паузы и ожидание; не получилось — дорожка останется ровной
      const pcm = (await new OfflineAudioContext(1, 1, 8000).decodeAudioData(await blob.arrayBuffer())).getChannelData(0), step = Math.max(1, Math.floor(pcm.length / N));
      const rms = Array.from({ length: N }, (_, i) => { let s = 0; for (let j = i * step; j < Math.min(pcm.length, (i + 1) * step); j += 4) s += pcm[j] ** 2; return Math.sqrt(s / (step / 4)); }), top = Math.max(...rms, 1e-6);
      bars = rms.map((x) => Math.round(8 + (x / top) * 92));
    } catch { if (!src) err = t('Нет связи с порталом.', 'Portal bilan aloqa yo‘q.'); }
  }
  load();
  onDestroy(() => { cancelAnimationFrame(raf); if (src) URL.revokeObjectURL(src); });
  $effect(() => { if (el) el.playbackRate = flt.rate; });
  const tick = () => { if (el) pos = el.currentTime; if (playing) raf = requestAnimationFrame(tick); };
  const ready = () => { if (!el) return; dur = Number.isFinite(el.duration) ? el.duration : talk; el.playbackRate = flt.rate; if (start !== null) { seek(start); start = null; } };

  export function toggle() { if (!el || !src) return; if (playing) el.pause(); else { if (el.ended) el.currentTime = 0; void el.play().catch(() => {}); } }
  export function seek(at: number, play = false) { pos = Math.min(len, Math.max(0, at)); if (el && src) { el.currentTime = pos; if (play) void el.play().catch(() => {}); } }
  export const by = (d: number) => seek(pos + d);
  export function pause() { el?.pause(); }
</script>

{#if src}<!-- svelte-ignore a11y_media_has_caption --><audio bind:this={el} {src} preload="auto" onloadedmetadata={ready} onplay={() => { playing = true; raf = requestAnimationFrame(tick); }} onpause={() => { playing = false; tick(); }} onseeked={tick}></audio>{/if}
{#if err}<p class="alert" role="alert">{err} <button class="btn sm" onclick={load}>{t('Повторить', 'Qaytarish')}</button></p>{/if}
<div class="wave">
  <button class="track" tabindex="-1" aria-label={t('Перемотать запись', 'Yozuvni surish')} onclick={(e) => { const r = e.currentTarget.getBoundingClientRect(); seek(((e.clientX - r.left) / r.width) * len); }}>
    {#each { length: N } as _, i}<i class:on={i / N < pos / len} style:height="{bars[i] ?? 24}%"></i>{/each}
  </button>
  {#each faults as f (f.k)}<button class="mark" style:left="{Math.min(100, (f.t / len) * 100)}%" title="{mmss(f.t)} {tx(f.name)}" aria-label="{mmss(f.t)} {tx(f.name)}" onclick={() => seek(f.t, true)}></button>{/each}
</div>
<div class="ctl">
  <button class="btn grad" disabled={!src} onclick={toggle}>{playing ? t('Пауза', 'Pauza') : t('Слушать', 'Eshitish')}</button>
  <button class="btn" disabled={!src} onclick={() => by(-5)}>−5 {t('с', 's')}</button><button class="btn" disabled={!src} onclick={() => by(5)}>+5 {t('с', 's')}</button>
  <b class="time">{mmss(pos)} / {mmss(len)}</b>{#if !src && !err}<span class="muted small">{t('Загружаем запись…', 'Yozuv yuklanmoqda…')}</span>{/if}
  <div class="seg" role="group" aria-label={t('Скорость', 'Tezlik')}>{#each [1, 1.5, 2] as r}<button class:on={flt.rate === r} aria-pressed={flt.rate === r} onclick={() => (flt.rate = r)}>{r}x</button>{/each}</div>
</div>

<style>
  .wave { position: relative; margin: 14px 0 12px; }
  .track { display: flex; align-items: center; gap: 2px; width: 100%; height: 56px; padding: 0; border: 0; background: none; cursor: pointer; }
  @media (max-width: 880px) { .track { gap: 1px; } }
  .track i { flex: 1; min-width: 0; border-radius: 2px; background: color-mix(in srgb, var(--accent) 26%, var(--card)); }
  .track i.on { background: var(--accent); }
  .mark { position: absolute; top: -4px; width: 14px; height: 14px; padding: 0; transform: translateX(-50%); border: 2px solid var(--card); border-radius: 50%; background: var(--bad); cursor: pointer; }
  .ctl { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
  .time { font-variant-numeric: tabular-nums; margin-left: 6px; }
  .seg { display: flex; margin-left: auto; padding: 3px; border-radius: 12px; background: var(--card-2); }
  .seg button { min-height: 34px; padding: 0 12px; border: 0; border-radius: 9px; background: none; color: var(--muted); font: inherit; font-weight: 600; cursor: pointer; }
  .seg button.on { background: var(--card); color: var(--accent-ink); }
</style>
