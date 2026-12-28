<script lang="ts">
  import { tick } from 'svelte';
  import { esc } from '../lib/esc';
  import Icon from '../components/Icon.svelte';
  import { deferDelete } from '../lib/dialog.svelte';
  import PageHelp from '../components/PageHelp.svelte';
  import { api } from '../lib/api';
  import { app, has } from '../lib/state.svelte';
  import { st } from '../lib/s18n';
  import { fmtDateTime } from '../lib/format';
  import Avatar from '../components/Avatar.svelte';
  import '../growth/growth.css';

  let posts: any[] = $state([]), canAnnounce = $state(false), body = $state(''), kind = $state('thought'), filter = $state('all');
  let open: Record<number, any[]> = $state({}), cm: Record<number, string> = $state({}), bd: any[] = $state([]);
  let people: any[] = $state([]), kudosList: any[] = $state([]);
  let showKudosModal = $state(false), kudosRecipient: number = $state(0), kudosBadge: string = $state('star'), kudosText: string = $state(''), kudosBusy = $state(false);

  const wanted = $derived(Number(new URLSearchParams(app.route.split('?')[1] ?? '').get('post')) || 0);   // запись, открытая из поиска
  const load = async () => {
    const r = await api.get('/api/feed'); canAnnounce = r.can_announce;
    const far = wanted && !r.posts.some((p: any) => p.id === wanted) ? (await api.get(`/api/feed?post=${wanted}`)).posts : [];
    posts = [...far, ...r.posts];
  };
  let shownFor = 0;
  $effect(() => {
    const id = wanted;
    if (!id || shownFor === id || !posts.length) return;
    if (!posts.some((p) => p.id === id)) { shownFor = id; void load().then(() => scrollTo(id)); return; }
    shownFor = id; void scrollTo(id);
  });
  const scrollTo = async (id: number) => { filter = 'all'; await tick(); document.getElementById(`post-${id}`)?.scrollIntoView({ block: 'center' }); };
  const loadKudos = async () => { try { kudosList = (await api.get('/api/kudos')).kudos; } catch {} };
  load();
  loadKudos();
  api.get('/api/birthdays').then((r) => (bd = r.people)).catch(() => {});
  api.get('/api/people').then((r) => (people = r.people.filter((p: any) => p.id !== app.user?.id))).catch(() => {});

  async function publish() { if (!body.trim()) return; await api.post('/api/feed', { body, kind }); body = ''; kind = 'thought'; await load(); }
  async function like(p: any) { const r = await api.post(`/api/feed/${p.id}/like`); p.liked = r.liked; p.likes = r.likes; }
  async function toggle(p: any) {
    if (open[p.id]) { delete open[p.id]; return; }
    open[p.id] = (await api.get(`/api/feed/${p.id}/comments`)).comments;
  }
  async function comment(p: any) {
    const b = (cm[p.id] || '').trim(); if (!b) return;
    await api.post(`/api/feed/${p.id}/comments`, { body: b }); cm[p.id] = '';
    open[p.id] = (await api.get(`/api/feed/${p.id}/comments`)).comments; p.comments = open[p.id].length;
  }
  async function pin(p: any) { await api.post(`/api/feed/${p.id}/pin`); await load(); }
  function del(p: any) { const prev = posts; deferDelete(st('nw_post_short'), { hide: () => (posts = posts.filter((x) => x.id !== p.id)), restore: () => (posts = prev), commit: async () => { await api.del(`/api/feed/${p.id}`); await load(); } }); }

  async function sendKudos(e: Event) {
    e.preventDefault();
    if (!kudosRecipient || !kudosText.trim()) return;
    kudosBusy = true;
    try {
      await api.post('/api/kudos', { to_user_id: kudosRecipient, badge: kudosBadge, comment: kudosText.trim() });
      showKudosModal = false;
      kudosText = '';
      await loadKudos();
    } catch {}
    finally { kudosBusy = false; }
  }

  const kinds = $derived(['thought', 'kudos', 'win', ...(canAnnounce ? ['announce'] : [])]);
  const mine = (p: any) => p.user_id === app.user!.id || has('admin');
  const shown = $derived(filter === 'all' ? posts : posts.filter((p) => p.kind === filter));
  const todays = $derived(bd.filter((b) => b.today));
  const soon = $derived(bd.filter((b) => !b.today));
  const md = (s: string) => `${s.slice(3, 5)}.${s.slice(0, 2)}`;
  const icon = (k: string) => ({ announce: 'news', kudos: 'heart', win: 'trophy', thought: 'idea' } as any)[k] ?? 'news';
  const badgeLabel = (b: string) => ({ star: 'Звезда', rocket: 'Ракета', heart: 'Душа команды', genius: 'Гений', support: 'Опора', hero: 'Герой' } as any)[b] ?? '';
