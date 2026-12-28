<script lang="ts">
  // Кнопка «Перерыв» в верхней панели: выйти на перерыв, не открывая раздел. Идёт перерыв — на кнопке таймер.
  // Панель стоит в разметке дважды (компьютер и телефон), поэтому данные берёт только видимая кнопка.
  import { api } from '../lib/api';
  import { useLive } from '../lib/live.svelte';
  import { portal } from '../lib/portal';
  import { app, go } from '../lib/state.svelte';
  import Icon from '../components/Icon.svelte';
  import { bt, btErr } from './b18n';
  import { PICK_KINDS, canBreak, clock, elapsed, leftOf, lunchSpent, openOf, returnsHere, roomFull, type Kind } from './core';
  import { KI } from './icons';
  import { applyRoom, sync, type LiveBreaks } from './sync';
  import Pots from './Pots.svelte';
  import Presence from './Presence.svelte';

  let d: any = $state(null), open = $state(false), busy = $state(false), msg = $state(''), pos = $state(''), now = $state(Date.now()), shift = 0, btn: HTMLButtonElement | undefined = $state();
  const live = sync<any>((x) => [x], true);
  async function load() {
    if (!btn?.offsetParent) return;
    try { d = live.fresh(await api.get('/api/breaks/me'), d); shift = d.server_time ? Date.parse(d.server_time) - Date.now() : 0; now = Date.now() + shift; } catch (e) { if (open) msg = btErr(e); }
  }
  $effect(() => { if (btn) void load(); });
  useLive('breaks_rooms', (ev) => applyRoom(d, ev));
  useLive('breaks', (ev) => { if (!live.apply(d, ev)) void load(); });
  const cur = $derived(openOf(d?.items)), left = $derived(cur ? leftOf(d, d.limits, now) : null);
  $effect(() => { if (!cur && !open) return; const t = setInterval(() => (now = Date.now() + shift), 1000); return () => clearInterval(t); });
  function place() {
    if (matchMedia('(max-width: 880px)').matches) { pos = ''; return; }   // телефон: окно выезжает снизу, под большой палец
    const r = btn!.getBoundingClientRect(), w = Math.min(340, innerWidth - 24);
    pos = `left:${Math.max(12, Math.min(r.right - w, innerWidth - w - 12))}px;width:${w}px;top:${r.bottom + 10}px;max-height:${innerHeight - r.bottom - 24}px`;
  }
  function toggle() {
    if (d && !d.member) { go('/breaks'); return; }   // служебная учётная запись администратора: ей нужна доска
    msg = ''; if (!open) { place(); void load(); } open = !open; }
  const close = () => { open = false; btn?.focus(); };
  async function act(path: string, body = {}) {
    if (busy) return;
    busy = true; msg = '';
    let r: { live?: LiveBreaks } | undefined;
    try { r = await api.post(path, body); open = false; } catch (e) { msg = btErr(e); }
    if (!live.apply(d, r?.live)) await load();
    busy = false;
  }
  const start = (kind: Kind) => act('/api/breaks/start', { kind });
</script>

<svelte:window onresize={() => { if (!btn?.offsetParent) open = false; else if (open) place(); if (!d) void load(); }} onkeydown={(e) => { if (open && e.key === 'Escape') close(); }} />

<button class="qb" class:run={cur} class:late={left !== null && left < 0} bind:this={btn} aria-label={bt('quick')} title={bt('quick')} aria-haspopup="dialog" aria-expanded={open} onclick={toggle}><Icon name="coffee" />{#if cur}<b>{clock(left ?? elapsed(cur, now))}</b>{/if}</button>

{#if open}
  <div use:portal class="np-layer">
    <div class="np-back" role="presentation" onclick={close}></div>
    <div class="np-pop card qsheet" style={pos} role="dialog" aria-label={bt('quick')}>
      <div class="row np-head"><b>{bt(cur ? 'onBreak' : 'quick')}</b><span class="sp"></span><button class="np-x" aria-label={bt('cancel')} onclick={close}><Icon name="close" /></button></div>
      <div class="qk">
        {#if msg}<p class="bad" role="alert">{msg}</p>{/if}
        {#if d?.member}
          <Presence {d} onchange={load} />
          <Pots p={d} limits={d.limits} {now} />
          {#if cur}
            <p><b>{bt(cur.kind)}</b> · {clock(left ?? elapsed(cur, now))} {left === null ? '' : bt(left < 0 ? 'wasOver' : 'wasLeft')}</p>
            {#if returnsHere(d)}<button class="btn grad ret" disabled={busy} onclick={() => act('/api/breaks/stop')}>{bt('goReturn')}</button>{:else}<p class="muted">{bt('byDesk')}</p>{/if}
          {:else if canBreak(d)}
            {#if d.room}<p class={roomFull(d.room) ? 'bad' : 'muted'} role="status">{bt(roomFull(d.room) ? 'e_room_full' : 'roomOut')}{roomFull(d.room) ? '' : `: ${d.room.out} / ${d.room.max}`}</p>{/if}
            <div class="ks">{#each PICK_KINDS as k}<button class="btn" disabled={busy || roomFull(d.room) || (k === 'lunch' && !!d.limits && lunchSpent(d, d.limits, now))} onclick={() => start(k)}><Icon d={KI[k]} />{bt(k)}</button>{/each}</div>
          {/if}
        {:else if d}<p class="muted">{bt('notMember')}</p>{/if}
        <a class="btn sm" href="#/breaks" onclick={() => (open = false)}>{bt(app.user?.breaks === 'control' ? 'toBoard' : 'toMine')}</a>
      </div>
    </div>
  </div>
{/if}

<style>
  .qb { display: flex; align-items: center; justify-content: center; gap: 7px; flex: none; min-width: 42px; height: 42px; padding: 0 8px; border: 0; border-radius: 10px; background: none; color: var(--text); font: inherit; cursor: pointer; } .qb:hover { background: var(--card-2); }
  .qb :global(svg) { width: 22px; height: 22px; fill: none; stroke: currentColor; stroke-width: 1.8; stroke-linecap: round; stroke-linejoin: round; }
  .qb b { font-size: 14px; font-variant-numeric: tabular-nums; } .run { color: var(--warn); background: color-mix(in srgb, var(--warn) 14%, transparent); } .late { color: var(--bad); background: color-mix(in srgb, var(--bad) 14%, transparent); }
  .qk { display: grid; gap: 10px; padding: 4px 2px 2px; min-height: 0; overflow-y: auto; } .qk p { margin: 0; } .bad { color: var(--bad); } .qk > .btn { justify-content: center; }
  .ks { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; } .ks .btn { justify-content: flex-start; min-height: 46px; padding: 0 12px; line-height: 1.2; text-align: left; } .ks :global(svg) { flex: none; width: 20px; height: 20px; fill: none; stroke: var(--accent); stroke-width: 1.8; stroke-linecap: round; stroke-linejoin: round; }
  @media (max-width: 880px) {
    .qb { min-width: 38px; height: 38px; } .qb b { font-size: 13px; }
    .qsheet { left: 0; right: 0; bottom: 0; max-height: 88dvh; padding: 16px 16px calc(16px + env(safe-area-inset-bottom)); border-radius: 22px 22px 0 0; animation: qs-up .22s var(--ease-out); }
    .ks .btn { min-height: 56px; font-size: 15px; } .qk > .btn { min-height: 46px; } .ret { min-height: 56px !important; font-size: 17px; }
  }
  @keyframes qs-up { from { transform: translateY(40%); opacity: 0; } }
  @media (prefers-reduced-motion: reduce) { .qsheet { animation: none; } }
</style>
