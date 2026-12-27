<script lang="ts">
  // Папки чатов (как в Telegram): список своих папок с порядком, создание и правка — типы чатов, выбранные чаты, исключения.
  import { untrack } from 'svelte';
  import { api } from '../lib/api';
  import { app } from '../lib/state.svelte';
  import { wt } from '../lib/w18n';
  import Icon from '../components/Icon.svelte';
  let { folders, channels, start = null, onclose, ondone }: { folders: any[]; channels: any[]; start?: any; onclose: () => void; ondone: () => void } = $props();
  type Draft = { id?: number; name: string; kinds: string[]; channels: string[]; exclude_muted: boolean; exclude_read: boolean };
  const blank = (): Draft => ({ name: '', kinds: [], channels: [], exclude_muted: false, exclude_read: false });
  // начальное состояние — копия на момент открытия
  let edit: Draft | null = $state(untrack(() => (start ? { ...start, kinds: [...start.kinds], channels: [...start.channels] } : null)));
  let list = $state(untrack(() => [...folders])), busy = $state(false), err = $state(''), find = $state('');
  const KINDS: [string, string][] = [['dm', 'ch_k_dm'], ['group', 'ch_k_group'], ['channel', 'ch_k_channel'], ['company', 'ch_k_company']];
  const PRESETS: { key: string; d: () => Draft }[] = [
    { key: 'ch_f_personal', d: () => ({ ...blank(), name: wt('ch_f_personal'), kinds: ['dm'] }) },
    { key: 'ch_f_groups', d: () => ({ ...blank(), name: wt('ch_f_groups'), kinds: ['group', 'company'] }) },
    { key: 'ch_f_unread', d: () => ({ ...blank(), name: wt('ch_f_unread'), kinds: ['dm', 'group', 'channel', 'company'], exclude_read: true }) }
  ];
  const label = (c: any) => (app.lang === 'uz' ? c.name_uz : c.name_ru) || c.name_ru;
  const pick = $derived(channels.filter((c) => !c.archived && label(c).toLowerCase().includes(find.trim().toLowerCase())));
  async function run(fn: () => Promise<unknown>) {
    busy = true; err = '';
    try { await fn(); ondone(); list = (await api.get('/api/chat/folders')).folders; return true; }
    catch { err = wt('ch_err'); return false; } finally { busy = false; }
  }
  async function save() {
    if (!edit) return;
    const d = edit;
    if (await run(() => (d.id ? api.put(`/api/chat/folders/${d.id}`, d) : api.post('/api/chat/folders', d)))) edit = null;
  }
  const del = (f: any) => run(() => api.del(`/api/chat/folders/${f.id}`));
  function move(i: number, d: number) {
    const j = i + d; if (j < 0 || j >= list.length) return;
    const next = [...list]; [next[i], next[j]] = [next[j], next[i]]; list = next;
    void run(() => api.put('/api/chat/folders-order', { ids: next.map((f) => f.id) }));
  }
  const toggle = (arr: string[], v: string) => (arr.includes(v) ? arr.filter((x) => x !== v) : [...arr, v]);
</script>

