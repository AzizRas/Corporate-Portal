<script lang="ts">
  import { api } from '../lib/api';
  import { fmtTime } from '../lib/format';
  import { useLive } from '../lib/live.svelte';
  import ErrorState from '../components/ErrorState.svelte';
  import Skeleton from '../components/Skeleton.svelte';
  import { bt, btErr } from './b18n';
  import { KINDS, clock, elapsed, leftOf, openOf, type Kind } from './core';
  import Pots from './Pots.svelte';

  let d: any = $state(null), err: unknown = $state(null), msg = $state(''), busy = $state(false), now = $state(Date.now()), shift = 0;
  const load = () => api.get('/api/breaks/me').then((r) => { d = r; err = null; shift = r.server_time ? Date.parse(r.server_time) - Date.now() : 0; now = Date.now() + shift; }).catch((e) => (err = e));
  load();
  useLive('breaks', load);
  $effect(() => { const t = setInterval(() => (now = Date.now() + shift), 1000); return () => clearInterval(t); });
  const cur = $derived(openOf(d?.items));
  const left = $derived(d?.member && cur ? leftOf(d, d.limits, now) : null);
  async function act(path: string, body = {}) {
    busy = true; msg = '';
    try { await api.post(path, body); } catch (e) { msg = btErr(e); }
    await load(); busy = false;
  }
  let pin = $state(''), pass = $state(''), saved = $state(false);
  async function savePin(e: Event) { e.preventDefault(); saved = false; await act('/api/breaks/pin', { pin, password: pass }); saved = !msg; pin = pass = ''; }
  const start = (kind: Kind) => act('/api/breaks/start', { kind });
</script>

<section class="card my">
  {#if err}<ErrorState error={err} retry={load} />
  {:else if !d}<Skeleton rows={4} />
  {:else if !d.member}<p class="muted">{bt('notMember')}</p>
  {:else}
    {#if cur}
      <p class="muted">{bt(cur.kind)}, {bt('since')} {fmtTime(cur.started_at)}</p>
      <div class="big" class:bad={left !== null && left < 0}>{clock(left ?? elapsed(cur, now))}</div>
      <p class="muted">{cur.kind === 'work' ? bt('workNote') : left === null ? bt('noLimit') : left < 0 ? bt('wasOver') : bt('wasLeft')}</p>
      {#if d.control}<button class="btn grad wide" disabled={busy} onclick={() => act('/api/breaks/stop')}>{bt('imBack')}</button>{:else}<p><b>{bt('byDesk')}</b></p>{/if}
    {:else}
      <h3>{bt('askOut')}</h3>
      <Pots p={d} limits={d.limits} {now} />
      <div class="kinds">{#each KINDS as k}<button class="btn" disabled={busy || (k === 'lunch' && !!d.limits && d.used.lunch >= d.limits.lunch * 60)} onclick={() => start(k)}>{bt(k)}</button>{/each}</div>
    {/if}
    {#if msg}<p class="bad" role="alert">{msg}</p>{/if}
    {#if !cur && !d.control}
      <details open={!d.has_pin}>
        <summary>{bt('pinTitle')}</summary>
        <p class="muted small">{bt(d.has_pin ? 'pinHave' : 'pinNone')} {bt('setPinHint')}</p>
        <form onsubmit={savePin}>
          <label>{bt('newPin')}<input type="password" inputmode="numeric" maxlength="4" autocomplete="off" required bind:value={pin} /></label>
          <label>{bt('portalPass')}<input type="password" autocomplete="new-password" required bind:value={pass} /></label>
          <button class="btn" disabled={busy}>{bt('save')}</button>{#if saved}<span role="status">{bt('saved')}</span>{/if}
        </form>
      </details>
    {/if}
    {#if d.items.some((i: any) => i.ended_at)}
      <h4>{bt('today')}</h4>
      <ul>{#each d.items.filter((i: any) => i.ended_at) as i (i.id)}<li><span>{bt(i.kind)}{#if i.auto_closed} · {bt('auto')}{:else if i.by_control} · {bt('byControl')}{/if}</span><b>{fmtTime(i.started_at)}–{fmtTime(i.ended_at)}</b></li>{/each}</ul>
    {/if}
  {/if}
</section>

<style>
  .my { max-width: 480px; margin-inline: auto; }
  .my h3 { margin: 0 0 14px; } .my h4 { margin: 20px 0 6px; } .my p { margin: 0 0 10px; }
  .big { font-size: 56px; font-weight: 800; line-height: 1.1; font-variant-numeric: tabular-nums; }
  .bad { color: var(--bad); }
  .wide { width: 100%; min-height: 52px; justify-content: center; }
  .kinds { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; }
  .kinds .btn { min-height: 52px; justify-content: center; }
  details { margin-top: 18px; border-top: 1px solid var(--border); padding-top: 12px; } summary { cursor: pointer; font-weight: 700; margin-bottom: 8px; }
  form { display: grid; gap: 10px; } label { display: grid; gap: 4px; } .btn { justify-content: center; }
  ul { list-style: none; margin: 0; padding: 0; }
  li { display: flex; justify-content: space-between; gap: 10px; padding: 8px 0; border-top: 1px solid var(--border); }
  li b { font-variant-numeric: tabular-nums; white-space: nowrap; }
</style>
