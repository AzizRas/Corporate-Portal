<script lang="ts">
  // Экран перерыва на рабочем компьютере: портал под ним размыт и недоступен, идёт время, снять экран можно своим PIN. Время и попытки считает сервер, поэтому обновление страницы ничего не сбрасывает.
  // Поле пароля помечено new-password нарочно: сохранённый в браузере пароль не должен подставляться сам, иначе PIN сменит сосед.
  // Страницу открыли уже во время перерыва (app.user.on_break) — портал вообще не рисуется, под экраном только заставка.
  import { api } from '../lib/api';
  import { app } from '../lib/state.svelte';
  import { fmtTime } from '../lib/format';
  import { live, resyncAll, startLive, useLive } from '../lib/live.svelte';
  import { bt, btErr } from './b18n';
  import { sync, type LiveBreaks } from './sync';
  import { clock, elapsed, initials, leftOf, openOf, type Kind } from './core';

  let d: any = $state(null), now = $state(Date.now()), shift = 0, busy = $state(false), msg = $state(''), note = $state('');
  let step: 'main' | 'pin' | 'set' = $state('main'), pin = $state(''), pass = $state(''), box: HTMLDialogElement | undefined = $state();
  let was = false;
  const cur = $derived(d?.member && !d.phone ? openOf(d.items) as any : null);
  const left = $derived(cur ? leftOf(d, d.limits, now) : null);
  const flow = sync<any>((x) => [x], true);
  async function load() {
    try { d = flow.fresh(await api.get('/api/breaks/me'), d); } catch { return; }
    if (d.server_time) shift = Date.parse(d.server_time) - Date.now();
    settle();
  }
  function settle() {
    now = Date.now() + shift;
    const on = !!openOf(d.items) && d.member && !d.phone;
    if (was && !on) { step = 'main'; msg = pin = pass = ''; resyncAll(); }   // пока экран был закрыт, события и запросы не приходили — страницы перечитывают своё
    was = on;
    if (!on && app.user) app.user.on_break = false;
  }
  const take = (ev?: LiveBreaks) => { const ok = flow.apply(d, ev); if (ok) settle(); return ok; };
  was = !!app.user?.on_break;
  startLive();
  load();
  useLive('breaks', (ev) => { if (!take(ev)) void load(); });
  $effect(() => { const t = setInterval(() => { if (!live.connected || cur) void load(); }, 30_000), k = setInterval(() => { if (cur) now = Date.now() + shift; }, 1000); return () => { clearInterval(t); clearInterval(k); }; });
  $effect(() => { if (box && !box.open) box.showModal(); });
  $effect(() => { if (!note) return; const t = setTimeout(() => (note = ''), 6000); return () => clearTimeout(t); });
  const focus = (n: HTMLInputElement) => n.focus();

  async function act(fn: () => Promise<unknown>) {
    if (busy) return false;
    busy = true; msg = ''; let ok = true;
    let r: { live?: LiveBreaks } | undefined;
    try { r = (await fn()) as typeof r; } catch (e: any) {
      ok = false; msg = btErr(e) + (e?.body?.left ? ` ${bt('triesLeft')} ${e.body.left}.` : '');
      if (e?.code === 'no_pin') step = 'set';
    }
    pin = pass = '';
    if (!take(r?.live)) await load();
    busy = false;
    return ok;
  }
  async function back(e: Event) { e.preventDefault(); const p = pin; if (await act(() => api.post('/api/breaks/stop', { pin: p }))) note = bt('returned'); }
  async function setPin(e: Event) {
    e.preventDefault(); const p = pin, w = pass;
    if (await act(async () => { await api.post('/api/breaks/pin', { pin: p, password: w }); return api.post('/api/breaks/stop', { pin: p }); })) note = bt('returned');
  }
  const open = () => { msg = ''; pin = ''; step = d.has_pin ? 'pin' : 'set'; };
</script>

<svelte:window onfocus={load} />

