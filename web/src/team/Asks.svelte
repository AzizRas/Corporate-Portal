<script lang="ts">
  // «Нужно согласовать» в обзоре команды: первые заявки с решением в одно нажатие, остальные — во «Входящих».
  import { app } from '../lib/state.svelte';
  import { loadAsks, type Ask } from '../lib/asks';
  import { pt } from './p18n';
  import Avatar from '../components/Avatar.svelte';
  import Skeleton from '../components/Skeleton.svelte';
  let { onchange }: { onchange?: () => void } = $props();
  const T = (ru: string, uz: string) => (app.lang === 'uz' ? uz : ru);
  let items: Ask[] = $state([]), ready = $state(false), failed = $state(false), busy = $state(''), err = $state('');
  async function load() { const r = await loadAsks(); items = r.items; failed = r.failed; ready = true; }
  void load();
  async function yes(a: Ask) { busy = a.key; err = ''; try { await a.decide(true); await load(); onchange?.(); } catch { err = pt('t_err'); await load(); } finally { busy = ''; } }
</script>

<section class="card">
  <div class="pk-ct"><h2>{T('Нужно согласовать', 'Tasdiqlash kerak')}{#if items.length}<em>{items.length}</em>{/if}</h2><a class="pk-lnk" href="#/inbox">{T('Все', 'Barchasi')} →</a></div>
  {#if err}<p class="alert">{err}</p>{/if}
  {#if !ready}<Skeleton rows={2} />
  {:else}
    {#if failed}<p class="alert info">{T('Часть заявок не загрузилась.', 'Arizalarning bir qismi yuklanmadi.')} <button type="button" class="pk-lnk" onclick={load}>{T('Повторить', 'Qayta urinish')}</button></p>{/if}
    {#each items.slice(0, 3) as a (a.key)}
      <div class="ask"><div class="pk-who-l"><Avatar zoom u={{ id: a.uid ?? 0, name: a.name }} size={42} /><div><b>{a.name}</b><small>{a.title} · {a.sub}</small></div></div>
        <div class="pk-acts"><button type="button" class="btn grad sm" disabled={!!busy} onclick={() => yes(a)}>{T('Согласовать', 'Tasdiqlash')}</button><a class="btn sm" href={`#/inbox?id=${a.key}`}>{T('Подробнее', 'Batafsil')}</a></div></div>
    {:else}{#if !failed}<p class="muted">{T('Заявок нет — всё согласовано.', 'Kutayotgan ariza yo‘q.')}</p>{/if}{/each}
  {/if}
</section>

<style>
  .ask { padding: 14px 0; border-top: 1px solid var(--border); } .ask:last-child { padding-bottom: 0; } .ask .pk-acts { margin-top: 12px; } .ask .btn { min-height: 40px; }
</style>
