<script lang="ts">
  // Карточка «Пришёл / ушёл»: отметка прихода, после неё — ухода. Раньше конца смены уход просит причину; можно заранее попросить руководителя.
  // Место проверяет сервер: сеть офиса, геолокация или QR; при необходимости — согласие и селфи. Стоит в «Графике» и на странице отметки.
  import { api, ApiError } from '../lib/api';
  import { t } from '../lib/i18n';
  import { fmtTime } from '../lib/format';
  import { useLive } from '../lib/live.svelte';
  import { app } from '../lib/state.svelte';
  import Modal from './Modal.svelte';
  import EarlyLeave from './EarlyLeave.svelte';
  import { confirmBox } from '../lib/dialog.svelte';
  import { bt, markErr } from '../breaks/b18n';
  import { beforeEnd, markText, mins, mt, needReason } from './mark18n';

  let { st = $bindable(null), onchange = () => {} }: { st?: any; onchange?: () => void } = $props();
  let busy = $state(false), msg = $state(''), msgKind = $state<'ok' | 'bad'>('ok'), now = $state(Date.now()), shift = 0;
  let manualOn = $state(false), reason = $state(''), qr = $state(''), form: 'leave' | 'ask' | null = $state(null);
  let consentFor: 'geo' | 'selfie' | null = $state(null);
  let cam: HTMLVideoElement | null = $state(null), stream: MediaStream | null = null;
  let camOpen = $state(false), pending: Record<string, unknown> | null = null;

  const load = () => api.get('/api/attendance/state').then((r) => { st = r; shift = Date.parse(r.server_time) - Date.now(); now = Date.now() + shift; }).catch(() => {});
  load();
  $effect(() => { const k = setInterval(() => (now = Date.now() + shift), 15_000); return () => { clearInterval(k); stream?.getTracks().forEach((x) => x.stop()); }; });
  // приход внёс контролёр, руководитель ответил на просьбу, отметились с другого устройства
  useLive('breaks', (ev: any) => { if (!busy && !camOpen && (!ev?.people || ev.people.some((p: any) => p.user_id === app.user?.id))) void load(); });
  const at = $derived(st?.presence?.at ? Date.parse(st.presence.at) : 0), where = $derived((st?.presence?.state ?? (st?.next === 'out' ? 'in' : 'no')) as 'in' | 'out' | 'no');
  // состояние уже видно в карточке: «отмечено» гаснет само
  $effect(() => { if (!msg || msgKind !== 'ok') return; const k = setTimeout(() => (msg = ''), 4000); return () => clearTimeout(k); });
  const er = $derived(st?.early ?? null);
  const erText = $derived(!er ? '' : er.left_at ? (where === 'out' ? mt(er.status === 'approved' ? 'lApproved' : er.status === 'rejected' ? 'lRejected' : 'lPending') : '') : mt(er.status === 'approved' ? 'rApproved' : er.status === 'rejected' ? 'rRejected' : 'rPending', { t: er.ask_at ?? '' }));
  const canAsk = $derived(!!st?.ready && where !== 'out' && beforeEnd(st, now) > 1 && (!er || er.status === 'rejected' || !!er.left_at));

  const getPos = () => new Promise<{ lat: number; lng: number }>((res, rej) =>
    navigator.geolocation.getCurrentPosition((p) => res({ lat: p.coords.latitude, lng: p.coords.longitude }), rej, { enableHighAccuracy: true, timeout: 12000, maximumAge: 0 }));

  async function ensureConsent(): Promise<boolean> {
    for (const k of ['geo', 'selfie'] as const) {
      if (k === 'geo' && st.in_net) continue;   // сеть офиса уже подтверждает место
      if (st.methods[k] && !st.consents.includes(k)) { consentFor = k; return false; }
    }
    return true;
  }
  async function giveConsent() {
    await api.post('/api/me/consent', { kind: consentFor });
    st.consents = [...st.consents, consentFor]; consentFor = null; void mark();
  }

  let early: Record<string, unknown> | null = null;
  async function mark(extra: Record<string, unknown> = {}) {
    if (busy) return;
    if (!(await ensureConsent())) return;
    if (st.next === 'out' && !early) {
      if (needReason(st, now)) { form = 'leave'; return; }
      if (!(await confirmBox(bt('askLeave'), { ok: mt('leave') }))) return;
    }
    busy = true; msg = '';
    try {
      const body: Record<string, unknown> = { kind: st.next, ...extra, ...(early ? { early } : {}) };
      if (st.methods.geo && !st.in_net && !('lat' in body)) { try { Object.assign(body, await getPos()); } catch { /* без места сервер ответит «не в офисе» */ } }
      if (st.methods.qr && qr) body.qr = qr;
      if (st.methods.selfie && !body.photo) {
        pending = body; await openCamera(); busy = false; return;
      }
      await send(body);
    } finally { busy = false; }
  }
  async function send(body: Record<string, unknown>) {
    busy = true;
    try {
      const r = await api.post('/api/attendance/mark', body);
      msg = r.mark.status === 'pending' ? t('att_pending') : r.mark.kind === 'in' ? t('att_ok_in') : t('att_ok_out'); msgKind = 'ok';
      manualOn = false; reason = ''; early = null; await load(); onchange();
    } catch (e) {
      if (e instanceof ApiError && e.body?.need_reason) { manualOn = true; pending = body; msg = t('att_reason_need'); msgKind = 'bad'; }
      else if (e instanceof ApiError && e.code === 'early_reason') { early = null; await load(); form = 'leave'; }
      else { early = null; msg = markText((e as ApiError).code) ?? markErr(e); msgKind = 'bad'; if (e instanceof ApiError && e.code === 'changed') { msg = ''; await load(); } }
    } finally { busy = false; }
  }
  async function manual(e: Event) { e.preventDefault(); await send({ ...(pending ?? {}), reason }); }

  async function openCamera() {
    camOpen = true;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'user' }, audio: false });
      await Promise.resolve();
      setTimeout(() => { if (cam) { cam.srcObject = stream; cam.play(); } }, 30);
    } catch { camOpen = false; msg = t('att_camera_err'); msgKind = 'bad'; manualOn = true; }
  }
  function closeCamera() { stream?.getTracks().forEach((x) => x.stop()); stream = null; camOpen = false; }
  const dropCamera = () => { closeCamera(); early = null; };
  async function snap() {
    if (!cam) return;
    const c = document.createElement('canvas'); const w = 480; c.width = w; c.height = Math.round((cam.videoHeight / cam.videoWidth) * w) || 360;
    c.getContext('2d')!.drawImage(cam, 0, 0, c.width, c.height);
    const data = c.toDataURL('image/jpeg', 0.7); closeCamera();
    await send({ ...(pending ?? {}), photo: data });
  }

  async function sendForm(v: { reason: string; note: string; time?: string }): Promise<string | void> {
    if (form === 'leave') { early = { reason: v.reason, note: v.note }; form = null; await mark(); return; }
    try { await api.post('/api/attendance/early', v); form = null; msg = ''; await load(); }
    catch (e) { return markText((e as ApiError).code) ?? markErr(e); }
  }
  async function withdraw() { try { await api.post('/api/attendance/early/cancel'); } catch { /* уже решено — перечитаем */ } msg = ''; await load(); }
