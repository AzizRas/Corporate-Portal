<script lang="ts">
  // Список чатов в духе Telegram: один ряд на чат (аватар, имя, время, превью последнего сообщения или черновик,
  // счётчики непрочитанного и упоминаний), сортировка по последней активности, поиск по чатам и людям.
  import { api } from '../lib/api';
  import { app, go } from '../lib/state.svelte';
  import { st } from '../lib/s18n';
  import { wt } from '../lib/w18n';
  import { notif } from '../lib/notify.svelte';
  import { initials } from '../lib/format';
  import Avatar from '../components/Avatar.svelte';
  import Icon from '../components/Icon.svelte';
  import { plainText } from './rich';

  let { channels, channel, people, drafts, onnew }: {
    channels: any[]; channel: string | null; people: any[]; drafts: Record<string, string>; onnew: () => void;
  } = $props();

  let q = $state(''), showArch = $state(false), opening = $state(0);
  const me = $derived(app.user?.id);
  const label = (c: any) => (app.lang === 'uz' ? c.name_uz : c.name_ru) || c.name_ru;
  const byId = $derived(new Map(people.map((p) => [p.id, p])));
  const ts = (c: any) => (c.last_at ? new Date(c.last_at).getTime() : 0);
  // по последней активности; чаты без сообщений — в конце, в прежнем порядке
  const sorted = $derived([...channels].filter((c) => !c.archived).sort((a, b) => ts(b) - ts(a)));
  const arch = $derived(channels.filter((c) => c.archived).sort((a, b) => ts(b) - ts(a)));
  const needle = $derived(q.trim().toLowerCase());
  const found = $derived(needle ? channels.filter((c) => label(c).toLowerCase().includes(needle)) : []);
  // люди, с которыми ещё нет личного чата, — можно начать переписку прямо из поиска
  const dmPeers = $derived(new Set(channels.filter((c) => c.kind === 'dm').map((c) => c.peer?.id)));
  const foundPeople = $derived(needle.length < 2 ? [] : people.filter((p) => p.id !== me && !dmPeers.has(p.id) && p.name.toLowerCase().includes(needle)).slice(0, 12));

  const dayKey = (d: Date) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Tashkent' }).format(d);
  function when(iso: string | null) {
    if (!iso) return '';
    const d = new Date(iso), now = new Date(), loc = app.lang === 'uz' ? 'uz' : 'ru';
    const opts = (o: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat(loc, { timeZone: 'Asia/Tashkent', ...o }).format(d);
    if (dayKey(d) === dayKey(now)) return opts({ hour: '2-digit', minute: '2-digit' });
    const days = (now.getTime() - d.getTime()) / 86_400_000;
    if (days < 6) return opts({ weekday: 'short' });
    if (d.getFullYear() === now.getFullYear()) return opts({ day: 'numeric', month: 'short' });
    return opts({ day: '2-digit', month: '2-digit', year: '2-digit' });
  }
  function who(c: any) {
    if (!c.last_user_id || c.last_kind === 'system') return '';
    if (c.last_user_id === me) return `${st('c_you')}: `;
    if (c.kind === 'dm') return '';
    const n = byId.get(c.last_user_id)?.name;
    return n ? `${n.split(/\s+/)[0]}: ` : '';
  }
  function preview(c: any) {
    const body = plainText(c.last_body ?? '').replace(/\s+/g, ' ').trim();
    switch (c.last_kind) {
      case 'photo': return body ? `${wt('ch_pv_photo')}, ${body}` : wt('ch_pv_photo');
      case 'file': return body || c.last_file || wt('ch_pv_file');
      case 'sticker': return wt('ch_pv_sticker');
      case 'voice': return wt('ch_pv_voice');
      case 'album': return body ? `${wt('ch_pv_album', { n: c.last_files })}, ${body}` : wt('ch_pv_album', { n: c.last_files });
      case 'video': return body ? `${wt('ch_pv_video')}, ${body}` : wt('ch_pv_video');
      case 'audio': return body || c.last_file || wt('ch_pv_audio');
      case 'system': return body || wt('ch_pv_event');
      case 'text': return body;
      default: return wt('ch_pv_empty');
    }
  }
  const unread = (id: string) => notif.chat[id]?.n ?? 0;
  const mentions = (id: string) => notif.chat[id]?.mentions ?? 0;
  const href = (c: any) => `#/chat/${encodeURIComponent(c.id)}`;

  async function startDm(p: any) {
    if (opening) return;
    opening = p.id;
    try { const r = await api.post('/api/chat/dm', { user_id: p.id }); q = ''; go(`/chat/${encodeURIComponent(r.channel)}`); }
    catch { /* человек недоступен — ряд просто не откроется */ }
    finally { opening = 0; }
  }
  function onKey(e: KeyboardEvent) { if (e.key === 'Escape') q = ''; }
</script>

{#snippet row(c: any)}
  {@const draft = c.id !== channel ? drafts[c.id]?.trim() : ''}
  <a class="cl-row" class:on={c.id === channel} href={href(c)} onclick={() => (q = '')}>
    <span class="cl-ava">
      {#if c.kind === 'dm' && c.peer}<Avatar u={{ id: c.peer.id, name: c.peer.name ?? label(c), avatar_v: c.peer.avatar_v }} size={46} />
      {:else if c.kind === 'group'}<span class="cl-ph" style:--h={(c.id.length * 47 + label(c).length * 13) % 360}>{initials(label(c))}</span>
      {:else}<span class="cl-ph chan"><Icon name={c.kind === 'company' ? 'megaphone' : c.kind === 'ext' ? 'link' : 'building'} inline /></span>{/if}
    </span>
    <span class="cl-col">
      <span class="cl-r1">
        {#if c.kind === 'group'}<Icon name="users" inline />{/if}
        <span class="cl-nm">{label(c)}</span>
        {#if c.muted}<span class="cl-mute" title={wt('ch_unmute')}><Icon name="mute" inline /></span>{/if}
        <time>{when(c.last_at)}</time>
      </span>
      <span class="cl-r2">
        {#if draft}<span class="cl-pv"><span class="cl-draft">{wt('ch_draft')}:</span> {draft}</span>
        {:else}<span class="cl-pv"><span class="cl-who">{who(c)}</span>{preview(c)}</span>{/if}
        {#if mentions(c.id)}<em class="cl-at" title={wt('ch_mentions')}>@</em>{/if}
        {#if unread(c.id)}<em class="cl-n" class:quiet={c.muted}>{unread(c.id) > 999 ? '999+' : unread(c.id)}</em>{/if}
      </span>
    </span>
  </a>
{/snippet}

<aside class="cl">
  <div class="cl-top">
    <label class="cl-search">
      <Icon name="search" inline />
      <input bind:value={q} placeholder={wt('ch_list_search')} onkeydown={onKey} aria-label={wt('ch_list_search')} />
      {#if q}<button type="button" class="cl-clear" aria-label={wt('ch_close')} onclick={() => (q = '')}><Icon name="close" inline /></button>{/if}
    </label>
    <button type="button" class="cl-new" title={wt('ch_new')} aria-label={wt('ch_new')} onclick={onnew}>+</button>
  </div>
  <div class="cl-scroll">
    {#if needle}
      {#if found.length}<h4>{wt('ch_found_chats')}</h4>{#each found as c (c.id)}{@render row(c)}{/each}{/if}
      {#if foundPeople.length}
        <h4>{wt('ch_found_people')}</h4>
        {#each foundPeople as p (p.id)}
          <button type="button" class="cl-row" disabled={opening === p.id} onclick={() => startDm(p)}>
            <span class="cl-ava"><Avatar u={{ id: p.id, name: p.name, avatar_v: p.avatar_v }} size={46} /></span>
            <span class="cl-col"><span class="cl-r1"><span class="cl-nm">{p.name}</span></span><span class="cl-r2"><span class="cl-pv">{p.position || p.status || ''}</span></span></span>
          </button>
        {/each}
      {/if}
      {#if !found.length && !foundPeople.length}<p class="cl-empty">{wt('ch_none_found')}</p>{/if}
    {:else}
      {#each sorted as c (c.id)}{@render row(c)}{:else}<p class="cl-empty">{wt('ch_no_chats')}</p>{/each}
      {#if arch.length}
        <button type="button" class="cl-arch" aria-expanded={showArch} onclick={() => (showArch = !showArch)}>
          <span class="cl-ph chan"><Icon name="archive" inline /></span><span>{wt('ch_archive')}</span><small>{arch.length}</small>
        </button>
        {#if showArch}{#each arch as c (c.id)}{@render row(c)}{/each}{/if}
      {/if}
    {/if}
  </div>
</aside>

<style>
  .cl { display: flex; flex-direction: column; min-height: 0; background: var(--card); border-radius: 18px; border: 1px solid var(--border); overflow: hidden; }
  .cl-top { display: flex; gap: 8px; align-items: center; padding: 10px 10px 8px; }
  .cl-search { flex: 1; display: flex; align-items: center; gap: 8px; padding: 0 12px; height: 40px; border-radius: 99px; background: var(--card-2); color: var(--muted); border: 1px solid transparent; }
  .cl-search:focus-within { border-color: var(--accent); background: var(--card); }
  .cl-search input { flex: 1; min-width: 0; border: 0; background: none; padding: 0; height: 100%; color: var(--text); font: inherit; font-size: 14px; outline: none; box-shadow: none; }
  .cl-clear { border: 0; background: none; color: var(--muted); cursor: pointer; display: grid; place-items: center; padding: 2px; }
  .cl-new { flex: none; width: 40px; height: 40px; border-radius: 50%; border: 0; background: var(--accent); color: #fff; font-size: 22px; line-height: 1; cursor: pointer; }
  .cl-scroll { flex: 1; overflow-y: auto; padding: 0 6px 8px; display: flex; flex-direction: column; gap: 1px; }
  h4 { margin: 10px 10px 4px; font-size: 12px; font-weight: 600; color: var(--muted); }
  .cl-row { display: flex; align-items: center; gap: 12px; padding: 7px 10px; border-radius: 12px; color: var(--text); text-decoration: none; border: 0; background: none; font: inherit; text-align: left; width: 100%; cursor: pointer; }
  .cl-row:hover { background: var(--card-2); text-decoration: none; }
  .cl-row.on { background: var(--accent); color: #fff; }
  .cl-row.on .cl-pv, .cl-row.on time, .cl-row.on .cl-who, .cl-row.on .cl-mute, .cl-row.on .cl-draft { color: inherit; opacity: .9; }
  .cl-row.on .cl-n, .cl-row.on .cl-at { background: #fff; color: var(--accent); }
  .cl-ava { flex: none; width: 46px; height: 46px; display: grid; place-items: center; }
  .cl-ph { width: 46px; height: 46px; border-radius: 50%; display: grid; place-items: center; color: #fff; font-weight: 700; font-size: 16px; background: linear-gradient(160deg, hsl(var(--h, 210) 70% 62%), hsl(var(--h, 210) 60% 48%)); }
  .cl-ph.chan { background: var(--grad); font-size: 20px; }
  .cl-r1 { font-size: 14px; }
  .cl-search { font-size: 16px; }
  .cl-mute { font-size: 13px; }
  .cl-col { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 3px; }
  .cl-r1, .cl-r2 { display: flex; align-items: center; gap: 5px; min-width: 0; }
  .cl-nm { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-weight: 600; font-size: 14.5px; }
  .cl-mute { color: var(--muted); display: inline-grid; }
  time { flex: none; font-size: 12px; color: var(--muted); }
  .cl-pv { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 13.5px; color: var(--muted); }
  .cl-who { color: var(--text); }
  .cl-draft { color: #e5484d; }
  em { flex: none; font-style: normal; min-width: 22px; height: 22px; padding: 0 7px; border-radius: 11px; display: grid; place-items: center; font-size: 12px; font-weight: 700; background: var(--accent); color: #fff; }
  em.quiet { background: color-mix(in srgb, var(--muted) 70%, transparent); }
  .cl-at { padding: 0; width: 22px; }
  .cl-arch { display: flex; align-items: center; gap: 12px; padding: 7px 10px; border: 0; background: none; color: var(--muted); font: inherit; font-weight: 600; cursor: pointer; border-radius: 12px; margin-top: 6px; }
  .cl-arch:hover { background: var(--card-2); }
  .cl-arch small { margin-left: auto; }
  .cl-empty { color: var(--muted); text-align: center; margin: 24px 8px; font-size: 13px; }
</style>
