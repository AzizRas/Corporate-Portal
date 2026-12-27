<script lang="ts">
  import { bt } from './b18n';
  import { spent, type Item, type Limits } from './core';
  let { p, limits, now }: { p: { used: Limits; items: Item[] }; limits: Limits | null; now: number } = $props();
</script>

{#each ['lunch', 'rest'] as const as k}
  {@const sec = spent(p, k, now)}
  {@const over = !!limits && sec > limits[k] * 60}
  <div class="pot"><span>{bt(k)}</span><b class:over>{Math.floor(sec / 60)}{limits ? ` / ${limits[k]}` : ''} {bt('min')}</b></div>
  {#if limits}<div class="bar"><i class:over style:width="{Math.min(100, sec / limits[k] / .6)}%"></i></div>{/if}
{/each}

<style>
  .pot { font-weight: 600; display: flex; justify-content: space-between; gap: 10px; }
  .pot b { font-variant-numeric: tabular-nums; }
  b.over { color: var(--bad); }
  .bar { height: 8px; border-radius: 8px; background: var(--card-2); overflow: hidden; margin: 6px 0 14px; }
  .bar i { display: block; height: 100%; border-radius: 8px; background: var(--accent); }
  .bar i.over { background: var(--bad); }
</style>
