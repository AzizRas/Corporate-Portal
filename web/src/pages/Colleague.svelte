<script lang="ts">
  import { api } from '../lib/api';
  import { app, go, lead, has } from '../lib/state.svelte';
  import Avatar from '../components/Avatar.svelte';

  type Person = { id: number; name: string; position: string; avatar_v: number; dept_ru?: string; dept_uz?: string; last_active_at?: string };
  let { id }: { id: number } = $props();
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
      if (id === peer) go(`/chat/${encodeURIComponent(channel)}`);
    } catch { if (id === peer) failed = true; }
    finally { busy = false; }
  }
</script>

<a href="#/people">{uz ? '← Hamkasblar' : '← Коллеги'}</a>
{#if unavailable}
  <p class="alert">{uz ? 'Bu profil ochilmadi.' : 'Этот профиль недоступен.'}</p>
{:else if person}
  <section class="card stack colleague">
    <div class="row wrap">
      <Avatar u={person} size={72} />
      <div>
        <h1>{person.name}</h1>
        {#if person.position}<p>{person.position}</p>{/if}
        {#if person.dept_ru || person.dept_uz}<p class="muted">{uz ? person.dept_uz || person.dept_ru : person.dept_ru || person.dept_uz}</p>{/if}
        {#if person.last_active_at}<p class="muted small">{presence(person.last_active_at)}</p>{/if}
      </div>
    </div>
    {#if person.id !== app.user?.id}
      <div class="row wrap">
        <button class="btn grad" disabled={busy} onclick={message}>{uz ? 'Xabar yozish' : 'Написать сообщение'}</button>
        {#if lead() || has('hr', 'admin')}<a class="btn" href="#/team/{person.id}">{uz ? 'Ish kartasi' : 'Рабочая карточка'}</a>{/if}
      </div>
      {#if failed}<p class="alert" role="alert">{uz ? 'Shaxsiy chatni ochib bo‘lmadi.' : 'Не удалось открыть личный чат.'}</p>{/if}
    {/if}
  </section>
{:else}
  <p aria-label={uz ? 'Yuklanmoqda' : 'Загрузка'}><span class="spin"></span></p>
{/if}

<style>
  .colleague { margin-top: 16px; max-width: 620px; }
  .colleague h1, .colleague p { margin: 0; }
</style>
