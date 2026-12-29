<script lang="ts">
  // Сведения о чате, как в Telegram: карточка человека (личный чат или автор сообщения), группа и канал
  // (фото, описание, участники, медиа) с полными настройками, «Избранное» и общие каналы компании.
  import { esc } from '../lib/esc';
  import { dtf } from '../lib/dtf';
  import { roleShort } from '../ariza/core.svelte';
  import { untrack } from 'svelte';
  import { api, ApiError } from '../lib/api';
  import { app, go } from '../lib/state.svelte';
  import { fmtWeekday } from '../lib/format';
  import { wt } from '../lib/w18n';
  import { confirmBox } from '../lib/dialog.svelte';
  import { presenceText } from '../lib/presence';
  import Avatar from '../components/Avatar.svelte';
  import Icon from '../components/Icon.svelte';
  import { firstName, personName } from '../lib/deleted';
  import ChatAva from './ChatAva.svelte';
  import PhotoView from '../components/PhotoView.svelte';
  import Invites from './Invites.svelte';
  import { fitMenu } from '../lib/fit';
  import { menuLock } from '../lib/menu-lock';

  let { chan, people, userId = null, away = false, onclose, onchange, onmedia, onleave, onsource }: {
    chan: any; people: any[]; userId?: number | null; /** карточка открыта из списка, самого чата за ней нет: нужна кнопка «Написать» */ away?: boolean; onclose: () => void; onchange: (leave?: boolean) => void; onmedia?: (type: string) => void; onleave?: () => void; onsource?: (src: { key: string; label: string }) => void;
  } = $props();

  type View = 'info' | 'edit' | 'perms' | 'admins' | 'add' | 'user' | 'invites' | 'reactions' | 'subs';
  // чью карточку показываем: автора сообщения, собеседника в личном чате или участника из списка
  let who: number | null = $state(untrack(() => userId ?? (chan.kind === 'dm' ? chan.peer?.id ?? null : null)));
  let view = $state<View>(untrack(() => (who ? 'user' : 'info')));
  let data: any = $state(null), user: any = $state(null), err = $state(''), busy = $state(false), find = $state(''), picked: number[] = $state([]);
  let name = $state(''), about = $state(''), memberMenu: number | null = $state(null), fileIn: HTMLInputElement | undefined = $state();
  const enc = $derived(encodeURIComponent(chan.id));
  let photo: { src: string; name: string } | null = $state(null);   // фото человека или группы во весь экран
  const isRegion = $derived(chan.kind === 'region');
  /** Состав задают структура компании или роли в заявках: список только для просмотра. */
  const isVirtual = $derived(['region', 'company', 'dept', 'ext'].includes(chan.kind));
  let shownN = $state(60);
  const isRoom = $derived(chan.kind === 'group' || chan.kind === 'channel');
  const isChannel = $derived(chan.kind === 'channel');
  // собеседник удалён навсегда: карточки сотрудника нет, остаются только медиа переписки
  const gone = $derived(chan.kind === 'dm' && chan.peer?.id == null);
  const mine = $derived(chan.role as string | undefined);
  const admin = $derived(!!data?.can_manage);
  const canInfo = $derived(isRoom && (admin || (chan.kind === 'group' && !!data?.settings?.perms?.change_info)));
  const canAdd = $derived(isRoom && (admin || (chan.kind === 'group' && !!data?.settings?.perms?.add_members)));
  const label = (c: any) => (app.lang === 'uz' ? c.name_uz : c.name_ru) || c.name_ru;
  const presence = (m: any) => (m?.online ? wt('ch_online') : presenceText(m?.last_active_at, !!m?.recently, app.lang));

  // «Избранное», как в Telegram: «N чатов» и список, от кого сохранены сообщения
  let sources: any[] = $state([]);
  const srcDate = (iso: string) => {
    const d = new Date(iso), now = new Date(), loc = app.lang === 'uz' ? 'uz' : 'ru';
    const f = (o: Intl.DateTimeFormatOptions) => dtf(loc, { timeZone: 'Asia/Tashkent', ...o }).format(d);
    if (d.toDateString() === now.toDateString()) return f({ hour: '2-digit', minute: '2-digit' });
    if ((now.getTime() - d.getTime()) / 86_400_000 < 6) return fmtWeekday(iso);
    return f({ day: '2-digit', month: '2-digit', year: 'numeric' });
  };
  async function load() {
    err = '';
    try {
      data = await api.get(`/api/chat/${enc}/members?list=1`);
      // у общих каналов и «Избранного» счётчики медиа берём отдельно
      if (!data.media) data = { ...data, media: (await api.get(`/api/chat/${enc}/media-counts`)).media };
      if (who) user = await api.get(`/api/chat/user/${who}`);
      if (chan.kind === 'saved') sources = (await api.get(`/api/chat/${enc}/saved-sources`)).sources;
    } catch { err = wt('ch_err'); }
  }
  void load();
  $effect(() => { name = chan.name_ru; });
  $effect(() => { about = data?.about ?? ''; });

  async function run(fn: () => Promise<unknown>, after?: () => void) {
    busy = true; err = '';
    try { await fn(); await load(); onchange(); after?.(); }
    catch (e) { err = e instanceof ApiError && e.code === 'pin_limit' ? wt('ch_pin_limit') : wt('ch_err'); }
    finally { busy = false; }
  }
  // как в Telegram: «102 фото», «28 видео», «117 файлов», «1 аудиофайл», «122 ссылки», «3 голосовых сообщения»
  const media = $derived([
    ['image', 'photo', data?.media?.photos, 'photo'], ['video', 'video', data?.media?.videos, 'video'],
    ['file', 'file', data?.media?.files, 'file'], ['audio', 'audio', data?.media?.audio, 'audio'],
    ['link', 'link', data?.media?.links, 'link'], ['mic', 'voice', data?.media?.voice, 'voice']
  ].filter((x) => Number(x[2] ?? 0) > 0) as [string, string, number, string][]);
  const plural = new Intl.PluralRules('ru');
  const cnt = (k: string, n: number) => {
    const f = plural.select(n);
    return wt(`ch_n_${k}_${f === 'one' ? 'one' : f === 'few' ? 'few' : 'many'}`, { n });
  };
  // как в Telegram: кто в сети — сверху, дальше по времени последнего визита; владелец и админы среди своих не теряются
  const seenAt = (m: any) => (m.online ? Infinity : m.last_active_at ? new Date(m.last_active_at).getTime() : m.recently ? 1 : 0);
  const members = $derived((data?.members ?? []).filter((m: any) => !find || m.name.toLowerCase().includes(find.toLowerCase()))
    .map((m: any, i: number) => ({ m, i })).sort((a: any, b: any) => (isRegion ? 0 : seenAt(b.m) - seenAt(a.m)) || a.i - b.i).map((x: any) => x.m));
  const ids = $derived(new Set<number>((data?.members ?? []).map((m: any) => m.id)));
  const candidates = $derived(people.filter((p) => !ids.has(p.id) && p.id !== app.user!.id && (!find || p.name.toLowerCase().includes(find.toLowerCase()))).slice(0, 60));
  const PERMS: [string, string][] = [['send_messages', 'ch_perm_send'], ['send_media', 'ch_perm_media'], ['send_stickers', 'ch_perm_stickers'], ['send_polls', 'ch_perm_polls'],
    ['add_members', 'ch_perm_add'], ['pin_messages', 'ch_perm_pin'], ['change_info', 'ch_perm_info']];
  const SLOW: [number, string][] = [[0, 'ch_slow_off'], [10, '10 s'], [30, '30 s'], [60, '1 m'], [300, '5 m'], [900, '15 m'], [3600, '1 h']];
  const slowL = (v: string) => (v.startsWith('ch_') ? wt(v) : v.replace(' s', ` ${wt('ch_sec')}`).replace(' m', ` ${wt('ch_min')}`).replace(' h', ` ${wt('ch_hour')}`));

  const dirty = $derived(!!data && !!name.trim() && (name !== chan.name_ru || about !== (data.about ?? '')));
  const toggleMute = () => run(() => api.put(`/api/chat/${enc}/mute`, { muted: !chan.muted }));
  const saveInfo = () => run(() => api.patch(`/api/chat/${enc}`, { name: name.trim(), about }), () => (view = 'info'));
  const setPerm = (k: string, v: boolean) => run(() => api.patch(`/api/chat/${enc}`, { perms: { [k]: v } }));
  const setOpt = (o: Record<string, unknown>) => run(() => api.patch(`/api/chat/${enc}`, o));
  async function upload(e: Event) {
    const input = e.currentTarget as HTMLInputElement, f = input.files?.[0]; input.value = '';
    if (!f) return;
    const fd = new FormData(); fd.append('file', f, f.name);
    await run(async () => { const r = await fetch(`/api/chat/${enc}/photo`, { method: 'POST', body: fd, credentials: 'same-origin' }); if (!r.ok) throw new Error(String(r.status)); });
  }
  const removePhoto = () => run(() => api.del(`/api/chat/${enc}/photo`));
  async function leave() {
    if (onleave) { onleave(); return; }
    if (!(await confirmBox(isChannel ? wt('ch_leave_channel_q') : wt('ch_leave_q'), { ok: wt('ch_leave'), danger: true }))) return;
    await run(() => api.post(`/api/chat/${enc}/leave`), () => { onchange(true); onclose(); });
  }
  async function del() {
    if (!(await confirmBox(isChannel ? wt('ch_delete_channel_q') : wt('ch_delete_group_q'), { ok: wt('ch_delete'), danger: true }))) return;
    await run(() => api.del(`/api/chat/${enc}`), () => { onchange(true); onclose(); });
  }
  const toggleArchive = () => run(() => api.post(`/api/chat/${enc}/archive`, { archived: !chan.archived }));
  const setRole = (m: any, role: string) => run(() => api.post(`/api/chat/${enc}/role`, { user_id: m.id, role }));
  async function removeMember(m: any) {
    if (!(await confirmBox(wt('ch_remove_q', { n: m.name }), { ok: wt('ch_remove'), danger: true }))) return;
    await run(() => api.del(`/api/chat/${enc}/members/${m.id}`));
  }
  async function transfer(m: any) {
    if (!(await confirmBox(wt('ch_transfer_q', { n: m.name }), { ok: wt('ch_transfer'), danger: true }))) return;
    await run(() => api.post(`/api/chat/${enc}/transfer`, { user_id: m.id }));
  }
  const addPicked = () => run(async () => { await api.post(`/api/chat/${enc}/members`, { user_ids: picked }); picked = []; }, () => (view = 'info'));
  async function writeTo(id: number) {
    try { const r = await api.post('/api/chat/dm', { user_id: id }); onclose(); go(`/chat/${encodeURIComponent(r.channel)}`); } catch { err = wt('ch_err'); }
  }
  function openUser(id: number) {
    memberMenu = null; who = id; view = 'user'; user = null;
    void api.get(`/api/chat/user/${id}`).then((r) => (user = r)).catch(() => (err = wt('ch_err')));
  }
  // в личном чате карточка собеседника — главный экран; в группе к ней приходят из списка участников
  const home = $derived(chan.kind === 'dm' || (!!userId && !isRoom) ? 'user' : 'info');
  const canBack = $derived(view !== home);
  function back() {
    if (view === 'perms' || view === 'admins' || view === 'invites' || view === 'reactions' || view === 'subs') { view = 'edit'; find = ''; return; }
    if (view === 'user') { who = null; view = 'info'; return; }
    view = 'info'; find = '';
  }
  const title = $derived(view === 'user' ? wt('ch_user_info') : view === 'edit' ? (isChannel ? wt('ch_edit_channel') : wt('ch_edit_group'))
    : view === 'reactions' ? wt('ch_reactions') : view === 'subs' ? (isChannel ? wt('ch_subscribers') : wt('ch_members'))
    : view === 'perms' ? wt('ch_permissions') : view === 'admins' ? wt('ch_admins') : view === 'add' ? wt('ch_add') : view === 'invites' ? wt('ch_invites')
    : isChannel ? wt('ch_channel_info') : chan.kind === 'saved' ? label(chan) : wt('ch_chat_info'));
