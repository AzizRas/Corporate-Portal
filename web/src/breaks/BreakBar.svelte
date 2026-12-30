<script lang="ts">
  // Полоска над страницами портала: таймер, пока идёт перерыв. Выйти на перерыв — кнопкой в верхней панели (Quick).
  import { api } from '../lib/api';
  import { useLive } from '../lib/live.svelte';
  import { bt, btErr } from './b18n';
  import { clock, elapsed, leftOf, onBonus, openOf } from './core';
  import { serverNow, ticking, timed } from './server-clock';
  import { sync, type LiveBreaks } from './sync';
  const live = sync<any>((x) => [x], true);
  let d: any = $state(null), now = $state(serverNow());
  const load = () => timed(() => api.get('/api/breaks/me')).then((r) => { d = live.fresh(r, d); now = serverNow(); }).catch(() => {});
  load();
  useLive('breaks', (ev) => { if (!live.apply(d, ev)) void load(); });
  const cur = $derived(openOf(d?.items));
  $effect(() => { if (cur) return ticking((t) => (now = t)); });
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

{#if d?.member && cur}
  <div class="card bb" class:over={left !== null && left < 0}>
    <span class="t"><b>{bt('onBreak')}</b> · {bt(cur.kind)}</span>
    <b class="n">{clock(left ?? elapsed(cur, now))}</b><span class="muted small">{left === null ? '' : left < 0 ? bt('wasOver') : bt(onBonus(d, d.limits, now) ? 'wasBonus' : 'wasLeft')}</span>
    <button class="btn sm grad go" disabled={busy} onclick={back}>{bt('atDesk')}</button>
    {#if msg}<span class="err small" role="alert">{msg}</span>{/if}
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
