<script lang="ts">
  // Карта руководителя: незакрытые заявки двумя цветами. Один вид и у администратора (Leader.svelte), и на странице без входа (Rahbar.svelte).
  import type { Snippet } from 'svelte';
  import './map.css';
  import './year.css';
  import BrandBar from './BrandBar.svelte';
  import Split from './Split.svelte';
  import UzMap from './UzMap.svelte';
  import { fmt, sumOpen } from './map-core';
  import { brandRank, chosen, isEmpty, leaderStats, type LeaderData } from './leader-core';
  import { t } from './core.svelte';

  let { data, brand = $bindable(), head }: { data: LeaderData; brand: number; head?: Snippet } = $props();
  let selected: number | null = $state(null);
  const own = $derived(data.brands.find((b) => b.id === brand)), all = $derived(sumOpen(chosen(data, brand))), rows = $derived(leaderStats(data, brand)), order = $derived(brandRank(data));
  // у бренда со своим файлом — время файла: вместе с системой он не обновляется
  const time = $derived(own?.uploaded ? t(`Файл ${own.name}: ${own.uploaded}`, `${own.name} fayli: ${own.uploaded}`) : data.updated ? t(`Обновлено: ${data.updated}`, `Yangilangan: ${data.updated}`) : '');
  function pick(id: number) {
    selected = selected === id ? null : id;
    const map = document.getElementById('uzmap'), box = map?.getBoundingClientRect();
    if (selected !== null && box && (box.top < 0 || box.bottom > innerHeight)) map!.scrollIntoView({ block: 'center', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
  }
  const outside = (e: MouseEvent) => { if (selected !== null && !(e.target as Element).closest('[data-region], .brandbar, .maprank')) selected = null; };
</script>

<svelte:window onclick={outside} onkeydown={(e) => { if (e.key === 'Escape') selected = null; }} />

{#if isEmpty(data)}{@render head?.()}<div class="card"><h2>{t('Данные ещё не загружены', 'Ma’lumot hali yuklanmagan')}</h2></div>
{:else}
  <BrandBar brands={data.brands} bind:brand />
  {@render head?.()}
  <section class="card mapcard hud m-open intro"><div class="mapgrid">
    <div class="mapmain">
      <div class="leadabout" role="note"><b class="days" aria-hidden="true">{data.days}+</b><div><b>{t('Что такое просрочка?', 'Kechikish nima?')}</b>
        <p>{t(`Заявка, принятая ${data.days} дней назад или раньше и ещё не закрытая.`, `Qabul qilinganiga ${data.days} kun yoki undan ko‘p bo‘lgan, lekin hali yopilmagan ariza.`)}</p>
        <p class="maplegend leadkey"><span class="ok">{t(`В срок: меньше ${data.days} дней`, `Ochiq: ${data.days} kundan kam, hali muddatida`)}</span><span class="late">{t(`Просрочено: ${data.days} дней и больше`, `Kechikkan: ${data.days} kun va undan ko‘p`)}</span></p></div></div>
      <div class="leadmap"><UzMap {rows} metric="open" {selected} onpick={pick} onarrive={() => {}} />{#if selected !== null}<button type="button" class="btn sm leadback" onclick={() => (selected = null)}>← {t('Весь Узбекистан', 'Butun O‘zbekiston')}</button>{/if}</div>
      <p class="maplegend leadkey"><span class="ok">{t('В срок', 'Ochiq')}</span><span class="late">{t('Просрочено', 'Kechikkan')}</span></p>
    </div>
    <aside class="maprank" aria-label={t('Рейтинг брендов', 'Brendlar reytingi')}>
      <div class="leadsum"><h3><span>{own?.name ?? t('Все бренды', 'Barcha brendlar')}</span><b>{t(`Всего заявок: ${fmt(all.open)}`, `Jami: ${fmt(all.open)} ta ariza`)}</b></h3><Split s={all} /></div>
      <small class="muted">{t('По числу просроченных', 'Kechikkanlar soni bo‘yicha')}</small>
      {#each order as s, i (s.id)}<button type="button" aria-current={s.id === brand ? 'true' : undefined} onclick={() => (brand = s.id)}><i>{i + 1}</i><span>{s.name}<Split {s} /></span><b>{fmt(s.open)}</b></button>{/each}
    </aside></div></section>
  {#if time}<p class="muted small">{time}</p>{/if}
{/if}
