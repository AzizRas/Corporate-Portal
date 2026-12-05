<script lang="ts">
  import { api } from '../lib/api';
  import { app } from '../lib/state.svelte';
  import { wt } from '../lib/w18n';
  import Modal from '../components/Modal.svelte';
  import Avatar from '../components/Avatar.svelte';
  import Icon from '../components/Icon.svelte';
  import { presenceText } from '../lib/presence';

  let { chan, people, onclose, onchange, onmedia }: { chan: any; people: any[]; onclose: () => void; onchange: (leave?: boolean) => void; onmedia?: (type: string) => void } = $props();
  let data: any = $state(null), err = $state(''), find = $state(''), adding = $state(false), picked: number[] = $state([]), name = $state(''), busy = $state(false);
  let view = $state<'info' | 'settings'>('info'), searchOpen = $state(false), moreOpen = $state(false);
  const mine = $derived(chan.role as string | undefined);
  const canManage = $derived(mine === 'owner' || mine === 'admin');
  const isGroup = $derived(chan.kind === 'group' || chan.kind === 'channel');
  const load = async () => { data = await api.get(`/api/chat/${encodeURIComponent(chan.id)}/members`); };
  load();
  const run = async (fn: () => Promise<any>, leave = false) => { busy = true; err = ''; try { await fn(); await load(); await onchange(leave); if (leave) onclose(); } catch { err = wt('ch_err'); } finally { busy = false; } };
  const ids = $derived(new Set<number>((data?.members ?? []).map((m: any) => m.id)));
  const candidates = $derived(people.filter((p) => !ids.has(p.id) && p.id !== app.user!.id && (!find || p.name.toLowerCase().includes(find.toLowerCase()))).slice(0, 40));
  const roleL = (r: string) => wt(`ch_role_${r}`);
  const enc = $derived(encodeURIComponent(chan.id));
  const presenceLabel = (m: any) => m?.online ? wt('ch_online') : presenceText(m?.last_active_at, !!m?.recently, app.lang);
  const media = $derived([
    ['▧', 'ch_photos', Number(data?.media?.photos ?? 0), 'photo'], ['▷', 'ch_videos', Number(data?.media?.videos ?? 0), 'video'],
    ['▤', 'ch_files', Number(data?.media?.files ?? 0), 'file'], ['◉', 'ch_voices', Number(data?.media?.voice ?? 0), 'voice'],
    ['♫', 'ch_audio', Number(data?.media?.audio ?? 0), 'audio'], ['↗', 'ch_links', Number(data?.media?.links ?? 0), 'link'],
    ['☻', 'ch_stickers', Number(data?.media?.stickers ?? 0), ''],
  ].filter((x) => (x[2] as number) > 0));
  const rename = () => run(() => api.patch(`/api/chat/${enc}`, { name }));
  const toggleMute = () => run(() => api.put(`/api/chat/${enc}/mute`, { muted: !chan.muted }));
  const toggleArchive = () => run(() => api.post(`/api/chat/${enc}/archive`, { archived: !chan.archived }));
  $effect(() => { name = chan.name_ru; });
</script>