</script>

{#if photo}<PhotoView {...photo} close={wt('ch_close')} onclose={() => (photo = null)} />{/if}
{#snippet memberList()}
  <div class="ci-sec">
    {#each isVirtual ? members.slice(0, shownN) : members as m (m.id)}
      <div class="ci-mem">
        <button type="button" class="ci-row link" onclick={() => openUser(m.id)}>
          <Avatar u={{ ...m, bday: false }} size={40} />
          <span><b>{m.name}{m.id === app.user?.id ? ` (${wt('ch_you')})` : ''}</b><small class:online={m.online}>{m.ariza ? `${roleShort(m.ariza)} · ` : isVirtual && m.position ? `${m.position} · ` : ''}{presence(m)}</small></span>
          {#if m.role !== 'member'}<em class="ci-role">{wt(`ch_role_${m.role}`)}</em>{/if}
        </button>
        {#if admin && m.id !== app.user?.id && m.role !== 'owner' && !(m.role === 'admin' && mine !== 'owner')}
          <button type="button" class="ch-ib" aria-label={wt('ch_more')} onclick={() => (memberMenu = memberMenu === m.id ? null : m.id)}><Icon name="dots-v" /></button>
          {#if memberMenu === m.id}
            <div class="ci-pop" role="menu" use:esc={() => (memberMenu = null)} use:fitMenu use:menuLock={() => (memberMenu = null)}>
              {#if mine === 'owner'}<button type="button" role="menuitem" onclick={() => { memberMenu = null; void setRole(m, m.role === 'admin' ? 'member' : 'admin'); }}>{m.role === 'admin' ? wt('ch_make_member') : wt('ch_make_admin')}</button>{/if}
              {#if mine === 'owner'}<button type="button" role="menuitem" onclick={() => { memberMenu = null; void transfer(m); }}>{wt('ch_transfer')}</button>{/if}
              <button type="button" role="menuitem" class="danger" onclick={() => { memberMenu = null; void removeMember(m); }}>{isChannel ? wt('ch_remove_sub') : wt('ch_remove')}</button>
            </div>
          {/if}
        {/if}
      </div>
    {/each}
  </div>
{/snippet}

<div class="ci-back" role="presentation" onclick={(e) => { if (e.target === e.currentTarget) onclose(); }}>
  <div class="cinfo" use:esc={() => { if (canBack) back(); else onclose(); }} role="dialog" aria-modal="true" aria-label={title}>
    <header class="ci-head">
      {#if canBack}<button type="button" class="ch-ib" aria-label={wt('ch_back')} onclick={back}><Icon name="back" /></button>{/if}
      <h3>{title}</h3>
      {#if view === 'edit'}<button type="button" class="ch-ib ci-save" title={wt('ch_save')} aria-label={wt('ch_save')} disabled={busy || !dirty} onclick={saveInfo}><Icon name="check" /></button>{/if}
      {#if view === 'info' && canInfo}<button type="button" class="ch-ib" title={wt('ch_manage')} aria-label={wt('ch_manage')} onclick={() => (view = 'edit')}><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 20h4L19 9l-4-4L4 16zM14 6l4 4" /></svg></button>{/if}
      <button type="button" class="ch-ib" aria-label={wt('ch_close')} onclick={onclose}><Icon name="close" /></button>
    </header>

    <div class="ci-body">
    {#if view === 'user'}
      {#if !user}<div class="ci-load"><span class="spin"></span></div>
      {:else}
        {@const p = user.user}
        {@const isPeer = chan.kind === 'dm' && chan.peer?.id === p.id}
        <div class="ci-top">
          {#if p.avatar_v}<button type="button" class="ci-zoom" aria-label={wt('ch_open_photo')} onclick={() => (photo = { src: `/api/avatar/${p.id}?v=${p.avatar_v}&full=1`, name: p.name })}><Avatar u={{ id: p.id, name: p.name, avatar_v: p.avatar_v }} size={96} /></button>
          {:else}<Avatar u={{ id: p.id, name: p.name, avatar_v: p.avatar_v }} size={96} />{/if}
          <h2>{p.name}</h2>
          <p class="ci-sub" class:online={p.online}>{p.id === app.user?.id ? wt('ch_you') : presence(p)}</p>
        </div>
        <div class="ci-acts">
          {#if (!isPeer || away) && p.id !== app.user?.id}<button type="button" class="ci-act" onclick={() => writeTo(p.id)}><Icon name="chat" /><small>{wt('ch_write')}</small></button>{/if}
          {#if isPeer}<button type="button" class="ci-act" disabled={busy} onclick={toggleMute}><Icon name={chan.muted ? 'bell' : 'mute'} /><small>{chan.muted ? wt('ch_unmute') : wt('ch_mute')}</small></button>{/if}
          <button type="button" class="ci-act" onclick={() => { onclose(); go(`/people/${p.id}?tab=profile`); }}><Icon name="user" /><small>{wt('ch_open_profile')}</small></button>
          {#if p.phone}<a class="ci-act" href="tel:{p.phone}"><Icon name="phone" /><small>{wt('ch_call')}</small></a>{/if}
        </div>
        {#if p.phone || p.position || p.dept_ru || p.status || p.birthday}
          <div class="ci-rows">
            {#if p.phone}<div class="ci-row"><Icon name="phone" /><span><b>{p.phone}</b><small>{wt('ch_phone')}</small></span></div>{/if}
            {#if p.position}<div class="ci-row"><Icon name="briefcase" /><span><b>{p.position}</b><small>{wt('ch_position')}</small></span></div>{/if}
            {#if p.dept_ru}<div class="ci-row"><Icon name="building" /><span><b>{app.lang === 'uz' ? p.dept_uz || p.dept_ru : p.dept_ru}</b><small>{wt('ch_dept')}</small></span></div>{/if}
            {#if p.status}<div class="ci-row"><Icon name="info" /><span><b>{p.status}</b><small>{wt('ch_status')}</small></span></div>{/if}
            {#if p.birthday}<div class="ci-row"><Icon name="cake" /><span><b>{p.birthday}</b><small>{wt('ch_birthday')}</small></span></div>{/if}
          </div>
        {/if}
        {#if isPeer}
          <div class="ci-sec">
            {#each media as [ic, key, n, type] (key)}<button type="button" class="ci-row link" onclick={() => onmedia?.(type)}><Icon name={ic} /><span><b>{cnt(key, n)}</b></span></button>{/each}
            {#if !media.length}<button type="button" class="ci-row link" onclick={() => onmedia?.('photo')}><Icon name="image" /><span><b>{wt('ch_media_title')}</b></span></button>{/if}
          </div>
        {/if}
        {#if user.common.length}
          <h4>{wt('ch_common_groups', { n: user.common.length })}</h4>
          <div class="ci-sec">{#each user.common as g (g.id)}<button type="button" class="ci-row link" onclick={() => { onclose(); go(`/chat/${encodeURIComponent(g.id)}`); }}><ChatAva chan={{ ...g, name_ru: g.name }} size={36} /><span><b>{g.name}</b><small>{g.kind === 'channel' ? wt('ch_k_channel') : wt('ch_k_group')}</small></span></button>{/each}</div>
        {/if}
      {/if}

    {:else if !data}<div class="ci-load"><span class="spin"></span></div>

    {:else if view === 'info'}
      <div class="ci-top">
        {#if isRoom && chan.photo_v}<button type="button" class="ci-zoom" aria-label={wt('ch_open_photo')} onclick={() => (photo = { src: `/api/chat/${enc}/photo?v=${chan.photo_v}`, name: label(chan) })}><ChatAva {chan} size={96} /></button>
        {:else}<ChatAva {chan} size={96} />{/if}
        <h2>{label(chan)}</h2>
        <p class="ci-sub">{#if isChannel}{wt('ch_subscribers_n', { n: data.count })}{:else if chan.kind === 'group' || isVirtual}{wt('ch_members_n', { n: data.count })} · {wt('ch_online_n', { n: data.online })}{:else if chan.kind === 'saved'}{sources.length ? wt('ch_saved_chats_n', { n: sources.length }) : wt('ch_saved_sub')}{:else if gone}{:else}{wt('ch_members_n', { n: data.count })}{/if}</p>
      </div>
      {#if chan.kind !== 'saved' && !gone}
        <div class="ci-acts">
          <button type="button" class="ci-act" disabled={busy} onclick={toggleMute}><Icon name={chan.muted ? 'bell' : 'mute'} /><small>{chan.muted ? wt('ch_unmute') : wt('ch_mute')}</small></button>
          {#if canAdd && !chan.archived}<button type="button" class="ci-act" onclick={() => { view = 'add'; find = ''; picked = []; }}><Icon name="user-plus" /><small>{wt('ch_add')}</small></button>{/if}
          {#if isRoom}<button type="button" class="ci-act danger" disabled={busy} onclick={leave}><Icon name="logout" /><small>{isChannel ? wt('ch_leave_channel') : wt('ch_leave')}</small></button>{/if}
        </div>
      {/if}
      {#if admin && data.requests}<button type="button" class="ci-row link ci-reqbar" onclick={() => (view = 'invites')}><Icon name="user-plus" /><span><b>{wt('ch_requests_n', { n: data.requests })}</b></span><Icon name="chev" /></button>{/if}
      {#if data.about}<div class="ci-rows"><div class="ci-row"><Icon name="info" /><span><b class="pre">{data.about}</b><small>{wt('ch_about')}</small></span></div></div>{/if}
      {#if gone}<p class="ci-note">{wt('ch_deleted_note')}</p>{:else if !isRoom && chan.kind !== 'saved'}<p class="ci-note">{wt(isRegion ? 'ch_virtual_region' : 'ch_virtual')}</p>{/if}
      <div class="ci-sec">
        {#each media as [ic, key, n, type] (key)}<button type="button" class="ci-row link" onclick={() => onmedia?.(type)}><Icon name={ic} /><span><b>{cnt(key, n)}</b></span></button>{/each}
        {#if !media.length}<button type="button" class="ci-row link" onclick={() => onmedia?.('photo')}><Icon name="image" /><span><b>{wt('ch_media_title')}</b></span></button>{/if}
      </div>
      {#if chan.kind === 'saved' && sources.length}
        <div class="ci-sec ci-srcs">
          {#each sources as x (x.key)}
            <button type="button" class="ci-src" onclick={() => onsource?.({ key: x.key, label: personName(x.label) })}>
              {#if x.kind === 'chat' && x.chat}<ChatAva chan={x.chat} size={46} />
              {:else if x.kind === 'user'}<Avatar u={{ id: x.user_id ?? 0, name: x.label, avatar_v: x.avatar_v }} size={46} />
              {:else}<span class="ci-src-me"><svg viewBox="0 0 24 24" aria-hidden="true"><rect x="5" y="3" width="14" height="18" rx="2" /><path d="M9 8h6M9 12h6M9 16h4" /></svg></span>{/if}
              <span class="ci-src-c">
                <span class="ci-src-r1">{#if x.kind === 'chat'}<Icon name="megaphone" inline />{/if}<b>{personName(x.label) || wt('ch_my_notes')}</b><time>{srcDate(x.at)}</time></span>
                <span class="ci-src-r2">{#if x.kind !== 'notes'}<em>{x.kind === 'chat' ? x.label : firstName(x.who ?? x.label)}:</em>&nbsp;{/if}{x.body || wt('ch_pv_file')}</span>
              </span>
            </button>
          {/each}
        </div>
      {/if}
      {#if isRoom || isVirtual}
        <div class="ci-memhead">
          <b>{isChannel && !admin ? wt('ch_admins') : isChannel ? wt('ch_subscribers_n', { n: data.count }) : wt('ch_members_n', { n: data.count })}</b>
          <input type="search" placeholder={wt('ch_search_ppl')} bind:value={find} />
        </div>
        {@render memberList()}
        {#if isVirtual && members.length > shownN}<button type="button" class="ci-link" onclick={() => (shownN += 100)}>{wt('ch_more_n', { n: members.length - shownN })}</button>{:else if !members.length}<p class="ci-note">{wt('ch_none_found')}</p>{/if}
      {/if}

    {:else if view === 'edit'}
      <!-- как в Telegram: фото и название рядом, описание, затем настройки списком со значением справа -->
      <div class="ci-etop">
        <button type="button" class="ci-photo" disabled={busy} title={wt('ch_set_photo')} onclick={() => fileIn?.click()}><ChatAva {chan} size={72} /><span><Icon name="image" /></span></button>
        <input type="file" class="sr" accept="image/png,image/jpeg,image/webp,image/gif" bind:this={fileIn} onchange={upload} />
        <label class="ci-uf"><small>{isChannel ? wt('ch_channel_name') : wt('ch_name')}</small><input bind:value={name} maxlength="60" onkeydown={(e) => { if (e.key === 'Enter' && dirty) void saveInfo(); }} /></label>
      </div>
      {#if chan.photo_v}<button type="button" class="ci-link" disabled={busy} onclick={removePhoto}>{wt('ch_remove_photo')}</button>{/if}
      <label class="ci-uf"><small>{wt('ch_about_opt')}</small><textarea bind:value={about} maxlength="255" rows="2"></textarea></label>
      <p class="ci-foot">{isChannel ? wt('ch_about_hint_ch') : wt('ch_about_hint_gr')}</p>
      {#if admin}
        <div class="ci-sec">
          <div class="ci-row"><Icon name="lock" /><span><b>{isChannel ? wt('ch_channel_type') : wt('ch_group_type')}</b></span><em>{wt('ch_private')}</em></div>
          {#if isChannel}
            <label class="ci-row link"><Icon name="chat" /><span><b>{wt('ch_comments')}</b></span><input type="checkbox" class="ci-sw" checked={data.settings.comments} disabled={busy} onchange={(e) => setOpt({ comments: e.currentTarget.checked })} /></label>
            <label class="ci-row link"><Icon name="user" /><span><b>{wt('ch_sign_posts')}</b></span><input type="checkbox" class="ci-sw" checked={data.settings.sign_posts} disabled={busy} onchange={(e) => setOpt({ sign_posts: e.currentTarget.checked })} /></label>
          {:else}
            <label class="ci-row"><Icon name="hourglass" /><span><b>{wt('ch_slow_mode')}</b><small>{wt('ch_slow_hint')}</small></span>
              <select value={data.settings.slow_mode} disabled={busy} onchange={(e) => setOpt({ slow_mode: Number(e.currentTarget.value) })}>{#each SLOW as [v, l] (v)}<option value={v}>{slowL(l)}</option>{/each}</select></label>
          {/if}
        </div>
        <p class="ci-foot">{isChannel ? wt('ch_sign_hint') : wt('ch_invite_only')}</p>
        <div class="ci-sec">
          {#if isChannel}
            <button type="button" class="ci-row link" onclick={() => (view = 'reactions')}><Icon name="heart" /><span><b>{wt('ch_reactions')}</b></span><em>{data.settings.reactions === false ? wt('ch_react_off') : wt('ch_react_all')}</em><Icon name="chev" /></button>
          {:else}
            <button type="button" class="ci-row link" onclick={() => (view = 'perms')}><Icon name="lock" /><span><b>{wt('ch_permissions')}</b></span><em>{PERMS.filter(([k]) => data.settings.perms[k]).length}/{PERMS.length}</em><Icon name="chev" /></button>
          {/if}
          <button type="button" class="ci-row link" onclick={() => (view = 'invites')}><Icon name="link" /><span><b>{wt('ch_invites')}</b>{#if data.requests}<small class="ci-req">{wt('ch_requests_n', { n: data.requests })}</small>{/if}</span><Icon name="chev" /></button>
          <button type="button" class="ci-row link" onclick={() => (view = 'admins')}><Icon name="admin" /><span><b>{wt('ch_admins')}</b></span><em>{data.members.filter((m: any) => m.role !== 'member').length}</em><Icon name="chev" /></button>
          <button type="button" class="ci-row link" onclick={() => { find = ''; view = 'subs'; }}><Icon name="users" /><span><b>{isChannel ? wt('ch_subscribers') : wt('ch_members')}</b></span><em>{data.count}</em><Icon name="chev" /></button>
        </div>
        <div class="ci-sec">
          {#if mine === 'owner' || app.user!.roles.includes('admin')}<button type="button" class="ci-row link" disabled={busy} onclick={toggleArchive}><Icon name="archive" /><span><b>{chan.archived ? wt('ch_unarchive') : wt('ch_archive_do')}</b></span></button>{/if}
          {#if mine === 'owner'}<button type="button" class="ci-row link danger" disabled={busy} onclick={del}><Icon name="close" /><span><b>{isChannel ? wt('ch_delete_channel') : wt('ch_delete_group')}</b></span></button>{/if}
        </div>
      {/if}

    {:else if view === 'reactions'}
      <div class="ci-sec">
        <label class="ci-row link"><span><b>{wt('ch_react_all')}</b><small>{wt('ch_react_all_hint')}</small></span><input type="radio" class="ci-rd" name="ci-react" checked={data.settings.reactions !== false} disabled={busy} onchange={() => setOpt({ reactions: true })} /></label>
        <label class="ci-row link"><span><b>{wt('ch_react_off')}</b><small>{wt('ch_react_off_hint')}</small></span><input type="radio" class="ci-rd" name="ci-react" checked={data.settings.reactions === false} disabled={busy} onchange={() => setOpt({ reactions: false })} /></label>
      </div>
      <p class="ci-foot">{wt('ch_react_foot')}</p>

    {:else if view === 'subs'}
      <input type="search" placeholder={wt('ch_search_ppl')} bind:value={find} />
      {#if canAdd && !chan.archived}<div class="ci-sec"><button type="button" class="ci-row link ci-addrow" onclick={() => { view = 'add'; find = ''; picked = []; }}><Icon name="user-plus" /><span><b>{isChannel ? wt('ch_add_subs') : wt('ch_add')}</b></span></button></div>{/if}
      {@render memberList()}

    {:else if view === 'perms'}
      <p class="ci-note">{wt('ch_perms_hint')}</p>
      <div class="ci-sec">
        {#each PERMS as [k, key] (k)}
          <label class="ci-row"><span><b>{wt(key)}</b></span><input type="checkbox" class="ci-sw" checked={!!data.settings.perms[k]} disabled={busy} onchange={(e) => setPerm(k, e.currentTarget.checked)} /></label>
        {/each}
      </div>

    {:else if view === 'admins'}
      <p class="ci-note">{wt('ch_admins_hint')}</p>
      <div class="ci-sec">
        {#each data.members.filter((m: any) => m.role !== 'member') as m (m.id)}
          <div class="ci-mem"><div class="ci-row"><Avatar u={{ ...m, bday: false }} size={40} /><span><b>{m.name}</b><small>{wt(`ch_role_${m.role}`)}</small></span></div>
            {#if mine === 'owner' && m.role === 'admin'}<button type="button" class="btn sm" disabled={busy} onclick={() => setRole(m, 'member')}>{wt('ch_make_member')}</button>{/if}</div>
        {/each}
      </div>
      {#if mine === 'owner'}
        <h4>{wt('ch_make_admin')}</h4>
        <input type="search" placeholder={wt('ch_search_ppl')} bind:value={find} />
        <div class="ci-sec">
          {#each data.members.filter((m: any) => m.role === 'member' && (!find || m.name.toLowerCase().includes(find.toLowerCase()))).slice(0, 50) as m (m.id)}
            <button type="button" class="ci-row link" disabled={busy} onclick={() => setRole(m, 'admin')}><Avatar u={{ ...m, bday: false }} size={36} /><span><b>{m.name}</b></span><Icon name="user-plus" /></button>
          {/each}
        </div>
      {/if}

    {:else if view === 'invites'}
      <Invites {chan} onchange={() => { void load(); }} />

    {:else if view === 'add'}
      <input type="search" placeholder={wt('ch_search_ppl')} bind:value={find} />
      <div class="ci-sec ci-pick">
        {#each candidates as p (p.id)}
          <button type="button" class="ci-row link" class:on={picked.includes(p.id)} onclick={() => (picked = picked.includes(p.id) ? picked.filter((x) => x !== p.id) : [...picked, p.id])}>
            <Avatar u={{ ...p, bday: false }} size={36} /><span><b>{p.name}</b><small>{p.position ?? ''}</small></span><i class="ci-ck">{#if picked.includes(p.id)}<Icon name="check" />{/if}</i>
          </button>
        {/each}
      </div>
      <button type="button" class="btn grad" disabled={busy || !picked.length} onclick={addPicked}>{wt('ch_do_add')} ({picked.length})</button>
    {/if}
    {#if err}<div class="alert">{err}</div>{/if}
    </div>
  </div>
</div>

<style>
  .ci-back { position: fixed; inset: 0; z-index: 80; background: rgba(0,0,0,.45); display: grid; place-items: center; padding: 16px; }
  .cinfo { width: min(440px, 100%); max-height: min(760px, 94vh); display: flex; flex-direction: column; background: var(--card); color: var(--text); border: 1px solid var(--border); border-radius: 16px; box-shadow: 0 20px 60px rgba(0,0,0,.45); overflow: hidden; }
  .ci-head { display: flex; align-items: center; gap: 6px; padding: 10px 10px 10px 16px; border-bottom: 1px solid var(--border); }
  .ci-head h3 { flex: 1; margin: 0; font-size: 16.5px; }
  .ci-head .ch-ib svg { width: 19px; height: 19px; stroke: currentColor; fill: none; stroke-width: 1.9; stroke-linecap: round; stroke-linejoin: round; }
  .ci-body { overflow-y: auto; padding: 0 16px 16px; display: flex; flex-direction: column; gap: 10px; }
  .ci-load { display: grid; place-items: center; padding: 50px; }
  .ci-top { display: flex; flex-direction: column; align-items: center; gap: 6px; padding: 20px 0 4px; text-align: center; }
  .ci-top h2 { margin: 6px 0 0; font-size: 21px; }
  .ci-sub { margin: 0; color: var(--muted); font-size: 13.5px; }
  .ci-srcs { padding: 4px; }
  .ci-src { display: flex; align-items: center; gap: 12px; width: 100%; padding: 8px 10px; border: 0; background: none; color: inherit; font: inherit; text-align: left; border-radius: 12px; cursor: pointer; }
  .ci-src:hover { background: var(--card-2); }
  .ci-src-me { width: 46px; height: 46px; border-radius: 50%; display: grid; place-items: center; background: linear-gradient(135deg, #5ab0ff, #3a7bfd); color: #fff; font-size: 20px; flex: none; }
  .ci-src-me svg { width: 22px; height: 22px; fill: none; stroke: currentColor; stroke-width: 2; stroke-linecap: round; stroke-linejoin: round; }
  .ci-src-c { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 2px; }
  .ci-src-r1 { display: flex; gap: 8px; align-items: baseline; }
  .ci-src-r1 b { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 15px; }
  .ci-src-r1 time { color: var(--muted); font-size: 12.5px; flex: none; }
  .ci-src-r2 { color: var(--muted); font-size: 13.5px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .ci-src-r2 em { font-style: normal; color: var(--accent-ink, var(--accent)); }
  .ci-sub.online, .cinfo small.online, .cinfo .ci-row small.online { color: var(--online); }
  .ci-acts { display: flex; justify-content: center; gap: 8px; }
  .ci-act { flex: 1; max-width: 110px; display: grid; justify-items: center; gap: 4px; padding: 10px 6px; border: 0; border-radius: 12px; background: var(--card-2); color: var(--accent-ink, var(--accent)); font: inherit; cursor: pointer; text-decoration: none; }
  .ci-act:hover { background: color-mix(in srgb, var(--accent) 12%, var(--card-2)); text-decoration: none; }
  .ci-act.danger { color: var(--bad); }
  .ci-act small { font-size: 12px; font-weight: 600; }
  .ci-act :global(svg), .ci-row :global(svg) { width: 20px; height: 20px; stroke: currentColor; fill: none; stroke-width: 1.8; stroke-linecap: round; stroke-linejoin: round; flex: none; }
  .ci-rows, .ci-sec { display: flex; flex-direction: column; background: var(--card-2); border-radius: 12px; padding: 4px; }
  .ci-row { display: flex; align-items: center; gap: 14px; padding: 9px 10px; border: 0; border-radius: 9px; background: none; color: inherit; font: inherit; text-align: left; width: 100%; min-width: 0; }
  .ci-row > :global(svg) { color: var(--muted); }
  .ci-row.link { cursor: pointer; }
  .ci-row.link:hover { background: color-mix(in srgb, var(--text) 6%, transparent); }
  .ci-row.danger, .ci-row.danger > :global(svg) { color: var(--bad); }
  .ci-row.on { background: color-mix(in srgb, var(--accent) 14%, transparent); }
  .ci-row > span { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 1px; }
  .ci-row b::first-letter { text-transform: uppercase; }
  .ci-row b { display: block; white-space: nowrap; font-weight: 500; font-size: 14.5px; overflow: hidden; text-overflow: ellipsis; }
  .ci-row b.pre { white-space: pre-wrap; }
  .ci-row b.pre::first-letter { text-transform: none; }
  .ci-row small { font-size: 12.5px; color: var(--muted); }
  .ci-row em { font-style: normal; color: var(--muted); font-size: 13.5px; }
  .ci-row select { width: auto; font-size: 13px; padding: 4px 6px; }
  .ci-req { color: var(--accent-ink, var(--accent)) !important; }
  .ci-reqbar { background: color-mix(in srgb, var(--accent) 14%, var(--card-2)); border-radius: 12px; }
  .ci-role { color: var(--accent-ink, var(--accent)) !important; font-size: 12px !important; }
  .ci-mem { position: relative; display: flex; align-items: center; gap: 4px; }
  .ci-mem > .ci-row { flex: 1; }
  .ci-pop { position: absolute; right: 8px; top: 100%; z-index: 5; min-width: 200px; padding: 6px; background: var(--card); border: 1px solid var(--border); border-radius: 10px; box-shadow: 0 12px 30px rgba(0,0,0,.35); display: flex; flex-direction: column; }
  .ci-pop button { border: 0; background: none; color: inherit; font: inherit; font-size: 14px; text-align: left; padding: 8px 10px; border-radius: 7px; cursor: pointer; }
  .ci-pop button:hover { background: var(--card-2); }
  .ci-pop button.danger { color: var(--bad); }
  .ci-memhead { display: flex; align-items: center; gap: 10px; margin-top: 4px; }
  .ci-memhead b { flex: none; font-size: 14px; }
  .ci-memhead input { flex: 1; min-width: 0; font-size: 13px; }
  .ci-note { margin: 4px 0 0; font-size: 13px; color: var(--muted); }
  h4 { margin: 6px 0 0; font-size: 13px; color: var(--muted); font-weight: 600; }
  .ci-zoom { border: 0; padding: 0; background: none; border-radius: 50%; cursor: zoom-in; transition: filter .15s; }
  .ci-zoom:hover { filter: brightness(1.1); }
  .ci-photo { position: relative; border: 0; padding: 0; background: none; border-radius: 50%; cursor: pointer; }
  .ci-photo > span { position: absolute; inset: 0; display: grid; place-items: center; border-radius: 50%; background: rgba(0,0,0,.35); color: #fff; opacity: 0; transition: opacity .15s; }
  .ci-photo:hover > span { opacity: 1; }
  .ci-photo :global(svg) { width: 26px; height: 26px; stroke: currentColor; fill: none; stroke-width: 1.8; }
  .ci-etop { display: flex; align-items: center; gap: 16px; padding: 16px 0 2px; }
  .ci-etop .ci-uf { flex: 1; }
  .ci-uf { display: flex; flex-direction: column; gap: 2px; border-bottom: 2px solid var(--border); transition: border-color .15s; }
  .ci-uf:focus-within { border-color: var(--accent); }
  .ci-uf small { font-size: 12.5px; color: var(--accent-ink, var(--accent)); }
  .ci-uf input, .ci-uf textarea { border: 0; background: none; padding: 4px 0 6px; font-size: 15.5px; color: var(--text); outline: none; box-shadow: none; border-radius: 0; resize: none; }
  .ci-foot { margin: -4px 4px 2px; font-size: 12.5px; color: var(--muted); }
  .ci-rd { appearance: none; width: 20px; height: 20px; border-radius: 50%; border: 2px solid var(--muted); flex: none; cursor: pointer; display: grid; place-items: center; margin: 0; }
  .ci-rd:checked { border-color: var(--accent); }
  .ci-rd:checked::after { content: ''; width: 10px; height: 10px; border-radius: 50%; background: var(--accent); }
  .ci-addrow, .ci-addrow > :global(svg) { color: var(--accent-ink, var(--accent)) !important; }
  .ci-save { color: var(--accent-ink, var(--accent)); }
  .ci-save:disabled { opacity: .35; }
  .ci-link { align-self: flex-start; border: 0; background: none; color: var(--bad); font: inherit; font-size: 13px; cursor: pointer; padding: 0; }
  .ci-sw { appearance: none; width: 38px; height: 22px; border-radius: 11px; background: color-mix(in srgb, var(--muted) 45%, transparent); position: relative; cursor: pointer; flex: none; transition: background .15s; }
  .ci-sw::after { content: ''; position: absolute; top: 3px; left: 3px; width: 16px; height: 16px; border-radius: 50%; background: #fff; transition: transform .15s; }
  .ci-sw:checked { background: var(--accent); }
  .ci-sw:checked::after { transform: translateX(16px); }
  .ci-pick { max-height: 360px; overflow-y: auto; }
  .ci-ck { width: 22px; height: 22px; border-radius: 50%; border: 2px solid var(--muted); display: grid; place-items: center; flex: none; }
  .ci-row.on .ci-ck { background: var(--accent); border-color: var(--accent); color: var(--grad-ink); }
  .ci-ck :global(svg) { width: 14px !important; height: 14px !important; stroke-width: 3 !important; }
</style>
