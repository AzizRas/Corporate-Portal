<script lang="ts">
  // Удалить чат или покинуть группу/канал, как в Telegram: в личке — у себя или у обоих,
  // владелец группы может удалить её для всех, иначе выходит (и потом сможет вернуться).
  import { api } from '../lib/api';
  import { app } from '../lib/state.svelte';
  import { wt } from '../lib/w18n';
  import ChatAva from './ChatAva.svelte';
  let { chan, onclose, ondone }: { chan: any; onclose: () => void; ondone: (r: { left?: boolean; deleted?: boolean; canReturn?: boolean }) => void } = $props();
  let both = $state(false), busy = $state(false), err = $state('');
  const name = $derived((app.lang === 'uz' ? chan.name_uz : chan.name_ru) || chan.name_ru);
  const enc = $derived(encodeURIComponent(chan.id));
  const isDm = $derived(chan.kind === 'dm'), isChannel = $derived(chan.kind === 'channel'), owner = $derived(chan.role === 'owner');
  const peerOk = $derived(isDm && chan.peer?.active !== false);
  async function go() {
    busy = true; err = '';
    try {
      if (isDm || chan.kind === 'saved') { await api.post(`/api/chat/${enc}/delete-chat`, { for_all: both && peerOk }); ondone({ deleted: true }); }
      else if (owner && both) { await api.del(`/api/chat/${enc}`); ondone({ deleted: true }); }
      else { const r = await api.post(`/api/chat/${enc}/leave`); ondone({ left: true, canReturn: !!r.can_return }); }
    } catch { err = wt('ch_err'); busy = false; }
  }
</script>

<svelte:window onkeydown={(e) => { if (e.key === 'Escape') onclose(); }} />
<div class="rc-back" role="presentation" onclick={(e) => { if (e.target === e.currentTarget) onclose(); }}>
  <div class="rc" role="dialog" aria-modal="true" aria-label={name}>
    <div class="rc-head"><ChatAva {chan} size={40} /><b>{isDm || chan.kind === 'saved' ? wt('ch_delete_chat') : name}</b></div>
    {#if chan.kind === 'saved'}<p>{wt('ch_delete_saved_q')}</p>
    {:else if isDm}
      <p>{wt('ch_delete_dm_q', { n: name })}</p><p class="rc-warn">{wt('ch_cannot_undo')}</p>
      {#if peerOk}<label class="rc-ck"><input type="checkbox" bind:checked={both} />{wt('ch_delete_for', { n: name })}</label>{/if}
    {:else}
      <p>{isChannel ? wt('ch_leave_channel_q') : wt('ch_leave_q')}</p>
      {#if owner}
        <label class="rc-ck"><input type="checkbox" bind:checked={both} />{isChannel ? wt('ch_delete_channel_all') : wt('ch_delete_group_all')}</label>
        <p class="rc-warn">{both ? wt('ch_cannot_undo') : wt('ch_owner_can_return')}</p>
      {/if}
    {/if}
    {#if err}<p class="rc-err">{err}</p>{/if}
    <div class="rc-btns">
      <button type="button" class="rc-b" onclick={onclose}>{wt('ch_cancel')}</button>
      <button type="button" class="rc-b danger" disabled={busy} onclick={go}>{isDm || chan.kind === 'saved' || both ? wt('ch_delete') : isChannel ? wt('ch_leave_channel') : wt('ch_leave')}</button>
    </div>
  </div>
</div>

<style>
  .rc-back { position: fixed; inset: 0; z-index: 90; background: rgba(0,0,0,.45); display: grid; place-items: center; padding: 16px; }
  .rc { width: min(380px, 100%); background: var(--card); color: var(--text); border: 1px solid var(--border); border-radius: 14px; padding: 18px 20px 10px; box-shadow: 0 20px 60px rgba(0,0,0,.45); }
  .rc-head { display: flex; align-items: center; gap: 12px; margin-bottom: 10px; }
  .rc-head b { font-size: 16.5px; }
  p { margin: 6px 0; font-size: 14.5px; line-height: 1.4; }
  .rc-warn { color: var(--muted); font-size: 13.5px; }
  .rc-err { color: var(--bad); font-size: 13px; }
  .rc-ck { display: flex; align-items: center; gap: 10px; margin: 12px 0 4px; font-size: 14.5px; cursor: pointer; }
  .rc-ck input { width: 18px; height: 18px; accent-color: var(--accent); flex: none; margin: 0; }
  .rc-btns { display: flex; justify-content: flex-end; gap: 4px; margin-top: 10px; }
  .rc-b { border: 0; background: none; color: var(--accent-ink, var(--accent)); font: inherit; font-weight: 600; font-size: 14.5px; padding: 9px 14px; border-radius: 8px; cursor: pointer; }
  .rc-b:hover { background: var(--card-2); }
  .rc-b.danger { color: var(--bad); }
</style>
