<script lang="ts">
  import { api } from '../lib/api';
  import { fmtTime } from '../lib/format';
  import { app } from '../lib/state.svelte';
  import { useLive } from '../lib/live.svelte';
  import ErrorState from '../components/ErrorState.svelte';
  import Skeleton from '../components/Skeleton.svelte';
  import { bt, btErr } from './b18n';
  import { PICK_KINDS, canBreak, clock, elapsed, leftOf, limitOf, lunchSpent, openOf, returnsHere, roomFull, type Kind } from './core';
  import Icon from '../components/Icon.svelte';
  import { KI } from './icons';
  import { applyRoom, sync, type LiveBreaks } from './sync';
  import Pots from './Pots.svelte';
  import Presence from './Presence.svelte';
  import ClearBox from './ClearBox.svelte';
  import Clears from './Clears.svelte';

  let d: any = $state(null), err: unknown = $state(null), msg = $state(''), note = $state(''), busy = $state(false), clearing = $state(false), now = $state(Date.now()), shift = 0;
  const live = sync<any>((x) => [x], true);
  const load = () => api.get('/api/breaks/me').then((r) => { d = live.fresh(r, d); err = null; shift = r.server_time ? Date.parse(r.server_time) - Date.now() : 0; now = Date.now() + shift; }).catch((e) => (err = e));
  load();
  useLive('breaks_rooms', (ev) => applyRoom(d, ev));
  useLive('breaks', (ev) => { if (!live.apply(d, ev)) void load(); });
  $effect(() => { const t = setInterval(() => (now = Date.now() + shift), 1000); return () => clearInterval(t); });
  const cur = $derived(openOf(d?.items));
  const left = $derived(d?.member && cur ? leftOf(d, d.limits, now) : null);
  const share = $derived(left === null || !cur ? 100 : left < 0 ? 100 : (left / limitOf(d, cur.kind, d.limits, now)) * 100);
  async function act(path: string, body = {}) {
    if (busy) return false;
    busy = true; msg = ''; note = ''; let ok = true;
    let r: { live?: LiveBreaks } | undefined;
    try { r = await api.post(path, body); } catch (e) { msg = btErr(e); ok = false; }
    if (!live.apply(d, r?.live)) await load();
    busy = false;
    return ok;
  }
  const back = async () => { if (await act('/api/breaks/stop')) note = bt(d?.items?.at(-1)?.check_state === 'pending' ? 'returned' : 'returnedOk'); };
  const start = (kind: Kind) => act('/api/breaks/start', { kind });
</script>

