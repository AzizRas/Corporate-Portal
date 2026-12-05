<script lang="ts">
  // Вступление по пригласительной ссылке, как в Telegram: предпросмотр группы или канала, вход сразу или по заявке.
  import { api } from '../lib/api';
  import { wt } from '../lib/w18n';
  import ChatAva from './ChatAva.svelte';
  let { code, onclose, onopen }: { code: string; onclose: () => void; onopen: (channel: string) => void } = $props();
  let inv: any = $state(null), err = $state(''), busy = $state(false);
  const enc = $derived(encodeURIComponent(code));
  async function load() {
    try { inv = (await api.get(`/api/chat/join/${enc}`)).invite; } catch { err = wt('ch_invite_bad'); }
  }
  void load();
  async function join() {
    busy = true;
    try {
      const r = await api.post(`/api/chat/join/${enc}`);
      if (r.joined) onopen(r.channel); else inv = { ...inv, requested: true };
    } catch { err = wt('ch_invite_bad'); } finally { busy = false; }
  }
  async function cancel() {
    busy = true;
    try { await api.del(`/api/chat/join/${enc}`); inv = { ...inv, requested: false }; } catch { err = wt('ch_err'); } finally { busy = false; }
  }
  const isChannel = $derived(inv?.kind === 'channel');
</script>

<svelte:window onkeydown={(e) => { if (e.key === 'Escape') onclose(); }} />
<div class="jd-back" role="presentation" onclick={(e) => { if (e.target === e.currentTarget) onclose(); }}>
  <div class="jd" role="dialog" aria-modal="true" aria-label={wt('ch_invite_join')}>
    {#if err}
      <p class="jd-err">{err}</p>
      <button type="button" class="btn" onclick={onclose}>{wt('ch_close')}</button>
    {:else if !inv}<span class="spin"></span>
    {:else}
      <ChatAva chan={{ id: inv.channel, kind: inv.kind, name_ru: inv.name, photo_v: inv.photo_v }} size={84} />
      <h2>{inv.name}</h2>
      <p class="jd-sub">{isChannel ? wt('ch_subscribers_n', { n: inv.count }) : wt('ch_members_n', { n: inv.count })}</p>
      {#if inv.about}<p class="jd-about">{inv.about}</p>{/if}
      {#if inv.member}
        <button type="button" class="btn grad" onclick={() => onopen(inv.channel)}>{isChannel ? wt('ch_open_channel') : wt('ch_open_group')}</button>
      {:else if inv.requested}
        <p class="jd-note">{wt('ch_request_sent')}</p>
        <button type="button" class="btn" disabled={busy} onclick={cancel}>{wt('ch_request_cancel')}</button>
      {:else}
        {#if inv.approval}<p class="jd-note">{wt('ch_invite_approval_note')}</p>{/if}
        <button type="button" class="btn grad" disabled={busy} onclick={join}>{inv.approval ? wt('ch_request_join') : isChannel ? wt('ch_subscribe') : wt('ch_invite_join')}</button>
      {/if}
      <button type="button" class="jd-cancel" onclick={onclose}>{wt('ch_cancel')}</button>
    {/if}
  </div>
</div>

<style>
  .jd-back { position: fixed; inset: 0; z-index: 85; background: rgba(0,0,0,.5); display: grid; place-items: center; padding: 16px; }
  .jd { width: min(360px, 100%); display: flex; flex-direction: column; align-items: center; gap: 8px; padding: 26px 22px 16px; background: var(--card); color: var(--text); border: 1px solid var(--border); border-radius: 16px; text-align: center; box-shadow: 0 20px 60px rgba(0,0,0,.45); }
  h2 { margin: 8px 0 0; font-size: 20px; }
  .jd-sub { margin: 0; color: var(--muted); font-size: 13.5px; }
  .jd-about { margin: 4px 0; font-size: 14px; white-space: pre-wrap; }
  .jd-note { margin: 4px 0; font-size: 13px; color: var(--muted); }
  .jd-err { margin: 0 0 6px; }
  .jd .btn { width: 100%; margin-top: 6px; }
  .jd-cancel { border: 0; background: none; color: var(--muted); font: inherit; font-size: 14px; padding: 8px; cursor: pointer; }
</style>
