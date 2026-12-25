<script lang="ts">
  // «Отчёт 2026» (только администратор): заявки из отдельного файла для презентации. К самим заявкам портала не добавляются.
  // Регион: первое нажатие — короткая карточка, второе — подробный отчёт.
  import './map.css';
  import './year.css';
  import { onDestroy, onMount, tick, untrack, type Snippet } from 'svelte';
  import { api } from '../lib/api';
  import { confirmBox } from '../lib/dialog.svelte';
  import ErrorState from '../components/ErrorState.svelte';
  import Panel from './Panel.svelte';
  import { regionPoint } from './motion';
  import Skeleton from '../components/Skeleton.svelte';
  import BrandBar from './BrandBar.svelte';
  import FilePick from './FilePick.svelte';
  import UzMap from './UzMap.svelte';
  import YearList from './YearList.svelte';
  import YearReport from './YearReport.svelte';
  import { playGlobe } from './globe';
  import { playRegions, stopRegions } from './rays';
  import { brandCounts, fmt } from './map-core';
  import { BRAND, brandNames, closing, models, N, ofBrand, placeOf, REGION, total, yearStats, type YearData } from './year-core';
  import { dmy, errText, place, t } from './core.svelte';

  let { regions, tabs }: { regions: { id: number; name: string }[]; tabs: Snippet } = $props();
  let data: YearData | null = $state.raw(null), error: unknown = $state(null), brand = $state(0), selected: number | null = $state(null), open = $state(false), busy = $state(false), msg = $state(''), done = $state('');
  const rows = $derived(data ? ofBrand(data, brand) : []), stats = $derived(yearStats(rows, regions)), names = $derived(data ? brandNames(data) : new Map<number, string>());
  const counts = $derived(brandCounts((data?.rows ?? []).map((r) => ({ brand_id: r[BRAND], n: r[N] })), 'n')), lost = $derived(total(rows) - stats.reduce((n, s) => n + s.open, 0));
  const region = $derived(stats.find((s) => s.id === selected)), mine = $derived(rows.filter((r) => r[REGION] === selected)), days = $derived(closing(mine)), rank = $derived(region ? placeOf(stats, region) : 0);

  async function load() { const d = await api.get<YearData>('/api/ariza/yearly'); data = d; error = null; if (!d.brands.some((b) => b.id === brand)) brand = 0; }
  const retry = () => load().catch((e) => { error = e; });
  let alive = true;
  onMount(() => {
    const page = load().then(async () => {
      await tick();
      return data!.rows.length ? { total: total(data!.rows), regions: stats.map((s) => ({ name: s.name, n: s.open })) } : null;
    });
    playGlobe(page, () => { if (alive && selected === null) void playRegions(stats); }).catch((e: unknown) => { if (alive) error = e; });
  });
  onDestroy(() => { alive = false; stopRegions(); });
  // лучи правят карту напрямую: остановить до того, как Svelte перерисует числа
  $effect.pre(() => { void brand; void selected; void data; untrack(stopRegions); });

  function pick(id: number) {
    last = id;
    if (selected === id) { open = true; return; }
    selected = id;
    document.getElementById('uzmap')?.scrollIntoView({ block: 'center', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
  }
  let last: number | null = null;   // окно уходит в область и после сброса выбора
  const home = () => { open = false; selected = null; };
  async function upload(file: File) {
    busy = true; msg = done = '';
    try {
      const form = new FormData(); form.append('file', file);
      const r = await api.upload('/api/ariza/yearly', form); await load();
      done = t(`В «Отчёт 2026» добавлено заявок: ${fmt(r.loaded)}`, `${fmt(r.loaded)} ta ariza «Hisobot 2026»ga qo‘shildi`);
    } catch (e) { msg = errText(e); } finally { busy = false; }
  }
  async function clear() {
    if (!(await confirmBox(t('Удалить все заявки «Отчёта 2026»? Заявки портала не затрагиваются.', '«Hisobot 2026»dagi barcha arizalar o‘chirilsinmi? Portaldagi arizalarga tegilmaydi.'), { danger: true }))) return;
    msg = done = '';
    try { await api.del('/api/ariza/yearly'); home(); await load(); } catch (e) { msg = errText(e); }
  }
</script>

<svelte:window onkeydown={(e) => { if (e.key === 'Escape' && !open) selected = null; }} />

{#if data?.rows.length}<BrandBar brands={data.brands} {counts} names bind:brand />{/if}
{@render tabs()}
{#if error}<ErrorState {error} {retry} />
{:else if !data}<Skeleton card rows={10} />
{:else}
  <div class="row wrap"><FilePick label={t('Добавить Excel', 'Excel qo‘shish')} hint={t('перетащите или нажмите', 'sudrab tashlang yoki bosing')} {busy} onfile={upload} />
    {#if data.rows.length}<button type="button" class="btn sm danger" onclick={clear}>{t('Очистить', 'Tozalash')}</button>{/if}
    {#if data.from && data.to}<span class="muted small">{t(`Заявки, принятые ${dmy(data.from)} – ${dmy(data.to)}`, `${dmy(data.from)} – ${dmy(data.to)} orasida kelgan arizalar`)}</span>{/if}</div>
  {#if msg}<p class="alert" role="alert">{msg}</p>{/if}{#if done}<p class="alert ok" role="status">{done}</p>{/if}
  {#if !data.rows.length}<div class="card"><h2>{t('Файл для отчёта не загружен', 'Hisobot uchun fayl yuklanmagan')}</h2><p class="muted">{t('Загрузите его кнопкой «Добавить Excel». К заявкам портала эти заявки не добавляются.', '«Excel qo‘shish» orqali yuklang. Bu arizalar portaldagi arizalarga qo‘shilmaydi.')}</p></div>
  {:else}
    <section class="card mapcard hud m-year"><div class="mapgrid">
      <div class="mapmain"><UzMap rows={stats} metric="year" {selected} onpick={pick} onarrive={() => {}} /><p class="maplegend">{t('Всего заявок', 'Jami arizalar soni')}</p></div>
      <aside class="maprank" aria-label={t('Рейтинг моделей', 'Modellar reytingi')}><h3><span>{t('Модели', 'Modellar')}</span><small>{t('чаще всего в сервисе', 'eng ko‘p servisda')}</small></h3><YearList rows={models(rows, names, 15)} rank /></aside></div>
      {#if region}<div class="yearcard" role="status"><span class="place p{rank}">{t(`${rank}-е место`, `${rank}-o‘rin`)}</span><h3>{place(region.name)}</h3><b>{fmt(region.open)}</b><small>{t('заявок', 'ta ariza')} · {total(rows) ? Math.round((100 * region.open) / total(rows)) : 0}%</small>
        <dl><dt>{t('Чаще всего в сервисе', 'Eng ko‘p servisda')}</dt><dd>{models(mine, names, 1)[0]?.[0] ?? '—'}</dd><dt>P0</dt><dd>{fmt(region.p0)}</dd><dt>{t('Медиана закрытия', 'Yopilish medianasi')}</dt><dd>{days === null ? '—' : `${fmt(days)} ${t('дн.', 'kun')}`}</dd></dl>
        <p>{t('Для подробного отчёта нажмите на регион ещё раз', 'Batafsil hisobot uchun hududni yana bir marta bosing')}</p><button type="button" class="btn sm" onclick={home}>← {t('Весь Узбекистан', 'Butun O‘zbekiston')}</button></div>{/if}
    </section>
    <section class="card yreport"><h2>{t('Весь Узбекистан', 'Butun O‘zbekiston')}{#if lost}<small>{t(`заявок без региона: ${fmt(lost)}, на карте их нет`, `${fmt(lost)} ta arizaning filiali hududga biriktirilmagan: xaritada yo‘q`)}</small>{/if}</h2><YearReport {rows} {data} /></section>
  {/if}
{/if}

{#snippet back()}<button class="btn sm" onclick={home}>← {t('Весь Узбекистан', 'Butun O‘zbekiston')}</button>{/snippet}
{#if open && region && data}<Panel title={back} from={() => regionPoint(last)} onclose={home}><div class="azm yreport"><h2>{place(region.name)}<small>{t(`${rank}-е место из ${stats.length} по числу заявок`, `arizalar soni bo‘yicha ${stats.length} ta hududdan ${rank}-o‘rin`)}</small></h2><YearReport rows={mine} {data} /></div></Panel>{/if}