</script>

{#if st}
  <section class="card dm {where}">
    <div class="hd"><i class="dot"></i><div>
      <b>{#if where === 'in'}{mt('atWork')} {at ? fmtTime(st.presence.at) : ''}{:else if where === 'out'}{mt('gone')} {fmtTime(st.presence.at)}{:else}{mt('notCame')}{/if}</b>
      <span class="muted small">{st.shift ? `${mt('shift')} ${st.shift.start}–${st.shift.end}` : mt('offDay')}{#if where === 'in' && at && now > at}{' · '}{mins(Math.floor((now - at) / 60_000))} {mt('worked')}{/if}</span>
    </div></div>
    <div class="bt">
      {#if canAsk}<button class="btn" disabled={busy} onclick={() => { msg = ''; form = 'ask'; }}>{mt('askBtn')}</button>{/if}
      <button class="btn go" class:grad={where !== 'out'} disabled={busy || !st.ready} onclick={() => { early = null; void mark(); }}>{busy ? '…' : mt(where === 'in' ? 'leave' : where === 'out' ? 'again' : 'came')}</button>
    </div>
    {#if erText}<div class="er {er.status}"><span>{erText}{#if er.decision_note}: {er.decision_note}{/if}</span>{#if !er.left_at && er.status !== 'rejected'}<button class="g-act" onclick={withdraw}>{mt('withdraw')}</button>{/if}</div>{/if}
    {#if !st.ready}<p class="muted small">{bt('e_office_not_set')}</p>{:else if !st.in_net}<p class="muted small">{bt('onlyOffice')}</p>{/if}
    {#if st.methods.qr && !st.in_net && st.ready}<input type="text" placeholder={t('att_qr_ph')} aria-label={t('att_qr_ph')} bind:value={qr} autocomplete="off" />{/if}
    {#if msg}<div class="alert" class:ok={msgKind === 'ok'} role="status">{msg}</div>{/if}
    {#if manualOn}
      <form class="stack" onsubmit={manual}><textarea placeholder={t('att_reason')} aria-label={t('att_reason')} bind:value={reason} required></textarea><button class="btn">{t('att_send_manual')}</button></form>
    {/if}
  </section>
  {#if form}<EarlyLeave d={st} {now} ask={form === 'ask'} onclose={() => (form = null)} onsend={sendForm} />{/if}
{/if}

{#if consentFor}
  <Modal onclose={() => (consentFor = null)}>
    <h2>{consentFor === 'geo' ? t('att_geo') : t('att_selfie')}</h2>
    <p class="muted">{consentFor === 'geo' ? t('att_consent_geo') : t('att_consent_selfie', { n: st.photo_days })}</p>
    <div class="row u-092b7a7"><button class="btn" onclick={() => (consentFor = null)}>{t('cancel')}</button><button class="btn grad" onclick={giveConsent}>{t('consent_btn')}</button></div>
  </Modal>
{/if}
{#if camOpen}
  <Modal onclose={dropCamera}>
    <video class="u-23e8bd3" bind:this={cam} playsinline muted></video>
    <div class="row u-19f560a"><button class="btn" onclick={dropCamera}>{t('cancel')}</button><button class="btn grad" onclick={snap}>{t('att_take')}</button></div>
  </Modal>
{/if}

<style>
  .dm { display: grid; grid-template-columns: minmax(0, 1fr) auto; align-items: center; gap: 12px 20px; padding: 18px 22px; margin-bottom: 18px; } .dm > :not(.hd, .bt) { grid-column: 1 / -1; margin: 0; }
  .hd { display: flex; align-items: center; gap: 14px; min-width: 0; } .hd b { display: block; font-size: 18px; font-weight: 800; line-height: 1.3; font-variant-numeric: tabular-nums; }
  .dot { flex: none; width: 13px; height: 13px; border-radius: 50%; border: 2.5px solid var(--muted); } .in .dot { border-color: var(--good); background: var(--good); box-shadow: 0 0 0 5px color-mix(in srgb, var(--good) 18%, transparent); }
  .bt { display: flex; flex-wrap: wrap; justify-content: flex-end; gap: 10px; } .bt .btn { min-height: 48px; } .go { min-width: 150px; font-size: 16px; }
  .er { --c: var(--warn); display: flex; align-items: center; justify-content: space-between; gap: 10px; padding: 9px 14px; border-radius: 12px; font-weight: 700; color: var(--c); background: color-mix(in srgb, var(--c) 12%, var(--card)); } .er.approved { --c: var(--good); } .er.rejected { --c: var(--bad); }
  @media (max-width: 880px) { .dm { grid-template-columns: minmax(0, 1fr); padding: 16px; } .bt { display: grid; justify-content: stretch; } .bt .go { order: -1; min-height: 58px; font-size: 17px; } }
</style>
