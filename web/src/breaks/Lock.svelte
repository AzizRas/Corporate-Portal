<script lang="ts">
  // Экран перерыва на рабочем компьютере: портал под ним размыт и недоступен, идёт время, снять экран можно кнопкой «Я на месте», возвращение проверит контролёр. Время считает сервер, поэтому обновление страницы ничего не сбрасывает.
  // Страницу открыли уже во время перерыва (app.user.on_break) — портал вообще не рисуется, под экраном только заставка.
  import { api } from '../lib/api';
  import { app } from '../lib/state.svelte';
  import { fmtTime } from '../lib/format';
  import { live, resyncAll, startLive, useLive } from '../lib/live.svelte';
  import { bt, btErr } from './b18n';
  import { sync, type LiveBreaks } from './sync';
  import { serverNow, ticking, timed } from './server-clock';
  import { wakeGuard } from './wake';
  import { byExit, clock, elapsed, initials, leftOf, onBonus, openOf, type Kind } from './core';

  let d: any = $state(null), now = $state(serverNow()), busy = $state(false), msg = $state(''), note = $state('');
  let box: HTMLDialogElement | undefined = $state(), inner: HTMLDivElement | undefined = $state();
  let was = false;
  const cur = $derived(d?.member && !d.phone ? openOf(d.items) as any : null);
  const left = $derived(cur ? leftOf(d, d.limits, now) : null);
  const flow = sync<any>((x) => [x], true);
  async function load() {
    try { d = flow.fresh(await timed(() => api.get('/api/breaks/me')), d); } catch { return; }
    settle();
  }
  function settle() {
    now = serverNow();
    const on = !!openOf(d.items) && d.member && !d.phone;
    if (was && !on) { msg = ''; resyncAll(); }   // пока экран был закрыт, события и запросы не приходили — страницы перечитывают своё
    was = on;
    if (!on && app.user) app.user.on_break = false;
  }
  const take = (ev?: LiveBreaks) => { const ok = flow.apply(d, ev); if (ok) settle(); return ok; };
  was = !!app.user?.on_break;
  startLive();
  load();
  useLive('breaks', (ev) => { if (!take(ev)) void load(); });
  $effect(() => { const t = setInterval(() => { if (!live.connected || cur) void load(); }, 30_000); return () => clearInterval(t); });
  $effect(() => { if (cur) return ticking((t) => (now = t)); });
  // showModal() сам ставит фокус на первую кнопку — «Я на месте», и пробел или Enter, которым будят погасший экран, завершал перерыв. Фокус — на самом окне.
  const show = () => { if (!box) return; if (!box.open) box.showModal(); inner?.focus(); };
  const guard = wakeGuard();
  let mx = -1, my = -1;
  const seen = () => guard.seen(Date.now());
  // браузер шлёт pointermove и без движения, когда под курсором меняется страница (идёт таймер)
  const moved = (e: PointerEvent) => { if (e.screenX === mx && e.screenY === my) return; mx = e.screenX; my = e.screenY; seen(); };
  $effect(() => { if (box) { guard.shown(Date.now()); show(); } });
  $effect(() => { if (!note) return; const t = setTimeout(() => (note = ''), 6000); return () => clearTimeout(t); });

  async function act(fn: () => Promise<unknown>) {
    if (busy) return false;
    busy = true; msg = ''; let ok = true;
    let r: { live?: LiveBreaks } | undefined;
    try { r = (await fn()) as typeof r; } catch (e) { ok = false; msg = btErr(e); }
    if (!take(r?.live)) await load();
    busy = false;
    return ok;
  }
  const back = async () => { if (!guard.ready(Date.now())) { msg = bt('woke'); return; } if (await act(() => api.post('/api/breaks/stop'))) note = bt(d?.items?.at(-1)?.check_state === 'pending' ? 'returned' : 'returnedOk'); };
</script>

<svelte:window onfocus={load} onpointermovecapture={moved} onpointerdowncapture={seen} onkeydowncapture={seen} />

{#if cur}
  {#if app.user?.on_break}<div class="cold" aria-hidden="true"><i></i><i></i><i></i><i></i></div>{/if}
  <dialog bind:this={box} aria-labelledby="lk-n" oncancel={(e) => e.preventDefault()} onclose={show}>
    <div class="in" bind:this={inner} tabindex="-1">
      <div class="av">{initials(app.user!.name)}</div>
      <h2 id="lk-n">{app.user!.name}</h2>
      <p class="muted">{bt(cur.kind as Kind)}, {bt('since')} {fmtTime(cur.started_at)}{#if cur.by_control}<br />{bt('byControl')}{/if}</p>
      <div class="time" class:bad={left !== null && left < 0} role="timer">{clock(elapsed(cur, now))}</div>
      <p class="rem" class:bad={left !== null && left < 0}>{cur.kind === 'work' ? bt('workNote') : left === null ? bt('noLimit') : `${bt(left < 0 ? 'remOver' : onBonus(d, d.limits, now) ? 'remBonus' : byExit(d, d.limits, now) ? 'remExit' : 'remLeft')} ${clock(left)}`}</p>
      <button class="btn grad go" disabled={busy} onclick={back}>{bt('atDesk')}</button>
      {#if cur.objected}<p class="muted">{bt('objected')}</p>{:else if cur.by_control}<button class="lnk" disabled={busy} onclick={() => act(() => api.post('/api/breaks/object'))}>{bt('notMe')}</button>{/if}
      {#if msg}<p class="bad" role="alert">{msg}</p>{/if}
    </div>
  </dialog>
{:else if note}<div class="note card" role="status">{note}</div>{/if}

<style>
  dialog { width: 100vw; height: 100dvh; max-width: none; max-height: none; margin: 0; padding: 20px; border: 0; background: color-mix(in srgb, var(--bg) 62%, transparent); color: var(--text); backdrop-filter: blur(14px) saturate(.8); overflow: auto; }
  dialog:focus-visible, .in:focus { outline: none; } dialog, dialog::backdrop { animation: none; }
  dialog[open] { display: grid; place-items: center; } dialog::backdrop { background: none; }
  .in { width: 100%; max-width: 400px; text-align: center; }
  .av { width: 78px; height: 78px; border-radius: 50%; display: grid; place-items: center; margin: 0 auto 12px; background: var(--accent); color: var(--card); font-size: 27px; font-weight: 800; }
  h2 { margin: 0; } p { margin: 6px 0 12px; }
  .time { font-size: clamp(64px, 12vw, 104px); line-height: 1.05; font-weight: 800; letter-spacing: -.04em; font-variant-numeric: tabular-nums; }
  .rem { font-size: 17px; font-weight: 600; margin-bottom: 22px; font-variant-numeric: tabular-nums; }
  .bad { color: var(--bad); }
  .go { width: 100%; min-height: 58px; justify-content: center; font-size: 18px; }
  .lnk { border: 0; background: none; color: var(--text); font: inherit; text-decoration: underline; text-underline-offset: 3px; padding: 12px; cursor: pointer; }
  .cold { position: fixed; inset: 0; display: grid; grid-template: 150px 1fr 1fr / 220px 1fr; gap: 24px; padding: 24px; background: var(--bg); }
  .cold i { border-radius: 20px; background: var(--card); } .cold i:first-child { grid-row: 1 / 4; } .cold i:nth-child(2) { background: linear-gradient(105deg, var(--card-2), var(--accent)); }
  .note { position: fixed; z-index: 1000; left: 50%; bottom: 28px; transform: translateX(-50%); padding: 12px 20px; font-weight: 600; box-shadow: 0 10px 28px rgb(0 0 0 / .25); }
</style>
