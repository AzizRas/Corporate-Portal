<script lang="ts">
  // Подробный отчёт по выбранным заявкам: вся страна или один регион.
  import Months from './Months.svelte';
  import YearList from './YearList.svelte';
  import { fmt } from './map-core';
  import { BRAND, brandNames, BROKEN, closing, models, P0, PRODUCT, top, total, type YearData, type YearRow } from './year-core';
  import { t } from './core.svelte';
  let { rows, data }: { rows: YearRow[]; data: YearData } = $props();
  const names = $derived(brandNames(data)), all = $derived(total(rows)), days = $derived(closing(rows)), broken = $derived(top(rows, (r) => r[BROKEN])), known = $derived(broken.reduce((n, [, x]) => n + x, 0));
</script>

{#if !all}<p class="muted">{t('В этом разрезе заявок нет.', 'Bu kesimda ariza yo‘q.')}</p>
{:else}
  <div class="yfacts"><div>{t('Всего заявок', 'Jami ariza')}<b>{fmt(all)}</b></div><div>P0<b>{fmt(total(rows.filter((r) => r[P0])))}</b></div><div>{t('Медиана закрытия, дней', 'Yopilish medianasi, kun')}<b>{days === null ? '—' : fmt(days)}</b></div></div>
  <div class="ygrid">
    <section><h3>{t('Доля брендов', 'Brendlar ulushi')}</h3><YearList rows={top(rows, (r) => names.get(r[BRAND]))} total={all} /></section>
    <section><h3>{t('Виды техники', 'Texnika turlari')}</h3><YearList rows={top(rows, (r) => r[PRODUCT]).slice(0, 10)} total={all} /></section>
    <section><h3>{t('Чаще всего в сервисе', 'Eng ko‘p servisga tushgan modellar')}</h3><YearList rows={models(rows, names, 10)} rank /></section>
    <section><h3>{t('Что сломано', 'Nima buzilgan')}<small>{t(`указано в ${fmt(known)} заявках`, `${fmt(known)} ta arizada ko‘rsatilgan`)}</small></h3><YearList rows={broken.slice(0, 10)} total={known} /></section>
    <section class="wide"><h3>{t('Заявки по месяцам', 'Oylar bo‘yicha kelgan arizalar')}</h3><Months {rows} from={data.from!} to={data.to!} /></section>
  </div>
{/if}
