<script lang="ts">
  // Страница руководителя без входа: /rahbar#ключ. Только просмотр, обновляется раз в 5 минут и при возврате на вкладку.
  import { onDestroy } from 'svelte';
  import { app, setLang } from '../lib/state.svelte';
  import LeaderMap from './LeaderMap.svelte';
  import type { LeaderBrand, LeaderData } from './leader-core';
  import { t } from './core.svelte';

  let data: LeaderData | null = $state.raw(null), problem: '' | 'link' | 'net' | 'server' = $state(''), brand = $state(0), seq = 0;
  const get = (url: string) => fetch(url, { headers: { 'x-leader-key': location.hash.slice(1) } });
  const logos = new Map<string, string>();   // «id:версия» → адрес картинки: к обычному <img> заголовок не добавить
  async function withLogo(b: LeaderBrand): Promise<LeaderBrand> {
    if (!b.logo) return b;
    const key = `${b.id}:${b.logo}`;
    if (!logos.has(key)) {
      const r = await get(`/api/ariza/leader/logo/${b.id}`).catch(() => null);
      if (!r?.ok) return { ...b, logo: null };
      logos.set(key, URL.createObjectURL(await r.blob()));
    }
    return { ...b, src: logos.get(key) };
  }
  async function load() {
    const mine = ++seq;
    let status = 0;
    try {
      const r = await get('/api/ariza/leader/view'); status = r.status;
      if (!r.ok) throw new Error(String(status));
      const d: LeaderData = await r.json(); d.brands = await Promise.all(d.brands.map(withLogo));
      if (mine !== seq) return;
      if (JSON.stringify(d) !== JSON.stringify(data)) data = d;
      if (!d.brands.some((b) => b.id === brand)) brand = 0;
      problem = '';
    } catch {
      if (mine !== seq) return;
      // связь пропала — остаются последние данные; ссылку отозвали — страница закрывается
      if (data && status !== 401) return;
      data = null; problem = status === 401 ? 'link' : status ? 'server' : 'net';
    }
  }
  load();
  const visible = () => { if (!document.hidden) void load(); };
  const every = setInterval(visible, 5 * 60_000);
  onDestroy(() => clearInterval(every));
  $effect(() => { document.title = t('Контроль открытых заявок', 'Ochiq arizalar nazorati'); document.documentElement.lang = app.lang; });
</script>

<svelte:window onhashchange={() => { data = null; void load(); }} />
<svelte:document onvisibilitychange={visible} />

<main class="azm stack rahbar">
  <div class="row"><h1>{t('Контроль открытых заявок', 'Ochiq arizalar nazorati')}</h1><button type="button" class="btn sm az-end" onclick={() => setLang(app.lang === 'uz' ? 'ru' : 'uz')}>{app.lang === 'uz' ? 'Русский' : 'O‘zbekcha'}</button></div>
  {#if data}<LeaderMap {data} bind:brand />
  {:else if problem}<div class="card" role="alert"><p>{problem === 'link' ? t('Ссылка устарела или неверна. Попросите новую у администратора.', 'Havola eskirgan yoki noto‘g‘ri. Yangisini administratordan so‘rang.') : problem === 'net' ? t('Нет связи. Проверьте интернет.', 'Aloqa yo‘q. Internetni tekshiring.') : t('Сервер временно не отвечает.', 'Server vaqtincha javob bermayapti.')}</p><button type="button" class="btn" onclick={load}>{t('Повторить', 'Qayta urinish')}</button></div>
  {:else}<span class="spin"></span>{/if}
</main>
