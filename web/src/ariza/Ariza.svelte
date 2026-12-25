<script lang="ts">
  // «Заявки клиентов»: открытые заявки, АКТ запчастей, запросы срока, итоги дня, карта, статистика, рейтинг и запросы в работе. Права и подсчёт — на сервере (server/src/modules/arizalar.ts).
  import './ariza.css';
  import ErrorState from '../components/ErrorState.svelte';
  import EmptyState from '../components/EmptyState.svelte';
  import Lazy from '../components/Lazy.svelte';
  import Skeleton from '../components/Skeleton.svelte';
  import List from './List.svelte';
  import Akt from './Akt.svelte';
  import Eta from './Eta.svelte';
  import Drafts from './Drafts.svelte';
  import { dmy, loadState, st, t } from './core.svelte';

  let { page, focus = '' }: { page: string; focus?: string } = $props();
  const mapLoader = () => import('./Map.svelte');   // контуры областей тяжёлые: только тем, кто открыл карту
  const statsLoader = () => import('./Stats.svelte');
  const dayLoader = () => import('./Day.svelte');
  const serviceLoader = () => import('./Service.svelte');
  const ratingLoader = () => import('./Rating.svelte');
  let error: unknown = $state(null);
  const load = () => { error = null; loadState().catch((e) => (error = e)); };
  load();
</script>

{#if error}<ErrorState {error} retry={load} />
{:else if !st.cur}<Skeleton card rows={6} />
{:else if page === 'import'}<Lazy load={serviceLoader} />
{:else if !st.cur.day}
  <section class="card"><EmptyState title={t('Заявок пока нет', 'Hozircha arizalar yo‘q')} hint={t('Они появятся после переноса данных из дашборда заявок.', 'Arizalar dashboardidan ma’lumot ko‘chirilgach shu yerda ko‘rinadi.')} /></section>
{:else if st.cur.regions === 0}
  <section class="card"><EmptyState title={t('За вами не закреплён ни один регион', 'Sizga birorta hudud biriktirilmagan')} hint={t('Попросите администратора выбрать регионы в вашей карточке.', 'Administratordan kartochkangizda hududlarni belgilashni so‘rang.')} /></section>
{:else}
  {#if st.cur.readOnly}
    <div class="alert info mb-4" role="note">{t(`Только просмотр: это копия дашборда заявок на ${dmy(st.cur.day)}. Запчасти, ответы и статусы пока вносите в дашборде.`, `Faqat ko‘rish: bu arizalar dashboardining ${dmy(st.cur.day)} holatidagi nusxasi. Zapchast, javob va holatlarni hozircha dashboardda kiriting.`)}</div>
  {/if}
  {#if page !== 'drafts' && !st.cur.readOnly && st.cur.sync?.on && st.cur.sync.error}
    <div class="alert mb-4" role="alert">{t(`Заявки не обновляются. ${st.cur.sync.error.ru}`, `Arizalar yangilanmayapti. ${st.cur.sync.error.uz}`)}</div>
  {/if}
  {#if page === 'akt'}<Akt />{:else if page === 'eta'}<Eta {focus} />{:else if page === 'day'}<Lazy load={dayLoader} />{:else if page === 'drafts'}<Drafts />{:else if page === 'map'}<Lazy load={mapLoader} />{:else if page === 'stats'}<Lazy load={statsLoader} />{:else if page === 'rating'}<Lazy load={ratingLoader} />{:else}<List />{/if}
{/if}