<Modal onclose={onclose} wide={isGroup}>
  {#if !data}<div class="group-loading"><span class="spin"></span></div>
  {:else if isGroup}
    {#if view === 'info'}
      <section class="group-info">
        <header class="group-top">
          <button class="group-close" aria-label={wt('ch_close')} onclick={onclose}>×</button>
          <div class="group-avatar">♧</div>
          <h2>{chan.name_ru}</h2>
          <p class="muted">{chan.kind === 'channel' ? wt('ch_subscribers_n', { n: data.count }) : `${wt('ch_members_n', { n: data.count })} · ${wt('ch_online_n', { n: data.online })}`}</p>
          {#if data.about}<p class="group-about">{data.about}</p>{/if}
        </header>

        <div class="group-quick-actions">
          <button class="group-action" disabled={busy} onclick={toggleMute}><Icon name={chan.muted ? 'bell' : 'mute'} inline /><small>{chan.muted ? wt('ch_unmute') : wt('ch_mute')}</small></button>
          {#if canManage}<button class="group-action" onclick={() => { view = 'settings'; moreOpen = false; }}><span>⚙</span><small>{wt('ch_manage')}</small></button>{/if}
          <button class="group-action" disabled={busy} onclick={() => run(() => api.post(`/api/chat/${enc}/leave`), true)}><span>↪</span><small>{wt('ch_leave')}</small></button>
          <button class="group-action" aria-expanded={moreOpen} onclick={() => moreOpen = !moreOpen}><span>•••</span><small>{wt('ch_more')}</small></button>
        </div>
        {#if moreOpen}<div class="group-more"><button class="btn sm" disabled={busy || !(mine === 'owner' || app.user!.roles.includes('admin'))} onclick={toggleArchive}>{chan.archived ? wt('ch_unarchive') : wt('ch_archive_do')}</button></div>{/if}

        <section class="group-media">
          {#if media.length}
            {#each media as item (item[1])}
              {#if item[3] && onmedia}<button type="button" class="media-row media-open" onclick={() => onmedia(item[3] as string)}><span class="media-icon">{item[0]}</span><span>{wt(item[1] as string)}</span><b>{item[2]}</b></button>
              {:else}<div class="media-row"><span class="media-icon">{item[0]}</span><span>{wt(item[1] as string)}</span><b>{item[2]}</b></div>{/if}
            {/each}
          {:else}<p class="muted small">{wt('ch_media_empty')}</p>{/if}
        </section>

        <section class="group-members">
          <div class="members-head">
            <span class="members-icon">♧</span><b>{wt('ch_members_n', { n: data.count })}</b>
            <button class="icon-action" aria-label={wt('ch_search')} onclick={() => searchOpen = !searchOpen}>⌕</button>
            {#if canManage && !chan.archived}<button class="icon-action" aria-label={wt('ch_add')} onclick={() => { adding = !adding; searchOpen = adding; picked = []; }}>＋</button>{/if}
          </div>
          {#if searchOpen}<input class="member-search" type="search" placeholder={wt('ch_search_ppl')} bind:value={find} />{/if}
          <div class="mi-list">
            {#each data.members.filter((m: any) => !find || m.name.toLowerCase().includes(find.toLowerCase())) as m (m.id)}
              <div class="mi-row">
                <a class="member-profile-link" href={`#/people/${m.id}?tab=profile`}>
                  <Avatar u={{ ...m, bday: false }} size={42} />
                  <span class="member-main"><b>{m.name}</b><span class="member-presence" class:online={m.online}>{presenceLabel(m)}</span></span>
                </a>
                {#if m.role !== 'member'}<span class="role-tag">{roleL(m.role)}</span>{/if}
                {#if mine === 'owner' && m.role !== 'owner'}<button class="member-manage" disabled={busy} title={m.role === 'admin' ? wt('ch_make_member') : wt('ch_make_admin')} onclick={() => run(() => api.post(`/api/chat/${enc}/role`, { user_id: m.id, role: m.role === 'admin' ? 'member' : 'admin' }))}>{m.role === 'admin' ? '−' : '⋮'}</button>{/if}
                {#if canManage && m.role !== 'owner' && m.id !== app.user!.id && !(m.role === 'admin' && mine !== 'owner')}<button class="member-remove" disabled={busy} title={wt('ch_remove')} onclick={() => run(() => api.del(`/api/chat/${enc}/members/${m.id}`))}>×</button>{/if}
              </div>
            {/each}
          </div>
          {#if adding && canManage && !chan.archived}
            <div class="add-members">
              <h3>{wt('ch_add')}</h3>
              <div class="mi-list add-list">{#each candidates as p (p.id)}
                <button class="mi-row mi-pick" class:on={picked.includes(p.id)} onclick={() => picked = picked.includes(p.id) ? picked.filter((x) => x !== p.id) : [...picked, p.id]}>
                  <Avatar u={{ ...p, bday: false }} size={34} /><span class="member-main"><b>{p.name}</b><span class="muted xs">{p.position}</span></span><span>{picked.includes(p.id) ? '✓' : ''}</span>
                </button>
              {/each}</div>
              <button class="btn grad sm" disabled={busy || !picked.length} onclick={() => run(async () => { await api.post(`/api/chat/${enc}/members`, { user_ids: picked }); picked = []; adding = false; })}>{wt('ch_do_add')} ({picked.length})</button>
            </div>
          {/if}
        </section>
      </section>
    {:else}
      <section class="group-settings">
        <div class="settings-heading"><button class="btn sm" onclick={() => view = 'info'}>← {wt('ch_back')}</button><h2>{wt('ch_manage')}</h2><button class="group-close inline" aria-label={wt('ch_close')} onclick={onclose}>×</button></div>
        <div class="setting-block">
          <label class="f">{wt('ch_name')}<input bind:value={name} maxlength="60" /></label>
          <button class="btn grad" disabled={busy || !name.trim() || name === chan.name_ru} onclick={rename}>{wt('ch_save')}</button>
        </div>
        <div class="setting-row"><span>◉</span><div><b>{wt('ch_group_type')}</b><small>{wt('ch_private')} · {wt('ch_invite_only')}</small></div><strong>{wt('ch_private')}</strong></div>
        <h3 class="settings-section-title">{wt('ch_permissions')}</h3>
        <div class="setting-row"><span>✓</span><div><b>{wt('ch_perm_send')}</b><small>{wt('ch_everyone')}</small></div><strong class="perm-on">✓</strong></div>
        <div class="setting-row"><span>＋</span><div><b>{wt('ch_perm_add')}</b><small>{wt('ch_admins_only')}</small></div><strong><Icon name="lock" inline /></strong></div>
        <div class="setting-row"><span>⌑</span><div><b>{wt('ch_perm_pin')}</b><small>{wt('ch_admins_only')}</small></div><strong><Icon name="lock" inline /></strong></div>
        <div class="setting-row"><span>✎</span><div><b>{wt('ch_perm_info')}</b><small>{wt('ch_admins_only')}</small></div><strong><Icon name="lock" inline /></strong></div>
        <div class="settings-links">
          <button onclick={() => view = 'info'}><span>♙</span><b>{wt('ch_admins')}</b><em>{data.members.filter((m: any) => m.role === 'owner' || m.role === 'admin').length}</em></button>
          <button onclick={() => view = 'info'}><span>♧</span><b>{wt('ch_members')}</b><em>{data.count}</em></button>
        </div>
        {#if mine === 'owner' || app.user!.roles.includes('admin')}<button class="btn" disabled={busy} onclick={toggleArchive}>{chan.archived ? wt('ch_unarchive') : wt('ch_archive_do')}</button>{/if}
      </section>
    {/if}
  {:else if data.virtual}
    <div class="stack"><h2>{chan.kind === 'dm' ? chan.name_ru : (app.lang === 'uz' && chan.name_uz ? chan.name_uz : chan.name_ru)}</h2><p class="muted">{wt('ch_members_n', { n: data.count })}</p><p class="muted small">{wt('ch_virtual')}</p><div class="row u-455f8cc">{#if onmedia}<button class="btn" onclick={() => onmedia('photo')}>{wt('ch_media_title')}</button>{/if}<button class="btn" onclick={onclose}>{wt('ch_close')}</button></div></div>
  {:else}
    <div class="stack">
      <h2>{chan.name_ru}</h2>
      <p class="muted small">{wt('ch_dm_info')}</p>
      <p class="muted small">{presenceLabel(data.members.find((m: any) => m.id !== app.user?.id) ?? {})}</p>
      <div class="mi-list">{#each data.members as m (m.id)}
        <div class="mi-row"><Avatar u={{ ...m, bday: false }} size={38} /><span class="member-main">{#if m.id !== app.user?.id}<a href={`#/people/${m.id}?tab=profile`}><b>{m.name}</b></a>{:else}<b>{m.name}</b>{/if}<span class="muted xs">{m.position}</span><span class="member-presence" class:online={m.online}>{presenceLabel(m)}</span></span></div>
      {/each}</div>
      <div class="row u-455f8cc">{#if onmedia}<button class="btn" onclick={() => onmedia('photo')}>{wt('ch_media_title')}</button>{/if}<button class="btn" onclick={onclose}>{wt('ch_close')}</button></div>
    </div>
  {/if}
  {#if err}<div class="alert group-error">{err}</div>{/if}
</Modal>

<style>
  .group-info { margin: -26px; color: var(--text); }
  .group-top { position: relative; display: grid; justify-items: center; padding: 28px 24px 18px; background: var(--card-2); text-align: center; border-radius: 16px 16px 0 0; }
  .group-top h2 { margin: 12px 0 2px; font-size: 22px; }
  .group-top p { margin: 0; }
  .group-about { margin-top: 8px !important; font-size: 14px; white-space: pre-wrap; max-width: 420px; }
  .group-avatar { width: 76px; height: 76px; display: grid; place-items: center; border-radius: 50%; color: white; font-size: 34px; font-weight: 700; background: linear-gradient(145deg, #537fe2, #28469a); }
  .group-close { position: absolute; right: 14px; top: 12px; width: 36px; height: 36px; border: 0; border-radius: 50%; color: var(--muted); background: transparent; font-size: 28px; cursor: pointer; }
  .group-close:hover, .icon-action:hover { background: var(--card); color: var(--text); }
  .group-quick-actions { display: flex; justify-content: center; gap: 10px; padding: 2px 20px 18px; background: var(--card-2); }
  .group-action { width: min(120px, 25%); min-height: 64px; display: grid; align-content: center; justify-items: center; gap: 5px; border: 0; border-radius: 12px; background: var(--card); color: inherit; cursor: pointer; }
  .group-action span { font-size: 20px; }
  .group-action small { font-size: 12px; }
  .group-more { display: flex; justify-content: flex-end; padding: 10px 20px; border-bottom: 8px solid var(--card-2); }
  .group-media { padding: 10px 22px 14px; border-bottom: 8px solid var(--card-2); }
  .media-row { display: grid; grid-template-columns: 36px 1fr auto; align-items: center; gap: 10px; padding: 8px 2px; }
  .media-icon, .members-icon { color: var(--muted); font-size: 22px; text-align: center; }
  .media-row b { color: var(--muted); font-weight: 500; }
  .media-open { width: 100%; border: 0; background: none; color: inherit; font: inherit; text-align: left; cursor: pointer; border-radius: 10px; }
  .media-open:hover { background: var(--card-2); }
  .group-media p { margin: 4px 0; }
  .members-head { display: flex; align-items: center; gap: 12px; padding: 14px 22px; }
  .members-head b { text-transform: uppercase; font-size: 13px; letter-spacing: .02em; flex: 1; }
  .icon-action { width: 36px; height: 36px; border: 0; border-radius: 50%; background: transparent; color: var(--muted); font-size: 25px; cursor: pointer; }
  .member-search { margin: 0 20px 10px; width: calc(100% - 40px); }
  .mi-list { display: flex; flex-direction: column; gap: 2px; max-height: 38vh; overflow-y: auto; padding: 0 20px 16px; }
  .mi-row { display: flex; align-items: center; gap: 12px; min-height: 56px; padding: 6px; border-radius: 12px; flex-wrap: wrap; }
  .member-profile-link { display:flex; align-items:center; gap:12px; flex:1; min-width:0; color:inherit; text-decoration:none; border-radius:10px; }
  .member-profile-link:hover .member-main b { color:var(--accent); }
  .member-main { flex: 1; min-width: 100px; display: flex; flex-direction: column; gap: 3px; }
  .member-presence { color: var(--muted); font-size: 12px; }
  .member-presence.online { color: #10b981; }
  .role-tag { color: var(--accent); font-size: 12px; }
  .member-manage, .member-remove { border: 0; border-radius: 50%; width: 30px; height: 30px; background: transparent; color: var(--muted); cursor: pointer; font-size: 20px; }
  .member-remove { color: var(--bad); }
  .mi-pick { width: 100%; border: 0; background: transparent; color: inherit; cursor: pointer; text-align: left; }
  .mi-pick:hover, .mi-pick.on { background: var(--card-2); }
  .add-members { padding: 8px 20px 20px; }
  .add-members h3 { margin: 0 0 10px; font-size: 15px; }
  .add-list { max-height: 28vh; padding: 0 0 10px; }
  .group-settings { display: flex; flex-direction: column; gap: 10px; }
  .settings-heading { display: flex; align-items: center; gap: 12px; }
  .settings-heading h2 { margin: 0; flex: 1; }
  .group-close.inline { position: static; flex: none; }
  .setting-block { display: flex; align-items: end; gap: 10px; padding: 14px; border-radius: 14px; background: var(--card-2); }
  .setting-block .f { flex: 1; }
  .setting-row { display: flex; align-items: center; gap: 14px; padding: 13px 14px; border-radius: 12px; background: var(--card-2); }
  .setting-row > span { width: 24px; color: var(--muted); font-size: 20px; text-align: center; }
  .setting-row div { flex: 1; display: flex; flex-direction: column; gap: 3px; }
  .setting-row small { color: var(--muted); }
  .setting-row strong { color: var(--muted); font-size: 13px; }
  .setting-row .perm-on { color: var(--good); }
  .settings-section-title { margin: 14px 0 2px; font-size: 13px; text-transform: uppercase; color: var(--muted); letter-spacing: .04em; }
  .settings-links { overflow: hidden; margin: 8px 0; border-radius: 14px; background: var(--card-2); }
  .settings-links button { display: flex; align-items: center; gap: 12px; width: 100%; padding: 14px; border: 0; border-bottom: 1px solid var(--border); background: transparent; color: inherit; text-align: left; cursor: pointer; }
  .settings-links button:last-child { border-bottom: 0; }
  .settings-links span { color: var(--muted); font-size: 20px; }
  .settings-links b { flex: 1; font-weight: 500; }
  .settings-links em { color: var(--muted); font-style: normal; }
  .group-loading { display: grid; place-items: center; min-height: 160px; }
  .group-error { position: sticky; bottom: 0; }
  @media (max-width: 600px) { .group-info { margin: -26px; } .group-action { width: 25%; } .group-quick-actions { gap: 6px; padding-inline: 12px; } }
</style>
