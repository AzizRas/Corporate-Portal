<script lang="ts">
  // Полоска над страницами портала: пока идёт перерыв — таймер; на главной — вход на перерыв в одно нажатие.
  import { api } from '../lib/api';
  import { useLive } from '../lib/live.svelte';
  import { bt, btErr } from './b18n';
  import { canBreak, clock, elapsed, leftOf, openOf, returnsHere } from './core';
  import { sync, type LiveBreaks } from './sync';
  let { home = false }: { home?: boolean } = $props();
  const live = sync<any>((x) => [x], true);
  let d: any = $state(null), now = $state(Date.now()), shift = 0;
  const load = () => api.get('/api/breaks/me').then((r) => { d = live.fresh(r, d); shift = r.server_time ? Date.parse(r.server_time) - Date.now() : 0; now = Date.now() + shift; }).catch(() => {});
  load();
  useLive('breaks', (ev) => { if (!live.apply(d, ev)) void load(); });
  const cur = $derived(openOf(d?.items));
  $effect(() => { if (!cur) return; const t = setInterval(() => (now = Date.now() + shift), 1000); return () => clearInterval(t); });
  let busy = $state(false), msg = $state('');
  async function back() {
    if (busy) return;
    busy = true; msg = '';
    let r: { live?: LiveBreaks } | undefined;
    try { r = await api.post('/api/breaks/stop'); } catch (e) { msg = btErr(e); }
    if (!live.apply(d, r?.live)) await load();
    busy = false;
  }
  const left = $derived(cur ? leftOf(d, d.limits, now) : null);
</script>

{#if d?.member && (cur || (home && canBreak(d)))}
  <div class="card bb" class:over={left !== null && left < 0}>
    {#if cur}
      <span class="t"><b>{bt('onBreak')}</b> · {bt(cur.kind)}</span>
      <b class="n">{clock(left ?? elapsed(cur, now))}</b><span class="muted small">{left === null ? '' : left < 0 ? bt('wasOver') : bt('wasLeft')}</span>
      {#if returnsHere(d)}<button class="btn sm grad go" disabled={busy} onclick={back}>{bt('goReturn')}</button>{:else}<span class="muted small">{bt('byDesk')}</span>{/if}
      {#if msg}<span class="err small" role="alert">{msg}</span>{/if}
    {:else}<span class="t">{bt('mine')}</span><a class="btn sm" href="#/breaks">{bt('goBreak')}</a>{/if}
  </div>
{/if}

<style>
  .bb { display: flex; align-items: center; flex-wrap: wrap; gap: 8px 14px; padding: 12px 18px; margin-bottom: 18px; }
  .over { border-color: var(--bad); }
  .t { flex: 1; min-width: 160px; }
  .n { font-size: 20px; font-variant-numeric: tabular-nums; }
  .err { flex-basis: 100%; color: var(--bad); } @media (max-width: 880px) { .go { flex-basis: 100%; min-height: 48px; font-size: 16px; } }
  .over .n { color: var(--bad); }
</style>
