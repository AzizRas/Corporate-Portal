<script lang="ts">
  import { onDestroy } from 'svelte';
  import Icon from '../components/Icon.svelte';
  import { api } from '../lib/api';
  import { app, colleaguePreview, go, lead, has } from '../lib/state.svelte';
  import Avatar from '../components/Avatar.svelte';

  type Person = { id: number; name: string; position: string; avatar_v: number; dept_ru?: string; dept_uz?: string; last_active_at?: string };
  let { id, preview = false }: { id: number; preview?: boolean } = $props();
  let destroyed = false;
  onDestroy(() => { destroyed = true; });
  let person = $state<Person | null>(null), unavailable = $state(false), busy = $state(false), failed = $state(false), now = $state(Date.now());
  const uz = $derived(app.lang === 'uz');

  $effect(() => {
    const userId = id;
    let closed = false;
    person = null; unavailable = false; failed = false;
    const load = () => api.get<{ person: Person }>(`/api/people/${userId}/profile`).then((r) => {
      if (!closed) { person = r.person; now = Date.now(); unavailable = false; }
    }).catch(() => { if (!closed) { person = null; unavailable = true; } });
    void load();
    const timer = setInterval(load, 60_000);
    return () => { closed = true; clearInterval(timer); };
  });

  function presence(at: string) {
    const minutes = Math.max(0, Math.floor((now - Date.parse(at)) / 60_000));
    if (minutes < 2) return uz ? 'Onlayn' : 'В сети';
    const unit = minutes < 60 ? 'minute' : minutes < 1440 ? 'hour' : 'day';
    const ago = unit === 'minute' ? minutes : unit === 'hour' ? Math.floor(minutes / 60) : Math.floor(minutes / 1440);
    return (uz ? 'Faol bo‘lgan: ' : 'Активность: ') + new Intl.RelativeTimeFormat(uz ? 'uz' : 'ru', { numeric: 'auto' }).format(-ago, unit);
  }

  async function message() {
    if (busy || !person) return;
    const peer = person.id;
    busy = true; failed = false;
    try {
      const { channel } = await api.post<{ channel: string }>('/api/chat/dm', { user_id: peer });
      if (!destroyed && id === peer) {
        if (preview) colleaguePreview.id = null;
        go(`/chat/${encodeURIComponent(channel)}`);
      }
    } catch { if (!destroyed && id === peer) failed = true; }
    finally { busy = false; }
  }
</script>

{#if !preview}<a href="#/people">{uz ? '← Hamkasblar' : '← Коллеги'}</a>{/if}
<section class="colleague" class:preview class:card={!preview}>
  {#if unavailable}
    <p class="alert" role="alert">{uz ? 'Bu profil ochilmadi.' : 'Этот профиль недоступен.'}</p>
  {:else if person}
    <header>
      <Avatar u={person} size={84} />
      <h1>{person.name}</h1>
      {#if person.last_active_at}
        <time class="presence small" class:online={now - Date.parse(person.last_active_at) < 120_000} datetime={person.last_active_at}>{presence(person.last_active_at)}</time>
      {/if}
    </header>

    {#if person.id !== app.user?.id}
      <div class="actions">
        <button class="btn grad" disabled={busy} onclick={message}><Icon inline name="chat" /> {uz ? 'Xabar yozish' : 'Написать сообщение'}</button>
        {#if lead() || has('hr', 'admin')}<a class="btn" href="#/team/{person.id}">{uz ? 'Ish kartasi' : 'Рабочая карточка'}</a>{/if}
      </div>
      {#if failed}<p class="alert" role="alert">{uz ? 'Shaxsiy chatni ochib bo‘lmadi.' : 'Не удалось открыть личный чат.'}</p>{/if}
    {/if}

    {#if person.position || person.dept_ru || person.dept_uz}
      <dl>
        {#if person.position}
          <div><dt>{uz ? 'Lavozim' : 'Должность'}</dt><dd>{person.position}</dd></div>
        {/if}
        {#if person.dept_ru || person.dept_uz}
          <div><dt>{uz ? 'Bo‘lim' : 'Подразделение'}</dt><dd>{uz ? person.dept_uz || person.dept_ru : person.dept_ru || person.dept_uz}</dd></div>
        {/if}
      </dl>
    {/if}
  {:else}
    <p role="status" aria-label={uz ? 'Yuklanmoqda' : 'Загрузка'}><span class="spin"></span></p>
  {/if}
</section>

<style>
  .colleague { display: grid; gap: 20px; margin-top: 16px; max-width: 620px; }
  .preview { margin: 0; padding: 28px 24px 24px; }
  header { display: grid; justify-items: start; gap: 8px; }
  .preview header { justify-items: center; text-align: center; padding-inline: 24px; }
  h1 { margin: 0; font-size: 1.45rem; overflow-wrap: anywhere; }
  p, dl, dd { margin: 0; }
  .presence, dt { color: var(--muted); }
  .online { color: var(--accent); }
  .actions { display: flex; flex-wrap: wrap; gap: 8px; }
  .preview .actions { justify-content: center; }
  dl { display: grid; gap: 12px; border-top: 1px solid var(--border); padding-top: 16px; }
  dt { font-size: .8rem; }
  dd { margin-top: 3px; overflow-wrap: anywhere; }
</style>
