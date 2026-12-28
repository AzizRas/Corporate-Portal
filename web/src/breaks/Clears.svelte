<script lang="ts">
  // Что уже обнулено за сегодня: сколько, почему и кем. Отменить может тот, кому разрешено обнулять.
  import { api } from '../lib/api';
  import { bt, btErr } from './b18n';
  import type { Clear } from './core';
  let { items, can, onchange }: { items: Clear[]; can: boolean; onchange: () => void } = $props();
  let busy = $state(false), msg = $state('');
  async function undo(id: number) {
    if (busy) return;
    busy = true; msg = '';
    try { await api.del(`/api/breaks/clears/${id}`); } catch (e) { msg = btErr(e); }
    onchange(); busy = false;
  }
</script>

{#if items.length}
  <div class="cl">
    <b>{bt('cleared')}</b>
    {#each items as c (c.id)}<div class="ci"><span>{bt(c.pot)}: −{Math.ceil(c.sec / 60)} {bt('min')}<small>{c.reason}{c.actor ? ` · ${c.actor}` : ''}</small></span>{#if can}<button class="un" disabled={busy} onclick={() => undo(c.id)}>{bt('undo')}</button>{/if}</div>{/each}
  </div>
{/if}
{#if msg}<p class="bad" role="alert">{msg}</p>{/if}

<style>
  .cl { display: grid; gap: 8px; margin: 12px 0; padding: 12px 14px; border-radius: 12px; background: var(--card-2); } .ci { display: flex; justify-content: space-between; align-items: flex-start; gap: 10px; } .ci span { min-width: 0; overflow-wrap: anywhere; } small { display: block; color: var(--muted); }
  .un { flex: none; padding: 0; border: 0; background: none; color: var(--accent-ink); font: inherit; cursor: pointer; } .bad { margin: 0; color: var(--bad); }
</style>
