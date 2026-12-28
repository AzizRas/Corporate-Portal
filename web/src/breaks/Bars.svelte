<script lang="ts">
  // Столбики «обед + остальные перерывы» по дням или часам. Числа показывает подсказка при наведении и фокусе; полные данные — в таблице под графиком.
  import { bt } from './b18n';
  interface Bar { key: string | number; label: string; title: string; lunch: number; rest: number; note?: string }
  let { bars, fmt, unit, label }: { bars: Bar[]; fmt: (n: number) => string; unit: 'min' | 'n'; label: string } = $props();
  let at: number | null = $state(null);
  /** Верх шкалы — круглое число не меньше самого высокого столбика. */
  const top = $derived.by(() => {
    const m = Math.max(...bars.map((b) => b.lunch + b.rest), 0) / (unit === 'min' ? 60 : 1);
    if (m <= 4) return 4;
    const p = 10 ** Math.floor(Math.log10(m));
    return [1, 2, 4, 6, 8, 10].map((x) => x * p).find((x) => x >= m)!;
  });
  const h = (n: number) => `${(n / (unit === 'min' ? 60 : 1) / top) * 100}%`;
  const every = $derived(bars.length > 16 ? 3 : 1);
</script>

<div class="lg"><span><i class="l"></i>{bt('lunch')}</span><span><i class="r"></i>{bt('rest')}</span></div>
<div class="plot" role="group" aria-label={label}>
  {#each [1, .5, 0] as y}<div class="gl" style:bottom="{y * 100}%"><span>{top * y}</span></div>{/each}
  <div class="bars">
    {#each bars as b, i (b.key)}
      <button type="button" class="col" class:dim={at !== null && at !== i} aria-label="{b.title}: {bt('lunch')} {fmt(b.lunch)}, {bt('rest')} {fmt(b.rest)}" onpointerenter={() => (at = i)} onpointerleave={() => (at = null)} onfocus={() => (at = i)} onblur={() => (at = null)}>
        <span class="st">{#if b.rest}<i class="r" style:height={h(b.rest)}></i>{/if}{#if b.lunch}<i class="l" style:height={h(b.lunch)}></i>{/if}</span>
        <span class="x">{i % every ? '' : b.label}</span>
        {#if at === i}<span class="tip" class:left={i > bars.length / 2}><b>{b.title}</b><span>{bt('lunch')}: <b>{fmt(b.lunch)}</b></span><span>{bt('rest')}: <b>{fmt(b.rest)}</b></span>{#if b.note}<span>{b.note}</span>{/if}</span>{/if}
      </button>
    {/each}
  </div>
</div>

<style>
  .lg { display: flex; flex-wrap: wrap; gap: 6px 16px; margin-bottom: 14px; color: var(--muted); font-weight: 600; font-size: 13px; } .lg span { display: flex; align-items: center; gap: 7px; } .lg i { width: 10px; height: 10px; border-radius: 3px; }
  .l { background: #6351dc; } .r { background: #00b894; } :global([data-theme='dark']) .l { background: #9887ef; } :global([data-theme='dark']) .r { background: #00a888; }
  .plot { position: relative; height: 180px; margin: 8px 0 28px 34px; }
  .gl { position: absolute; inset-inline: 0; border-top: 1px solid var(--border); } .gl span { position: absolute; right: calc(100% + 8px); top: -9px; font-size: 12px; color: var(--muted); font-variant-numeric: tabular-nums; }
  .bars { position: absolute; inset: 0; display: flex; }
  .col { position: relative; flex: 1 1 0; min-width: 0; height: 100%; padding: 0; border: 0; background: none; color: inherit; font: inherit; cursor: default; } .col.dim .st { opacity: .45; }
  .st { position: absolute; inset: 0 14%; display: flex; flex-direction: column; justify-content: flex-end; align-items: center; gap: 2px; } .st i { flex: none; width: 100%; max-width: 26px; min-height: 2px; box-sizing: border-box; } .st i:first-child { border-radius: 4px 4px 0 0; }
  .x { position: absolute; top: calc(100% + 6px); left: 50%; transform: translateX(-50%); font-size: 12px; color: var(--muted); white-space: nowrap; }
  .tip { position: absolute; z-index: 5; bottom: 60%; left: 60%; display: grid; gap: 2px; padding: 9px 12px; border: 1px solid var(--border); border-radius: 12px; background: var(--card); color: var(--text); box-shadow: 0 10px 28px rgb(0 0 0 / .25); font-size: 13px; text-align: left; white-space: nowrap; pointer-events: none; } .tip.left { left: auto; right: 60%; }
</style>
