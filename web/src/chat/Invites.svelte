<script lang="ts">
  // Пригласительные ссылки группы или канала и заявки на вступление (для администраторов), как в Telegram.
  import { api } from '../lib/api';
  import { app } from '../lib/state.svelte';
  import { wt } from '../lib/w18n';
  import { fmtDate, fmtTime } from '../lib/format';
  import Avatar from '../components/Avatar.svelte';
  import Icon from '../components/Icon.svelte';
  let { chan, onchange }: { chan: any; onchange?: () => void } = $props();
  let data: any = $state(null), err = $state(''), busy = $state(false), copied = $state('');
  let approval = $state(false), ttl = $state(0), limit = $state(0), title = $state(''), creating = $state(false);
  const enc = $derived(encodeURIComponent(chan.id));
  const url = (code: string) => `${location.origin}/#/chat/join/${code}`;
  async function load() { try { data = await api.get(`/api/chat/${enc}/invites`); } catch { err = wt('ch_err'); } }
  void load();
  async function run(fn: () => Promise<unknown>) {
    busy = true; err = '';
    try { await fn(); await load(); onchange?.(); } catch { err = wt('ch_err'); } finally { busy = false; }
  }
  async function copy(code: string) {
    try { await navigator.clipboard.writeText(url(code)); copied = code; setTimeout(() => (copied = ''), 1500); } catch { err = wt('ch_err'); }
  }
  const create = () => run(async () => {
    const r = await api.post(`/api/chat/${enc}/invites`, { approval, expires_in: ttl, usage_limit: limit, title });
    creating = false; title = ''; await copy(r.code);
  });
  const revoke = (code: string) => run(() => api.del(`/api/chat/invites/${encodeURIComponent(code)}`));
  const decide = (id: number, approve: boolean) => run(() => api.post(`/api/chat/${enc}/requests/${id}`, { approve }));
  const TTL: [number, string][] = [[0, 'ch_never'], [3600, 'ch_ttl_1h'], [86400, 'ch_ttl_1d'], [604800, 'ch_ttl_7d'], [2592000, 'ch_ttl_30d']];
  const LIMITS = [0, 1, 10, 50, 100];
  function status(i: any) {
    if (i.revoked) return wt('ch_invite_revoked');
    if (!i.active) return wt('ch_invite_expired');
    const parts = [wt('ch_invite_uses', { n: i.uses }) + (i.usage_limit ? ` / ${i.usage_limit}` : '')];
    if (i.expires_at) parts.push(wt('ch_invite_until', { t: `${fmtDate(i.expires_at)} ${fmtTime(i.expires_at)}` }));
    if (i.approval) parts.push(wt('ch_invite_by_request'));
    return parts.join(' · ');
  }
</script>

