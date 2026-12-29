<script lang="ts">
  // Музыка в пузыре, как в Telegram: круглая кнопка, название, исполнитель (во время игры — полоса перемотки) и время.
  // Играет общий плеер (voice.svelte.ts): сверху чата его полоса, следующая песня включается сама.
  import { wt } from '../lib/w18n';
  import { vp, play, seek, setQueue, type VoiceItem } from './voice.svelte';
  import { trackOf } from './music';

  let { file, item, queue, all, size }: { file: { id: number; name: string; duration_ms?: number | null }; item: VoiceItem; queue: () => VoiceItem[]; /** вся музыка чата, а не только загруженная в ленту */ all?: () => Promise<VoiceItem[]>; size: string } = $props();
  const tr = $derived(trackOf(file.name));
  const active = $derived(vp.item?.id === file.id);
  const known = $derived((file.duration_ms ?? 0) / 1000);
  const dur = $derived(active && vp.dur ? vp.dur : known);
  const fmt = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
  async function press() {
    const start = !active;
    void play(item, queue());
    if (!start || !all) return;
    const list = await all().catch(() => []);
    // пока список шёл, могли включить другое: очередь меняем, только если играет песня из него
    const now = vp.item;
    if (now?.music && now.channel === item.channel && list.some((x) => x.id === now.id)) setQueue(list, now.id);
  }
  const pct = $derived(active && dur ? Math.min(100, (vp.pos / dur) * 100) : 0);
</script>

<div class="vp mp">
  <button type="button" class="mp-btn" aria-label={`${active && vp.playing ? wt('ch_pause') : wt('ch_play')}: ${tr.title}`} onclick={press}>
    {#if active && vp.playing}<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="6" y="5" width="4" height="14" rx="1" /><rect x="14" y="5" width="4" height="14" rx="1" /></svg>
    {:else}<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 5.5v13a1 1 0 0 0 1.5.86l10.5-6.5a1 1 0 0 0 0-1.72L9.5 4.64A1 1 0 0 0 8 5.5z" /></svg>{/if}
  </button>
  <div class="mp-col">
    <b title={file.name}>{tr.title}</b>
    <div class="mp-mid">
      {#if active}<input type="range" min="0" max="100" step="0.1" value={pct} style:--p="{pct}%" aria-label={wt('ch_seek')} aria-valuetext={fmt(vp.pos)} oninput={(e) => seek(Number(e.currentTarget.value) / 100)} onpointerup={(e) => e.currentTarget.blur()} />
      {:else}<span>{tr.performer || wt('ch_pv_audio')}</span>{/if}
    </div>
    <small>{active ? `${fmt(vp.pos)} / ${dur ? fmt(dur) : '–:––'}` : [known ? fmt(known) : '', size].filter(Boolean).join(' · ')}</small>
  </div>
  <a class="mp-dl" href="/api/chat/file/{file.id}" download={file.name} title={wt('ch_download')} aria-label={`${wt('ch_download')}: ${file.name}`}><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 4v11M7 11l5 5 5-5M5 20h14" /></svg></a>
</div>

<style>
  .mp { display: flex; align-items: center; gap: 10px; width: 290px; max-width: 100%; padding: 2px 0 4px; }
  .mp-btn { flex: none; width: 46px; height: 46px; border-radius: 50%; border: 0; background: var(--accent); color: var(--grad-ink); display: grid; place-items: center; cursor: pointer; }
  .mp-btn svg { width: 22px; height: 22px; fill: currentColor; }
  .mp-col { flex: 1; min-width: 0; display: flex; flex-direction: column; line-height: 1.3; }
  .mp-col b, .mp-mid span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .mp-col b { font-size: 14.5px; font-weight: 600; }
  .mp-mid { display: flex; align-items: center; height: 18px; font-size: 13px; color: var(--muted); }
  .mp-col small { font-size: 12px; color: var(--muted); font-variant-numeric: tabular-nums; }
  .mp-dl { flex: none; width: 30px; height: 30px; border-radius: 50%; display: grid; place-items: center; color: var(--muted); }
  .mp-dl:hover { background: color-mix(in srgb, var(--text) 10%, transparent); color: var(--text); }
  .mp-dl svg { width: 18px; height: 18px; fill: none; stroke: currentColor; stroke-width: 2; stroke-linecap: round; stroke-linejoin: round; }
  .mp input { appearance: none; width: 100%; height: 16px; margin: 0; padding: 0; border: 0; background: none; cursor: pointer; }
  .mp input::-webkit-slider-runnable-track { height: 4px; border-radius: 2px; background: linear-gradient(to right, var(--accent) var(--p), color-mix(in srgb, var(--text) 25%, transparent) var(--p)); }
  .mp input::-webkit-slider-thumb { appearance: none; width: 12px; height: 12px; margin-top: -4px; border-radius: 50%; background: var(--accent); }
  .mp input::-moz-range-track { height: 4px; border-radius: 2px; background: color-mix(in srgb, var(--text) 25%, transparent); }
  .mp input::-moz-range-progress { height: 4px; border-radius: 2px; background: var(--accent); }
  .mp input::-moz-range-thumb { width: 12px; height: 12px; border: 0; border-radius: 50%; background: var(--accent); }
</style>