<section class="card my">
  {#if err}<ErrorState error={err} retry={load} />
  {:else if !d}<Skeleton rows={4} />
  {:else if !d.member}<p class="muted">{bt('notMember')}</p>
  {:else}
    <Presence {d} onchange={load} />
    {#if cur}
      <div class="dial" class:over={left !== null && left < 0}>
        <svg viewBox="0 0 120 120" aria-hidden="true"><circle cx="60" cy="60" r="54" /><circle class="arc" cx="60" cy="60" r="54" pathLength="100" stroke-dasharray="{share} 200" /></svg>
        <div><span class="muted">{bt(cur.kind)}</span><span class="big">{clock(left ?? elapsed(cur, now))}</span><span class="muted">{cur.kind === 'work' ? '' : left === null ? bt('noLimit') : left < 0 ? bt('wasOver') : bt('wasLeft')}</span></div>
      </div>
      <p class="muted mid">{bt('since')} {fmtTime(cur.started_at)}{#if cur.kind === 'work'}. {bt('workNote')}{/if}</p>
      {#if returnsHere(d)}<button class="btn grad wide ret" disabled={busy} onclick={back}><Icon name="check" />{bt('goReturn')}</button>{:else}<p class="mid"><b>{bt('byDesk')}</b></p>{/if}
      {#if cur.objected}<p class="muted mid">{bt('objected')}</p>{:else if cur.by_control}<button class="btn wide" disabled={busy} onclick={() => act('/api/breaks/object')}>{bt('notMe')}</button>{/if}
    {:else}
      {#if canBreak(d)}<h3>{bt('askOut')}</h3>{/if}
      <Pots p={d} limits={d.limits} {now} />
      {#if canBreak(d)}{#if d.room}<p class={roomFull(d.room) ? 'bad' : 'muted'} role="status">{bt(roomFull(d.room) ? 'e_room_full' : 'roomOut')}{roomFull(d.room) ? '' : `: ${d.room.out} / ${d.room.max}`}</p>{/if}<div class="kinds">{#each PICK_KINDS as k}<button class="btn" disabled={busy || roomFull(d.room) || (k === 'lunch' && !!d.limits && lunchSpent(d, d.limits, now))} onclick={() => start(k)}><Icon d={KI[k]} />{bt(k)}</button>{/each}</div>{/if}
    {/if}
    {#if msg}<p class="bad" role="alert">{msg}</p>{/if}
    {#if note}<p class="ok" role="status">{note}</p>{/if}
    {#if d.can_clear}
      <Clears items={d.clears ?? []} can onchange={load} />
      {#if d.used.lunch || d.used.rest}<button class="btn wide clr" onclick={() => (clearing = true)}>{bt('clear')}</button>{/if}
    {/if}
    {#if d.items.some((i: any) => i.ended_at)}
      <h4>{bt('today')}</h4>
      <ul>{#each d.items.filter((i: any) => i.ended_at) as i (i.id)}<li><span>{bt(i.kind)}{#if i.auto_closed} · {bt('auto')}{:else if i.by_control} · {bt('byControl')}{/if}</span><b>{fmtTime(i.started_at)}–{fmtTime(i.ended_at)}</b></li>{/each}</ul>
    {/if}
  {/if}
</section>
{#if clearing && d?.can_clear}<ClearBox id={d.user_id} name={app.user?.name ?? ''} used={d.used} clears={d.clears ?? []} max={d.clear_max} onclose={() => (clearing = false)} ondone={load} />{/if}

<style>
  .my { max-width: 480px; margin-inline: auto; }
  .my h3 { margin: 0 0 16px; font-size: 18px; font-weight: 800; color: var(--text); } .my h4 { margin: 20px 0 6px; } .my p { margin: 0 0 10px; }
  .dial { position: relative; max-width: 270px; margin: 4px auto 16px; } .dial svg { display: block; width: 100%; transform: rotate(-90deg); }
  .dial circle { fill: none; stroke: var(--card-2); stroke-width: 9; } .dial .arc { stroke: var(--accent); stroke-linecap: round; } .over .arc { stroke: var(--bad); } .over .big { color: var(--bad); }
  .dial div { position: absolute; inset: 0; display: grid; place-content: center; text-align: center; }
  .big { font-size: 50px; font-weight: 800; letter-spacing: -.04em; line-height: 1.15; font-variant-numeric: tabular-nums; } .mid { text-align: center; }
  .bad { color: var(--bad); } .ok { padding: 10px 14px; border-radius: 12px; font-weight: 700; color: var(--good); background: color-mix(in srgb, var(--good) 12%, var(--card)); }
  .ret { min-height: 60px; margin-bottom: 10px; font-size: 17px; } .ret :global(svg) { width: 22px; height: 22px; fill: none; stroke: currentColor; stroke-width: 2.2; stroke-linecap: round; stroke-linejoin: round; }
  .wide { width: 100%; min-height: 52px; justify-content: center; }
  .kinds { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; }
  .kinds .btn { min-height: 52px; justify-content: flex-start; text-align: left; padding-inline: 14px; line-height: 1.2; }
  .kinds :global(svg) { flex: none; width: 20px; height: 20px; fill: none; stroke: var(--accent); stroke-width: 1.8; stroke-linecap: round; stroke-linejoin: round; }
  .btn { justify-content: center; }
  ul { list-style: none; margin: 0; padding: 0; }
  li { display: flex; justify-content: space-between; gap: 10px; padding: 8px 0; border-top: 1px solid var(--border); }
  li b { font-variant-numeric: tabular-nums; white-space: nowrap; }
  .clr { margin-top: 14px; }
  /* телефон: крупные плитки под большой палец */
  @media (max-width: 880px) { .my { max-width: 560px; } .kinds .btn { flex-direction: column; justify-content: center; gap: 8px; min-height: 88px; padding: 10px; font-size: 15px; text-align: center; white-space: normal; } .kinds :global(svg) { width: 26px; height: 26px; } }
</style>