{#if !data}<div class="iv-load"><span class="spin"></span></div>
{:else}
  {#if data.requests.length}
    <h4>{wt('ch_requests_n', { n: data.requests.length })}</h4>
    <div class="iv-sec">
      {#each data.requests as r (r.id)}
        <div class="iv-row">
          <Avatar u={{ ...r, bday: false }} size={38} />
          <span class="iv-txt"><b>{r.name}</b><small>{r.position ?? ''} · {fmtDate(r.created_at)}</small></span>
          <button type="button" class="btn sm grad" disabled={busy} onclick={() => decide(r.id, true)}>{wt('ch_approve')}</button>
          <button type="button" class="btn sm" disabled={busy} onclick={() => decide(r.id, false)}>{wt('ch_decline')}</button>
        </div>
      {/each}
    </div>
  {/if}

  <p class="iv-note">{chan.kind === 'channel' ? wt('ch_invite_hint_channel') : wt('ch_invite_hint')}</p>
  {#if creating}
    <div class="iv-sec iv-form">
      <label class="f">{wt('ch_invite_name')}<input bind:value={title} maxlength="40" placeholder={wt('ch_invite_name_ph')} /></label>
      <label class="iv-row"><span class="iv-txt"><b>{wt('ch_invite_approval')}</b><small>{wt('ch_invite_approval_hint')}</small></span><input type="checkbox" class="iv-sw" bind:checked={approval} /></label>
      <label class="iv-row"><span class="iv-txt"><b>{wt('ch_invite_ttl')}</b></span><select bind:value={ttl}>{#each TTL as [v, k] (v)}<option value={v}>{wt(k)}</option>{/each}</select></label>
      <label class="iv-row"><span class="iv-txt"><b>{wt('ch_invite_limit')}</b></span><select bind:value={limit}>{#each LIMITS as v (v)}<option value={v}>{v ? v : wt('ch_unlimited')}</option>{/each}</select></label>
      <div class="iv-btns"><button type="button" class="btn" onclick={() => (creating = false)}>{wt('ch_cancel')}</button><button type="button" class="btn grad" disabled={busy || chan.archived} onclick={create}>{wt('ch_invite_create')}</button></div>
    </div>
  {:else}
    <button type="button" class="iv-new" disabled={chan.archived} onclick={() => (creating = true)}><Icon name="link" />{wt('ch_invite_new')}</button>
  {/if}

  {#if data.invites.length}
    <div class="iv-sec">
      {#each data.invites as i (i.code)}
        <div class="iv-row" class:off={!i.active}>
          <span class="iv-ic"><Icon name="link" /></span>
          <span class="iv-txt"><b>{i.title || url(i.code).replace(/^https?:\/\//, '')}</b><small>{status(i)}</small></span>
          {#if i.active}
            <button type="button" class="ch-ib" title={wt('ch_copy_link')} aria-label={wt('ch_copy_link')} onclick={() => copy(i.code)}>{#if copied === i.code}<Icon name="check" />{:else}<Icon name="copy" />{/if}</button>
            <button type="button" class="ch-ib danger" title={wt('ch_invite_revoke')} aria-label={wt('ch_invite_revoke')} disabled={busy} onclick={() => revoke(i.code)}><Icon name="close" /></button>
          {/if}
        </div>
      {/each}
    </div>
  {/if}
  {#if copied}<p class="iv-ok" role="status">{wt('ch_link_copied')}</p>{/if}
  {#if err}<div class="alert">{err}</div>{/if}
{/if}

<style>
  .iv-load { display: grid; place-items: center; padding: 40px; }
  h4 { margin: 6px 0 0; font-size: 13px; color: var(--muted); font-weight: 600; }
  .iv-sec { display: flex; flex-direction: column; background: var(--card-2); border-radius: 12px; padding: 4px; }
  .iv-form { padding: 10px; gap: 4px; }
  .iv-row { display: flex; align-items: center; gap: 12px; padding: 8px 10px; border-radius: 9px; min-width: 0; }
  .iv-row.off { opacity: .55; }
  .iv-txt { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 1px; }
  .iv-txt b { font-weight: 500; font-size: 14px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .iv-txt small { font-size: 12.5px; color: var(--muted); }
  .iv-ic { width: 36px; height: 36px; border-radius: 50%; display: grid; place-items: center; background: color-mix(in srgb, var(--accent) 18%, transparent); color: var(--accent); flex: none; }
  .iv-ic :global(svg), .iv-new :global(svg), .iv-row .ch-ib :global(svg) { width: 18px; height: 18px; stroke: currentColor; fill: none; stroke-width: 1.9; stroke-linecap: round; stroke-linejoin: round; }
  .ch-ib.danger { color: var(--bad); }
  .iv-row select { width: auto; font-size: 13px; padding: 4px 6px; }
  .iv-new { display: flex; align-items: center; gap: 12px; padding: 12px 14px; border: 0; border-radius: 12px; background: var(--card-2); color: var(--accent-ink, var(--accent)); font: inherit; font-weight: 600; font-size: 14.5px; cursor: pointer; text-align: left; }
  .iv-new:hover { background: color-mix(in srgb, var(--accent) 12%, var(--card-2)); }
  .iv-note { margin: 2px 0 0; font-size: 13px; color: var(--muted); }
  .iv-ok { margin: 0; font-size: 13px; color: var(--good); }
  .iv-btns { display: flex; gap: 8px; justify-content: flex-end; margin-top: 6px; }
  .iv-sw { appearance: none; width: 38px; height: 22px; border-radius: 11px; background: color-mix(in srgb, var(--muted) 45%, transparent); position: relative; cursor: pointer; flex: none; transition: background .15s; }
  .iv-sw::after { content: ''; position: absolute; top: 3px; left: 3px; width: 16px; height: 16px; border-radius: 50%; background: #fff; transition: transform .15s; }
  .iv-sw:checked { background: var(--accent); }
  .iv-sw:checked::after { transform: translateX(16px); }
</style>