{#if cur}
  {#if app.user?.on_break}<div class="cold" aria-hidden="true"><i></i><i></i><i></i><i></i></div>{/if}
  <dialog bind:this={box} aria-labelledby="lk-n" oncancel={(e) => e.preventDefault()} onclose={() => box?.showModal()}>
    <div class="in">
      <div class="av">{initials(app.user!.name)}</div>
      <h2 id="lk-n">{app.user!.name}</h2>
      <p class="muted">{bt(cur.kind as Kind)}, {bt('since')} {fmtTime(cur.started_at)}{#if cur.by_control}<br />{bt('byControl')}{/if}</p>
      <div class="time" class:bad={left !== null && left < 0} role="timer">{clock(elapsed(cur, now))}</div>
      <p class="rem" class:bad={left !== null && left < 0}>{cur.kind === 'work' ? bt('workNote') : left === null ? bt('noLimit') : `${bt(left < 0 ? 'remOver' : 'remLeft')} ${clock(left)}`}</p>
      {#if cur.pin_locked}<p class="bad" role="alert"><b>{bt('e_pin_locked')}</b></p>
      {:else if step === 'main'}
        <button class="btn grad go" onclick={open}>{bt('atDesk')}</button>
        {#if cur.objected}<p class="muted">{bt('objected')}</p>{:else if cur.by_control}<button class="lnk" disabled={busy} onclick={() => act(() => api.post('/api/breaks/object'))}>{bt('notMe')}</button>{/if}
      {:else}
        <form onsubmit={step === 'pin' ? back : setPin}>
          {#if step === 'set'}<p>{bt('setPinHint')}</p>{/if}
          <label>{bt(step === 'pin' ? 'enterPin' : 'newPin')}<input class="pin" type="password" inputmode="numeric" pattern="[0-9]{'{4}'}" maxlength="4" autocomplete="off" required bind:value={pin} use:focus /></label>
          {#if step === 'set'}<label>{bt('portalPass')}<input type="password" autocomplete="new-password" required bind:value={pass} /></label>{/if}
          <button class="btn grad go" disabled={busy}>{bt('confirm')}</button>
        </form>
        <button class="lnk" onclick={() => { step = 'main'; msg = ''; }}>{bt('backBtn')}</button>
        {#if step === 'pin'}<button class="lnk" onclick={() => { step = 'set'; msg = ''; pin = ''; }}>{bt('forgotPin')}</button>{/if}
      {/if}
      {#if msg && !cur.pin_locked}<p class="bad" role="alert">{msg}</p>{/if}
    </div>
  </dialog>
{:else if note}<div class="note card" role="status">{note}</div>{/if}

<style>
  dialog { width: 100vw; height: 100dvh; max-width: none; max-height: none; margin: 0; padding: 20px; border: 0; background: color-mix(in srgb, var(--bg) 62%, transparent); color: var(--text); backdrop-filter: blur(14px) saturate(.8); overflow: auto; }
  dialog:focus-visible { outline: none; } dialog, dialog::backdrop { animation: none; }
  dialog[open] { display: grid; place-items: center; } dialog::backdrop { background: none; }
  .in { width: 100%; max-width: 400px; text-align: center; }
  .av { width: 78px; height: 78px; border-radius: 50%; display: grid; place-items: center; margin: 0 auto 12px; background: var(--accent); color: var(--card); font-size: 27px; font-weight: 800; }
  h2 { margin: 0; } p { margin: 6px 0 12px; }
  .time { font-size: clamp(64px, 12vw, 104px); line-height: 1.05; font-weight: 800; letter-spacing: -.04em; font-variant-numeric: tabular-nums; }
  .rem { font-size: 17px; font-weight: 600; margin-bottom: 22px; font-variant-numeric: tabular-nums; }
  .bad { color: var(--bad); }
  .go { width: 100%; min-height: 58px; justify-content: center; font-size: 18px; }
  form { display: grid; gap: 12px; } form p { margin: 0; } label { display: grid; gap: 6px; } input { width: 100%; }
  .pin { font-size: 34px; font-weight: 800; letter-spacing: .5em; text-indent: .5em; text-align: center; }
  .lnk { border: 0; background: none; color: var(--text); font: inherit; text-decoration: underline; text-underline-offset: 3px; padding: 12px; cursor: pointer; }
  .cold { position: fixed; inset: 0; display: grid; grid-template: 150px 1fr 1fr / 220px 1fr; gap: 24px; padding: 24px; background: var(--bg); }
  .cold i { border-radius: 20px; background: var(--card); } .cold i:first-child { grid-row: 1 / 4; } .cold i:nth-child(2) { background: linear-gradient(105deg, var(--card-2), var(--accent)); }
  .note { position: fixed; z-index: 1000; left: 50%; bottom: 28px; transform: translateX(-50%); padding: 12px 20px; font-weight: 600; box-shadow: 0 10px 28px rgb(0 0 0 / .25); }
</style>
