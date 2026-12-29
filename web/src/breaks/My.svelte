<script lang="ts">
  import { api } from '../lib/api';
  import { fmtTime } from '../lib/format';
  import { app } from '../lib/state.svelte';
  import { useLive } from '../lib/live.svelte';
  import ErrorState from '../components/ErrorState.svelte';
  import Skeleton from '../components/Skeleton.svelte';
  import { bt, btErr } from './b18n';
  import { canBreak, clock, elapsed, leftOf, lunchSpent, noExits, onBonus, openOf, roomFull, shareOf, type Kind } from './core';
  import Icon from '../components/Icon.svelte';
  import { serverNow, ticking, timed } from './server-clock';
  import { SETTLE } from './wake';
  import Kinds from './Kinds.svelte';
  import { applyRoom, sync, type LiveBreaks } from './sync';
  import Pots from './Pots.svelte';
  import Presence from './Presence.svelte';
  import ClearBox from './ClearBox.svelte';
  import Clears from './Clears.svelte';

  let d: any = $state(null), err: unknown = $state(null), msg = $state(''), note = $state(''), busy = $state(false), clearing = $state(false), now = $state(serverNow());
  const live = sync<any>((x) => [x], true);
  const load = () => timed(() => api.get('/api/breaks/me')).then((r) => { d = live.fresh(r, d); err = null; now = serverNow(); }).catch((e) => (err = e));
  load();
  useLive('breaks_rooms', (ev) => applyRoom(d, ev));
  useLive('breaks', (ev) => { if (!live.apply(d, ev)) void load(); });
  $effect(() => { return ticking((t) => (now = t)); });
  const cur = $derived(openOf(d?.items));
  const left = $derived(d?.member && cur ? leftOf(d, d.limits, now) : null);
  const share = $derived(left === null ? 100 : shareOf(d, d.limits, now));
  async function act(path: string, body = {}) {
    if (busy) return false;
    busy = true; msg = ''; note = ''; let ok = true;
    let r: { live?: LiveBreaks } | undefined;
    try { r = await api.post(path, body); } catch (e) { msg = btErr(e); ok = false; }
    if (!live.apply(d, r?.live)) await load();
    busy = false;
    return ok;
  }
  let went = 0;   // кнопка «Я на месте» встаёт на место кнопок причин: второе касание двойного нажатия сразу завершило бы перерыв
  const back = async () => { if (Date.now() - went < SETTLE) return; if (await act('/api/breaks/stop')) note = bt(d?.items?.at(-1)?.check_state === 'pending' ? 'returned' : 'returnedOk'); };
  const start = async (kind: Kind, note?: string) => { if (await act('/api/breaks/start', { kind, note })) went = Date.now(); };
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
        <div><span class="muted">{bt(cur.kind)}</span><span class="big">{clock(left ?? elapsed(cur, now))}</span><span class="muted">{cur.kind === 'work' ? '' : left === null ? bt('noLimit') : left < 0 ? bt('wasOver') : bt(onBonus(d, d.limits, now) ? 'wasBonus' : 'wasLeft')}</span></div>
      </div>
      <p class="muted mid">{bt('since')} {fmtTime(cur.started_at)}{#if cur.kind === 'work'}. {bt('workNote')}{/if}</p>
      <button class="btn grad wide ret" disabled={busy} onclick={back}><Icon name="check" />{bt('atDesk')}</button>
      {#if cur.objected}<p class="muted mid">{bt('objected')}</p>{:else if cur.by_control}<button class="btn wide" disabled={busy} onclick={() => act('/api/breaks/object')}>{bt('notMe')}</button>{/if}
    {:else}
      {#if canBreak(d)}<h3>{bt('askOut')}</h3>{/if}
      <Pots p={d} limits={d.limits} {now} />
      {#if canBreak(d)}{#if d.room}<p class={roomFull(d.room) ? 'bad' : 'muted'} role="status">{bt(roomFull(d.room) ? 'e_room_full' : 'roomOut')}{roomFull(d.room) ? '' : `: ${d.room.out} / ${d.room.max}`}</p>{/if}{#if noExits(d, d.limits, 'tea')}<p class="bad" role="status">{bt('e_exits_used')}</p>{/if}<Kinds {busy} one={d.limits.one} each={d.limits.each} big off={(k) => roomFull(d.room) || noExits(d, d.limits, k) || (k === 'lunch' && !!d.limits && lunchSpent(d, d.limits, now))} onpick={start} />{/if}
    {/if}
    {#if msg}<p class="bad" role="alert">{msg}</p>{/if}
    {#if note}<p class="ok" role="status">{note}</p>{/if}
    {#if d.can_clear}
      <Clears items={d.clears ?? []} can onchange={load} />
      {#if d.used.lunch || d.used.rest}<button class="btn wide clr" onclick={() => (clearing = true)}>{bt('clear')}</button>{/if}
    {/if}
    {#if d.items.some((i: any) => i.ended_at)}
      <h4>{bt('today')}</h4>
      <ul>{#each d.items.filter((i: any) => i.ended_at) as i (i.id)}<li><span>{bt(i.kind)}{#if i.note}: {i.note}{/if}{#if i.auto_from} · {bt('autoLunch')}: {bt(i.auto_from)}{/if}{#if i.auto_closed} · {bt('auto')}{:else if i.by_control} · {bt('byControl')}{/if}</span><b>{fmtTime(i.started_at)}–{fmtTime(i.ended_at)}</b></li>{/each}</ul>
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
  .btn { justify-content: center; }
  ul { list-style: none; margin: 0; padding: 0; }
  li { display: flex; justify-content: space-between; gap: 10px; padding: 8px 0; border-top: 1px solid var(--border); }
  li b { font-variant-numeric: tabular-nums; white-space: nowrap; }
  .clr { margin-top: 14px; }
  /* телефон: крупные плитки под большой палец */
  @media (max-width: 880px) { .my { max-width: 560px; } }
</style>