<svelte:window onkeydown={(e) => { if (e.key === 'Escape') onclose(); }} />
<div class="fe-back" role="presentation" onclick={(e) => { if (e.target === e.currentTarget) onclose(); }}>
  <div class="fe" role="dialog" aria-modal="true" aria-label={wt('ch_folders')}>
    {#if !edit}
      <header><h3>{wt('ch_folders')}</h3><button type="button" class="ch-ib" aria-label={wt('ch_close')} onclick={onclose}><Icon name="close" /></button></header>
      <p class="fe-hint">{wt('ch_folders_hint')}</p>
      {#each list as f, i (f.id)}
        <div class="fe-row">
          <button type="button" class="fe-name" onclick={() => (edit = { ...f, kinds: [...f.kinds], channels: [...f.channels] })}><b>{f.name}</b><small>{wt('ch_f_chats', { n: channels.filter((c) => f.channels.includes(c.id)).length })}{f.kinds.length ? ` · ${f.kinds.map((k: string) => wt(KINDS.find((x) => x[0] === k)?.[1] ?? k)).join(', ')}` : ''}</small></button>
          <button type="button" class="ch-ib" aria-label={wt('ch_up')} disabled={busy || i === 0} onclick={() => move(i, -1)}>↑</button>
          <button type="button" class="ch-ib" aria-label={wt('ch_down')} disabled={busy || i === list.length - 1} onclick={() => move(i, 1)}>↓</button>
          <button type="button" class="ch-ib" aria-label={wt('ch_delete')} disabled={busy} onclick={() => del(f)}><Icon name="close" /></button>
        </div>
      {/each}
      {#if list.length < 10}
        <button type="button" class="btn grad fe-new" onclick={() => (edit = blank())}>+ {wt('ch_folder_new')}</button>
        <div class="fe-presets">{#each PRESETS.filter((p) => !list.some((f) => f.name === wt(p.key))) as p}<button type="button" class="btn sm" disabled={busy} onclick={() => run(() => api.post('/api/chat/folders', p.d()))}>+ {wt(p.key)}</button>{/each}</div>
      {/if}
    {:else}
      <header><button type="button" class="ch-ib" aria-label={wt('ch_back')} onclick={() => (edit = null)}><Icon name="back" /></button><h3>{edit.id ? wt('ch_folder_edit') : wt('ch_folder_new')}</h3></header>
      <label class="f">{wt('ch_folder_name')}<input bind:value={edit.name} maxlength="24" /></label>
      <h4>{wt('ch_folder_types')}</h4>
      <div class="fe-kinds">{#each KINDS as [k, key]}<label class="fe-chk"><input type="checkbox" checked={edit.kinds.includes(k)} onchange={() => (edit!.kinds = toggle(edit!.kinds, k))} />{wt(key)}</label>{/each}</div>
      <label class="fe-chk"><input type="checkbox" bind:checked={edit.exclude_muted} />{wt('ch_f_no_muted')}</label>
      <label class="fe-chk"><input type="checkbox" bind:checked={edit.exclude_read} />{wt('ch_f_no_read')}</label>
      <h4>{wt('ch_folder_chats')} · {edit.channels.length}</h4>
      <input class="fe-find" bind:value={find} placeholder={wt('ch_list_search')} />
      <div class="fe-list">{#each pick as c (c.id)}<label class="fe-chk"><input type="checkbox" checked={edit.channels.includes(c.id)} onchange={() => (edit!.channels = toggle(edit!.channels, c.id))} />{label(c)}</label>{/each}</div>
      <div class="fe-acts">
        <button type="button" class="btn sm" onclick={() => (edit = null)}>{wt('ch_back')}</button>
        <button type="button" class="btn sm grad" disabled={busy || !edit.name.trim() || (!edit.kinds.length && !edit.channels.length)} onclick={save}>{wt('ch_save')}</button>
      </div>
    {/if}
    {#if err}<p class="fe-err" role="alert">{err}</p>{/if}
  </div>
</div>

<style>
  .fe-back { position: fixed; inset: 0; z-index: 90; background: rgba(0,0,0,.45); display: grid; place-items: center; padding: 16px; }
  .fe { width: min(440px, 100%); max-height: min(640px, 92vh); overflow-y: auto; background: var(--card); color: var(--text); border: 1px solid var(--border); border-radius: 16px; padding: 14px 18px 16px; box-shadow: 0 20px 50px rgba(0,0,0,.4); display: flex; flex-direction: column; gap: 8px; }
  header { display: flex; align-items: center; gap: 8px; }
  header h3 { flex: 1; margin: 0; font-size: 17px; }
  h4 { margin: 8px 0 0; font-size: 12.5px; color: var(--muted); font-weight: 600; }
  .fe-hint { margin: 0; font-size: 13px; color: var(--muted); }
  .fe-row { display: flex; align-items: center; gap: 2px; border: 1px solid var(--border); border-radius: 12px; padding: 4px 4px 4px 0; }
  .fe-name { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 2px; border: 0; background: none; color: inherit; font: inherit; text-align: left; padding: 6px 12px; cursor: pointer; }
  .fe-name small { color: var(--muted); font-size: 12px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .fe-new { margin-top: 6px; }
  .fe-presets { display: flex; gap: 6px; flex-wrap: wrap; }
  .fe-kinds { display: grid; grid-template-columns: 1fr 1fr; gap: 2px 10px; }
  .fe-chk { display: flex; align-items: center; gap: 10px; font-size: 14px; padding: 5px 0; cursor: pointer; }
  .fe-chk input { width: 17px; height: 17px; accent-color: var(--accent); }
  .fe-find { font-size: 13px; }
  .fe-list { max-height: 220px; overflow-y: auto; border: 1px solid var(--border); border-radius: 10px; padding: 4px 10px; }
  .fe-acts { display: flex; justify-content: flex-end; gap: 8px; margin-top: 6px; }
  .fe-err { color: #e5484d; font-size: 13px; margin: 0; }
</style>
