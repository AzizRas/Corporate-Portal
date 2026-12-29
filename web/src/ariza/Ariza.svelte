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
  import Opinions from './Opinions.svelte';
  import Drafts from './Drafts.svelte';
  import Head from './Head.svelte';
  import { dmy, isManager, loadState, role, st, t } from './core.svelte';

  let { page, focus = '' }: { page: string; focus?: string } = $props();
  const mapLoader = () => import('./Map.svelte');   // контуры областей тяжёлые: только тем, кто открыл карту
  const statsLoader = () => import('./Stats.svelte');
  const dayLoader = () => import('./Day.svelte');
  const loadLoader = () => import('./Load.svelte');
  const peopleLoader = () => import('./Managers.svelte');
  const refsLoader = () => import('./Refs.svelte');
  const auditLoader = () => import('./History.svelte');
  const ratingLoader = () => import('./Rating.svelte');
  // «Мои заявки» — страница менеджера; у остальных список открывается из «Обзора»
  const view = $derived(page === 'list' && !isManager() ? (role() === 'operator' ? 'eta' : role() === 'akt' ? 'akt' : 'day') : page);
  const HEADS: Record<string, () => [string, string]> = {
    list: () => [t('Мои заявки', 'Mening arizalarim'), ''],
    drafts: () => [t('В процессе', 'Jarayondagi'), t('Запросы в работе, как в DCRM: в общие заявки не входят', 'Jarayondagi so‘rovlar · DCRM’dagidek, umumiy arizalarga qo‘shilmaydi')],
    eta: () => [t('Запросы', 'So‘rovlar'), t('Запросы срока от операторов', 'Operatorlarning muddat so‘rovlari')],
    map: () => [t('Карта', 'Xarita'), day()], stats: () => [t('Статистика', 'Statistika'), day()], rating: () => [t('Доска рейтинга', 'Reyting doskasi'), ''],
    akt: () => [t('АКТ', 'AKT'), ['admin', 'senior', 'akt'].includes(st.cur!.role) ? t('Не найденные запчасти по открытым заявкам', 'Ochiq arizalardagi topilmagan zapchastlar') : t('Не найденные запчасти', 'Topilmagan zapchastlar')],
    report: () => [t('Отчёт', 'Hisobot'), t('Запчасти, внесённые менеджерами, и их состояние', 'Menejerlar kiritgan zapchastlar va ularning holati')],
    import: () => [t('Загрузка', 'Yuklash'), t('Файл DCRM можно загружать в любое время, хоть несколько раз в день', 'DCRM faylini istalgan payt yuklang: kuniga bir necha marta ham bo‘ladi')],
    settings: () => [t('Настройки', 'Sozlamalar'), t('Регионы, бренды и филиалы. Без отметки «Активен» запись уходит в архив, прежние числа сохраняются.', 'Hududlar, brendlar va filiallar. Faol belgisi olinsa, arxivga o‘tadi (eski sonlar saqlanadi).')],
    audit: () => [t('История', 'Tarix'), t('Изменения в заявках', 'Tizimdagi o‘zgarishlar')],
  };
  const day = () => (st.cur?.day ? t(`На ${dmy(st.cur.day)}`, `${dmy(st.cur.day)} holati`) : '');
  let error: unknown = $state(null);
  const load = () => { error = null; loadState().catch((e) => (error = e)); };
  load();
</script>

{#snippet head()}{@const h = HEADS[view]?.()}{#if h}<Head title={h[0]} sub={h[1]} />{/if}{/snippet}

{#if error}<ErrorState {error} retry={load} />
{:else if !st.cur}<Skeleton card rows={6} />
{:else if page === 'import'}{@render head()}<Lazy load={loadLoader} />{:else if page === 'managers'}<Lazy load={peopleLoader} />{:else if page === 'settings'}{@render head()}<Lazy load={refsLoader} />{:else if page === 'audit'}{@render head()}<Lazy load={auditLoader} />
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
  {#if view !== 'day'}{@render head()}{/if}
  {#if view === 'akt'}<Akt view="akt" {focus} />{:else if view === 'report'}<Akt view="rest" />{:else if view === 'eta'}<Opinions mine={role() === 'operator'} /><Eta {focus} />{:else if view === 'day'}<Lazy load={dayLoader} />{:else if view === 'drafts'}{#key focus}<Drafts {focus} />{/key}{:else if view === 'map'}<Lazy load={mapLoader} />{:else if view === 'stats'}<Lazy load={statsLoader} />{:else if view === 'rating'}<Lazy load={ratingLoader} />{:else}<List />{/if}
{/if}
