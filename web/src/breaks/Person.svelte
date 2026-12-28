<script lang="ts">
  // Перерывы сотрудника за сегодня в его карточке («Моя команда»): руководитель видит потраченное время и может обнулить часть. Кто не участвует в учёте — блока нет.
  import { api } from '../lib/api';
  import { fmtTime } from '../lib/format';
  import { useLive } from '../lib/live.svelte';
  import { bt } from './b18n';
  import ClearBox from './ClearBox.svelte';
  import Clears from './Clears.svelte';
  import { openOf } from './core';
  import { sync } from './sync';
  import Pots from './Pots.svelte';
  let { id, name }: { id: number; name: string } = $props();
  let d: any = $state(null), clearing = $state(false), now = $state(Date.now()), shift = 0;
  const live = sync<any>((x) => [x], true);
  async function load() {
    const who = id;
    try { const r = await api.get(`/api/breaks/person/${who}`); if (who !== id) return; d = live.fresh(r, d); shift = Date.parse(r.server_time) - Date.now(); now = Date.now() + shift; } catch { if (who === id) d = null; }
  }
  $effect(() => { id; d = null; clearing = false; void load(); });
  useLive('breaks', (ev) => { if (!live.apply(d, ev)) void load(); });
  const cur = $derived(openOf(d?.items)), done = $derived((d?.items ?? []).filter((i: any) => i.ended_at));
  $effect(() => { const t = setInterval(() => { if (cur) now = Date.now() + shift; }, 1000), r = setInterval(load, 60_000); return () => { clearInterval(t); clearInterval(r); }; });
</script>

{#if d?.member}
  <section class="card stack">
    <h3 class="card-title">{bt('dayBreaks')}</h3>
    <Pots p={d} limits={d.limits} {now} />
    {#if cur}<p>{bt('lgOut')}: <b>{bt(cur.kind)}{#if cur.note}: {cur.note}{/if}</b>, {bt('since')} {fmtTime(cur.started_at)}</p>{/if}
    {#each done as i (i.id)}<div class="rw"><span>{bt(i.kind)}{#if i.note}: {i.note}{/if}</span><span class="muted">{fmtTime(i.started_at)}–{fmtTime(i.ended_at)}</span></div>{:else}{#if !cur}<p class="muted small">{bt('noneToday')}</p>{/if}{/each}
    <Clears items={d.clears} can onchange={load} />
    {#if d.used.lunch || d.used.rest}<button class="btn sm" onclick={() => (clearing = true)}>{bt('clear')}</button>{/if}
  </section>
  {#if clearing}<ClearBox {id} {name} used={d.used} clears={d.clears} max={d.clear_max} onclose={() => (clearing = false)} ondone={load} />{/if}
{/if}

<style>
  .rw { display: flex; justify-content: space-between; gap: 10px; font-variant-numeric: tabular-nums; }
  p { margin: 0; }
</style>
