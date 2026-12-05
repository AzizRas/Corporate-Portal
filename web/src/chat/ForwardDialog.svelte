<script lang="ts">
  // Переслать одно или несколько сообщений: поиск по чатам, как в Telegram; после пересылки открывается выбранный чат
  import { api } from '../lib/api';
  import { app } from '../lib/state.svelte';
  import { wt } from '../lib/w18n';
  import { initials } from '../lib/format';
  import Avatar from '../components/Avatar.svelte';
  import Icon from '../components/Icon.svelte';

  let { channels, ids, onclose, ondone }: { channels: any[]; ids: number[]; onclose: () => void; ondone: (channel: string) => void } = $props();
  let q = $state(''), busy = $state(''), err = $state(''), input: HTMLInputElement | undefined = $state();
  const label = (c: any) => (app.lang === 'uz' ? c.name_uz : c.name_ru) || c.name_ru;
  const ts = (c: any) => (c.last_at ? new Date(c.last_at).getTime() : 0);
  const list = $derived(channels.filter((c) => !c.archived && !(c.kind === 'dm' && c.peer && !c.peer.active))
    .filter((c) => !q.trim() || label(c).toLowerCase().includes(q.trim().toLowerCase()))
    .sort((a, b) => ts(b) - ts(a)));
  $effect(() => { input?.focus(); });

  async function pick(c: any) {
    if (busy) return;
    busy = c.id; err = '';
    try { await api.post('/api/chat/forward', { ids, to: c.id }); ondone(c.id); }
    catch { err = wt('ch_err'); }
    finally { busy = ''; }
  }
</script>

<svelte:window onkeydown={(e) => { if (e.key === 'Escape') onclose(); }} />
<div class="fw-wrap" role="presentation" onclick={(e) => { if (e.target === e.currentTarget) onclose(); }}>
  <div class="fw-box" role="dialog" aria-modal="true" aria-label={wt('ch_fwd_title')}>
    <div class="fw-head">
      <b>{wt('ch_fwd_title')}{ids.length > 1 ? ` · ${ids.length}` : ''}</b>
      <button type="button" class="fw-x" aria-label={wt('ch_close')} onclick={onclose}><Icon name="close" inline /></button>
    </div>
    <label class="fw-search"><Icon name="search" inline /><input bind:this={input} bind:value={q} placeholder={wt('ch_list_search')} /></label>
    {#if err}<p class="fw-err">{err}</p>{/if}
    <div class="fw-list">
      {#each list as c (c.id)}
        <button type="button" class="fw-row" disabled={!!busy} onclick={() => pick(c)}>
          {#if c.kind === 'dm' && c.peer}<Avatar u={{ id: c.peer.id, name: c.peer.name ?? label(c), avatar_v: c.peer.avatar_v }} size={40} />
          {:else}<span class="fw-ph">{initials(label(c))}</span>{/if}
          <span class="fw-nm">{label(c)}</span>
          {#if busy === c.id}<small>…</small>{/if}
        </button>
      {:else}<p class="fw-empty">{wt('ch_none_found')}</p>{/each}
    </div>
  </div>
</div>

<style>
  .fw-wrap { position: fixed; inset: 0; z-index: 200; background: rgba(0,0,0,.5); display: grid; place-items: center; padding: 16px; }
  .fw-box { width: min(400px, 100%); max-height: min(560px, 86vh); display: flex; flex-direction: column; gap: 10px; padding: 16px; background: var(--card); color: var(--text); border: 1px solid var(--border); border-radius: 18px; box-shadow: 0 20px 50px rgba(0,0,0,.4); }
  .fw-head { display: flex; align-items: center; justify-content: space-between; font-size: 16px; }
  .fw-x { border: 0; background: none; color: var(--muted); cursor: pointer; font-size: 18px; display: grid; place-items: center; }
  .fw-search { display: flex; align-items: center; gap: 8px; padding: 0 12px; height: 40px; border-radius: 99px; background: var(--card-2); color: var(--muted); font-size: 16px; }
  .fw-search input { flex: 1; min-width: 0; border: 0; background: none; padding: 0; color: var(--text); font: inherit; font-size: 14px; outline: none; box-shadow: none; }
  .fw-list { overflow-y: auto; display: flex; flex-direction: column; gap: 1px; min-height: 120px; }
  .fw-row { display: flex; align-items: center; gap: 12px; padding: 7px 8px; border: 0; background: none; color: inherit; font: inherit; text-align: left; border-radius: 12px; cursor: pointer; }
  .fw-row:hover { background: var(--card-2); }
  .fw-ph { width: 40px; height: 40px; border-radius: 50%; display: grid; place-items: center; background: var(--grad); color: #fff; font-weight: 700; font-size: 14px; flex: none; }
  .fw-nm { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-weight: 600; }
  .fw-err { color: #ef4444; font-size: 13px; margin: 0; }
  .fw-empty { color: var(--muted); text-align: center; font-size: 13px; }
</style>