</script>

<header class="page-head">
  <div>
    <h1>{st('nw_title')}<PageHelp topic="news" /></h1>
    <p class="sub">{st('nw_sub')}</p>
  </div>
  <button class="btn grad" onclick={() => (showKudosModal = true)}>
    Сказать спасибо коллеге
  </button>
</header>

<div class="nw">
  <div class="stack u-3922d32">
    <div class="card stack u-ed7b3d8">
      <div class="row u-0486f78">
        <Avatar zoom u={{ ...app.user!, bday: false }} size={44} />
        <textarea class="u-f15b2e8" placeholder={st('nw_ph')} maxlength="2000" bind:value={body}></textarea>
      </div>
      <div class="row wrap">
        {#each kinds as k}<button class="chip" class:on={kind === k} onclick={() => (kind = k)}><Icon inline name={icon(k)} /> {st('nw_' + k)}</button>{/each}
        <span class="sp"></span><button class="btn grad" onclick={publish} disabled={!body.trim()}>{st('nw_post')}</button>
      </div>
    </div>

    <div class="tabs u-1169661">
      {#each ['all', 'announce', 'kudos', 'win', 'thought'] as f}<button class:on={filter === f} onclick={() => (filter = f)}>{f === 'all' ? st('nw_all') : st('nw_' + f)}</button>{/each}
    </div>

    {#each shown as p (p.id)}
      <article id="post-{p.id}" class="card g-post" class:pinned={p.pinned} class:ann={p.kind === 'announce'}>
        <div class="head">
          <a href="#/people/{p.user_id}?tab=profile" aria-label={p.author}><Avatar u={{ id: p.user_id, name: p.author, avatar_v: p.avatar_v, bday: p.bday }} size={44} /></a>
          <div class="u-7f784dd"><a href="#/people/{p.user_id}?tab=profile"><b>{p.author}</b></a>{#if p.bday}<span class="small"> <Icon inline name="cake" /></span>{/if}<div class="muted xs">{p.status || p.author_position} · {fmtDateTime(p.created_at)}</div></div>
          <span class="chip u-8c46ff0"><Icon inline name={icon(p.kind)} /> {st('nw_' + p.kind)}</span>
          {#if p.pinned}<span class="amber xs"><Icon inline name="pin" /></span>{/if}
        </div>
        <div class="body">{p.body}</div>
        <div class="row">
          <button class="g-act" class:on={p.liked} onclick={() => like(p)}>♥ {p.likes}</button>
          <button class="g-act" onclick={() => toggle(p)}><Icon inline name="chat" /> {p.comments} · {st('nw_comments')}</button>
          <span class="sp"></span>
          {#if canAnnounce}<button class="g-act" onclick={() => pin(p)}>{p.pinned ? st('nw_unpin') : st('nw_pin')}</button>{/if}
          {#if mine(p)}<button class="g-act" onclick={() => del(p)}>{st('nw_delete')}</button>{/if}
        </div>
        {#if open[p.id]}
          <div class="stack u-555f50d">
            {#each open[p.id] as c}
              <div class="row u-a891081">
                <a href="#/people/{c.user_id}?tab=profile" aria-label={c.author}><Avatar u={{ id: c.user_id, name: c.author, avatar_v: c.avatar_v, bday: c.bday }} size={32} /></a>
                <div class="small u-3922d32"><a href="#/people/{c.user_id}?tab=profile"><b>{c.author}</b></a> <span class="muted xs">{fmtDateTime(c.created_at)}</span><div class="u-28c23e4">{c.body}</div></div>
              </div>
            {/each}
            <form class="row" onsubmit={(e) => { e.preventDefault(); comment(p); }}>
              <input placeholder={st('nw_comment')} maxlength="1000" bind:value={cm[p.id]} autocomplete="off" /><button class="btn sm grad">{st('c_send')}</button></form>
          </div>
        {/if}
      </article>
    {:else}<div class="card"><p class="muted">{st('nw_empty')}</p></div>{/each}
  </div>

  <aside class="stack u-3922d32">
    <!-- Стена признания и Kudos -->
    {#if kudosList.length}
      <section class="card stack u-f3d7ce7">
        <h3 class="card-title">Стена признания (Kudos)</h3>
        {#each kudosList.slice(0, 5) as k}
          <div class="kudos-item">
            <div class="row" style="gap: 8px;">
              <Avatar zoom u={{ id: k.to_user_id, name: k.to_name, avatar_v: k.to_avatar_v, bday: false }} size={32} />
              <div style="flex: 1; min-width: 0;">
                <b class="small">{k.to_name}</b>
                <span class="kudos-badge">{badgeLabel(k.badge)}</span>
              </div>
            </div>
            <p class="small muted" style="margin-top: 4px; font-style: italic;">"{k.comment}"</p>
            <div class="xs muted" style="text-align: right;">от {k.from_name}</div>
          </div>
        {/each}
      </section>
    {/if}

    {#if bd.length}
      <section class="card stack u-f3d7ce7">
        <h3 class="card-title"><Icon inline name="cake" /> {st('nw_bday')}</h3>
        {#each todays as b}
          <a class="row bd today u-38b741b" href="#/chat"><Avatar u={{ ...b, bday: true }} size={40} /><div><b>{b.name}</b><div class="small pill-ok">{st('nw_bday_today')} <Icon inline name="spark" /></div></div></a>
        {/each}
        {#each soon as b}<div class="row bd"><Avatar zoom u={{ ...b, bday: false }} size={34} /><div class="u-7f784dd"><b class="small">{b.name}</b></div><span class="muted small">{md(b.md)}</span></div>{/each}
      </section>
    {/if}
  </aside>
</div>

<!-- Модальное окно отправки благодарности (Kudos) -->
{#if showKudosModal}
  <div class="modal-backdrop" onclick={() => (showKudosModal = false)} role="presentation">
    <div class="modal-box" use:esc={() => (showKudosModal = false)} onclick={(e) => e.stopPropagation()} role="dialog" aria-modal="true">
      <div class="modal-head">
        <h3>Сказать спасибо коллеге</h3>
        <button class="g-act" aria-label={app.lang === "uz" ? "Yopish" : "Закрыть"} onclick={() => (showKudosModal = false)}>✕</button>
      </div>
      <form onsubmit={sendKudos} class="stack" style="gap: 14px; margin-top: 14px;">
        <label class="f">
          <span>Кому:</span>
          <select bind:value={kudosRecipient} required>
            <option value={0}>Выберите коллегу...</option>
            {#each people as p}
              <option value={p.id}>{p.name} ({p.position})</option>
            {/each}
          </select>
        </label>
        <label class="f">
          <span>Бейдж признания:</span>
          <select bind:value={kudosBadge}>
            <option value="star">Звезда</option>
            <option value="rocket">Ракета</option>
            <option value="heart">Душа команды</option>
            <option value="genius">Гений</option>
            <option value="support">Опора</option>
            <option value="hero">Герой</option>
          </select>
        </label>
        <label class="f">
          <span>Слова благодарности:</span>
          <textarea bind:value={kudosText} rows="3" placeholder="За что вы хотите поблагодарить коллегу?" required></textarea>
        </label>
        <div class="row" style="justify-content: flex-end; gap: 8px;">
          <button type="button" class="btn" onclick={() => (showKudosModal = false)}>Отмена</button>
          <button type="submit" class="btn grad" disabled={!kudosRecipient || !kudosText.trim() || kudosBusy}>Отправить спасибо</button>
        </div>
      </form>
    </div>
  </div>
{/if}

<style>
  .nw { display: grid; grid-template-columns: minmax(0, 760px) minmax(240px, 320px); gap: 24px; align-items: start; }
  .ann { border-color: color-mix(in srgb, var(--accent) 45%, var(--border)); background: var(--card-hl); }
  .bd.today { padding: 8px; border-radius: 16px; background: color-mix(in srgb, var(--good) 12%, transparent); }
  .kudos-item { padding: 10px; background: var(--card-2); border-radius: 12px; border: 1px solid var(--border); }
  .kudos-badge { font-size: 11px; font-weight: 700; color: var(--accent); background: color-mix(in srgb, var(--accent) 15%, transparent); padding: 2px 6px; border-radius: 6px; margin-left: 6px; }
  
  .modal-backdrop { position: fixed; inset: 0; background: rgba(0,0,0,.6); backdrop-filter: blur(4px); display: grid; place-items: center; z-index: 100; padding: 16px; }
  .modal-box { background: var(--card); border: 1px solid var(--border); border-radius: 20px; width: 100%; max-width: 480px; padding: 24px; box-shadow: 0 20px 40px rgba(0,0,0,.3); }
  .modal-head { display: flex; align-items: center; justify-content: space-between; }
  
  @media (max-width: 1100px) { .nw { grid-template-columns: minmax(0, 1fr); } .nw aside { order: -1; } }
</style>
