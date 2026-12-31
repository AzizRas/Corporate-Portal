<script lang="ts">
  // Удалить чат или покинуть группу/канал, как в Telegram: в личке — у себя или у обоих,
  // владелец группы может удалить её для всех, иначе выходит (и потом сможет вернуться).
  // Само удаление — через несколько секунд, на плашке с «Отменить» (removing.svelte.ts).
  import { esc } from '../lib/esc';
  import { api } from '../lib/api';
  import { app } from '../lib/state.svelte';
  import { wt } from '../lib/w18n';
  import ChatAva from './ChatAva.svelte';
  let { chan, onclose, ondone }: { chan: any; onclose: () => void; ondone: (text: string, send: () => Promise<unknown>) => void } = $props();
  let both = $state(false);
  const name = $derived((app.lang === 'uz' ? chan.name_uz : chan.name_ru) || chan.name_ru);
  const enc = $derived(encodeURIComponent(chan.id));
  const isDm = $derived(chan.kind === 'dm'), isChannel = $derived(chan.kind === 'channel'), owner = $derived(chan.role === 'owner');
  const peerOk = $derived(isDm && chan.peer?.active !== false);
  function go() {
    const url = `/api/chat/${enc}`, for_all = both && peerOk;
    if (isDm) ondone(wt('ch_gone_chat'), () => api.post(`${url}/delete-chat`, { for_all }));
    else if (chan.kind === 'saved') ondone(wt('ch_gone_saved'), () => api.post(`${url}/delete-chat`, { for_all: false }));
    else if (owner && both) ondone(wt(isChannel ? 'ch_gone_channel' : 'ch_gone_group'), () => api.del(url));
    else ondone(wt('ch_you_left', { n: name }), () => api.post(`${url}/leave`));
  }
</script>

<div class="rc-back" role="presentation" onclick={(e) => { if (e.target === e.currentTarget) onclose(); }}>
  <div class="rc" use:esc={onclose} role="dialog" aria-modal="true" aria-label={name}>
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
    <div class="rc-btns">
      <button type="button" class="rc-b" onclick={onclose}>{wt('ch_cancel')}</button>
      <button type="button" class="rc-b danger" onclick={go}>{isDm || chan.kind === 'saved' || both ? wt('ch_delete') : isChannel ? wt('ch_leave_channel') : wt('ch_leave')}</button>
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
  .rc-ck { display: flex; align-items: center; gap: 10px; margin: 12px 0 4px; font-size: 14.5px; cursor: pointer; }
  .rc-ck input { width: 18px; height: 18px; accent-color: var(--accent); flex: none; margin: 0; }
  .rc-btns { display: flex; justify-content: flex-end; gap: 4px; margin-top: 10px; }
  .rc-b { border: 0; background: none; color: var(--accent-ink, var(--accent)); font: inherit; font-weight: 600; font-size: 14.5px; padding: 9px 14px; border-radius: 8px; cursor: pointer; }
  .rc-b:hover { background: var(--card-2); }
  .rc-b.danger { color: var(--bad); }
</style>
