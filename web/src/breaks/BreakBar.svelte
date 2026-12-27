<script lang="ts">
  // Полоска над страницами портала: пока идёт перерыв — таймер и «Я вернулся»; на главной — вход на перерыв в одно нажатие.
  import { api } from '../lib/api';
  import { useLive } from '../lib/live.svelte';
  import { bt } from './b18n';
  import { clock, elapsed, leftOf, openOf } from './core';
  let { home = false }: { home?: boolean } = $props();
  let d: any = $state(null), busy = $state(false), now = $state(Date.now()), shift = 0;
  const load = () => api.get('/api/breaks/me').then((r) => { d = r; shift = r.server_time ? Date.parse(r.server_time) - Date.now() : 0; now = Date.now() + shift; }).catch(() => {});
  load();
  useLive('breaks', load);
  const cur = $derived(openOf(d?.items));
  $effect(() => { if (!cur) return; const t = setInterval(() => (now = Date.now() + shift), 1000); return () => clearInterval(t); });
  const left = $derived(cur ? leftOf(d, d.limits, now) : null);
  async function back() { busy = true; await api.post('/api/breaks/stop').catch(() => {}); await load(); busy = false; }
</script>

{#if d?.member && (cur || home)}
  <div class="card bb" class:over={left !== null && left < 0}>
    {#if cur}
      <span class="t"><b>{bt('onBreak')}</b> · {bt(cur.kind)}</span>
      <b class="n">{clock(left ?? elapsed(cur, now))}</b><span class="muted small">{left === null ? '' : left < 0 ? bt('wasOver') : bt('wasLeft')}</span>
      {#if d.control}<button class="btn grad sm" disabled={busy} onclick={back}>{bt('imBack')}</button>{:else}<span class="muted small">{bt('byDesk')}</span>{/if}
    {:else}<span class="t">{bt('mine')}</span><a class="btn sm" href="#/breaks">{bt('goBreak')}</a>{/if}
  </div>
{/if}

<style>
  .bb { display: flex; align-items: center; flex-wrap: wrap; gap: 8px 14px; padding: 12px 18px; margin-bottom: 18px; }
  .over { border-color: var(--bad); }
  .t { flex: 1; min-width: 160px; }
  .n { font-size: 20px; font-variant-numeric: tabular-nums; }
  .over .n { color: var(--bad); }
</style>
