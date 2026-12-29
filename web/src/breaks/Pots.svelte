<script lang="ts">
  import { bt } from './b18n';
  import { bonusOf, exitsUsed, limitOf, lunchShort, spent, type Item, type Limits } from './core';
  let { p, limits, now }: { p: { used: Limits; items: Item[] }; limits: Limits | null; now: number } = $props();
</script>

{#each ['lunch', 'rest'] as const as k}
  {@const sec = spent(p, k, now)}
  {@const max = limits ? limitOf(p, k === 'lunch' ? 'lunch' : 'other', limits, now) : 0}
  {@const over = !!limits && sec > max}
  {@const plus = limits ? Math.floor(max / 60) - limits[k] : 0}
  <div class="pot"><span>{bt(k)}</span><b class:over>{Math.floor(sec / 60)}{limits ? ` / ${Math.floor(max / 60)}` : ''} {bt('min')}</b></div>
  {#if limits}<div class="bar"><i class:over style:width="{Math.min(100, (sec / max) * 100)}%"></i></div>{/if}
  {#if plus > 0}<p class="plus">+{plus} {bt('min')}: {bt('fromLunch')}</p>{/if}
  {#if k === 'lunch' && limits && lunchShort(p.items, limits)}<p class="plus short">{bt('lunchShort').replace('N', String(limits.min_lunch))}</p>{/if}
{/each}
{#if limits?.max_exits}{@const n = exitsUsed(p.items)}<div class="pot sm"><span>{bt('exits')}</span><b class:over={n > limits.max_exits}>{n} / {limits.max_exits}</b></div>{/if}
{#if limits?.each && limits.bonus_max}<div class="pot sm"><span>{bt('bonus')}</span><b>{Math.floor(bonusOf(p.items, limits) / 60)} {bt('min')}</b></div>{/if}

<style>
  .pot { font-weight: 600; display: flex; justify-content: space-between; gap: 10px; }
  .sm { margin-bottom: 10px; }
  .pot b { font-variant-numeric: tabular-nums; }
  .plus { margin: -8px 0 14px; color: var(--good); font-size: 13px; font-weight: 600; }
  .short { color: var(--muted); }
  b.over { color: var(--bad); }
  .bar { height: 8px; border-radius: 8px; background: var(--card-2); overflow: hidden; margin: 6px 0 14px; }
  .bar i { display: block; height: 100%; border-radius: 8px; background: var(--accent); }
  .bar i.over { background: var(--bad); }
</style>
