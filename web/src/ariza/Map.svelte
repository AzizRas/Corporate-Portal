<script lang="ts">
  // Карта заявок: скорость, открытые и просроченные, P0, запчасти, запросы срока. Правила и числа — как в дашборде (map-core.ts), карта — UzMap.svelte.
  import './map.css';
  import { onDestroy } from 'svelte';
  import { api } from '../lib/api';
  import { useLive } from '../lib/live.svelte';
  import ErrorState from '../components/ErrorState.svelte';
  import Skeleton from '../components/Skeleton.svelte';
  import Modal from '../components/Modal.svelte';
  import BrandBar from './BrandBar.svelte';
  import EtaCard from './EtaCard.svelte';
  import Eta from './Eta.svelte';
  import EtaInbox from './EtaInbox.svelte';
  import Find from './Find.svelte';
  import Panel from './Panel.svelte';
  import { enter, regionPoint } from './motion';
  import List from './List.svelte';
  import MapLead from './MapLead.svelte';
  import MapRegion from './MapRegion.svelte';
  import PartsRegion from './PartsRegion.svelte';
  import Split from './Split.svelte';
  import UzMap from './UzMap.svelte';
  import Lazy from '../components/Lazy.svelte';
  import { BANDS, brandCounts, brokenRows, firstMetric, fmt, isLate, LATE_HOURS, metricsFor, onlyRows, partsByRegion, PERIOD, QUIET, rankRows, regionStats, step, STEPS, sumOpen, text, value, WINDOW, type Metric, type Only, type Row } from './map-core';
  import { canAsk, dmy, place, role, speedText, t } from './core.svelte';

  const metrics = metricsFor(role()), lead = ['admin', 'senior', 'supervisor'].includes(role()), seesEtas = canAsk(), seesParts = metrics.includes('parts');
  let metric: Metric = $state(firstMetric(role())), brand = $state(0), selected: number | null = $state(null), opened: number | null = $state(null), only: Only | null = $state(null);
  let list: { regions: number[]; late?: boolean; p0?: boolean } | null = $state(null), card: any = $state(null);
  let data: any = $state.raw(null), parts: any[] = $state.raw([]), etas: Record<string, any[]> = $state.raw({ pending: [], answered: [], fresh: [], closed: [] }), speed: Map<string, any> = $state.raw(new Map()), error: unknown = $state(null);

  async function load() {
    try {
      const [d, p, e, s] = await Promise.all([api.get('/api/ariza/map'), seesParts ? api.get('/api/ariza/parts/summary') : null, seesEtas ? api.get('/api/ariza/eta') : null, seesEtas ? api.get('/api/ariza/eta/speed') : null]);
      if (p) parts = p.rows;
      if (e) etas = e;
      if (s) speed = new Map(s.rows.map((x: any) => [x.manager.trim().toLowerCase(), x]));
      data = d; error = null;
    } catch (e) { if (!data) error = e; }
  }
  load();
  // события идут пачками (загрузка, ответы): карта перечитывается один раз
  let timer: ReturnType<typeof setTimeout> | undefined;
  useLive('ariza', () => { clearTimeout(timer); timer = setTimeout(load, 800); });
  onDestroy(() => clearTimeout(timer));

  const NAMES: Record<Metric, () => string> = { days: () => t('Скорость', 'Tezlik'), open: () => t('Открытые и просроченные', 'Ochiq va kechikish'), p0: () => 'P0', parts: () => t('Запчасти', 'Zapchast'), etas: () => t('Запросы срока', 'So‘rovlar'), year: () => t('Отчёт 2026', 'Hisobot 2026'), leader: () => t('Руководителю', 'Rahbar') };
  // отдельные разделы карты: свои данные и свои бренды
  const yearLoader = () => import('./Year.svelte'), leaderLoader = () => import('./Leader.svelte');
  const NOTES: Partial<Record<Metric, () => string>> = {
    days: () => t('За сколько дней закрывается половина заявок', 'Arizalarning yarmi necha kunda yopiladi'), open: () => '', p0: () => t('Открытые заявки P0', 'Ochiq P0 arizalar'),
    parts: () => t('Сколько запчастей нужно, штук', 'Kerak zapchastlar soni, dona'), etas: () => t(`Запросы ждут ответа. Цвет — сколько ждут дольше ${LATE_HOURS} часов`, `Javob kutayotgan so‘rovlar. Rang: ${LATE_HOURS} soatdan oshganlari soni`),
  };
  const byBrand = (r: any) => !brand || r.brandId === brand;
  const broken = $derived(data ? brokenRows(etas.pending, etas.answered, data.today).filter(byBrand) : []);
  const pending = $derived(etas.pending.filter(byBrand));
  const regions = $derived<Row[]>(!data ? [] : regionStats(data, brand).map((s) => {
    const mine = pending.filter((r) => r.regionId === s.id);
    return { ...s, etas: mine.length, late: mine.filter(isLate).length, urgent: mine.filter((r) => r.category === 'urgent').length, broken: broken.filter((r) => r.regionId === s.id).length, requests: 0 };
  }));
  const rows = $derived<Row[]>(metric !== 'parts' ? regions : regions.map((s) => ({ ...s, ...partsByRegion(parts, s.id, brand) })));
  const counts = $derived(data ? (metric === 'parts' ? brandCounts(parts, 'qty') : brandCounts(data.current, 'open')) : new Map<number, number>());
  const cells = $derived(data ? data.cells.filter((c: any) => !brand || c.brand_id === brand) : []);
  const lost = $derived(sumOpen(cells.filter((c: any) => c.region_id === 0)));
  const brandName = $derived(data?.brands.find((b: any) => b.id === brand)?.name ?? '');
  const totals = $derived(data ? (Object.fromEntries((['all', 'late', 'broken', 'urgent'] as Only[]).map((k) => [k, onlyRows(k, etas.pending, etas.answered, data.today).filter(byBrand).length])) as Record<Only, number>) : { all: 0, late: 0, broken: 0, urgent: 0 });
  // ответы, которые ждут вас: непрочитанные и те, где ход за вами
  const inbox = $derived([...new Map([...etas.fresh, ...[...etas.pending, ...etas.answered].filter((r) => r.turn === 'reply')].filter(byBrand).map((r) => [r.id, r])).values()]);

  const ranking = $derived(metric === 'open' ? [...rows].sort((a, b) => b.overdue - a.overdue || b.open - a.open) : rankRows(rows, metric));
  const quiet = (s: Row) => metric === 'days' && QUIET.includes(s.name);
  const size = (s: Row) => (metric === 'days' ? Math.min(WINDOW, s.days ?? 0) : value(s, metric) ?? 0);
  const top = $derived(Math.max(0, ...ranking.map(size)));
  const max = $derived(Math.max(0, ...rows.map((s) => value(s, metric) ?? 0)));
  const bands = $derived(BANDS.map((to, i) => (i === 0 ? t(`до ${to}`, `${to} gacha`) : to === Infinity ? t(`больше ${BANDS[i - 1]}`, `${BANDS[i - 1]} dan ko‘p`) : BANDS[i - 1] + 1 === to ? String(to) : `${BANDS[i - 1] + 1}–${to}`)));
  const edge = (i: number) => fmt(Math.round((max * i) / STEPS));
  const region = $derived(regions.find((r) => r.id === opened));
  const waiting = $derived(pending.filter((r) => !opened || r.regionId === opened).length);

  const setMetric = (m: Metric) => { metric = m; selected = opened = null; };
  const pick = (id: number) => {
    document.getElementById('uzmap')?.scrollIntoView({ block: 'center', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
    last = id;
    if (selected === id) opened = id; else selected = id;
  };
  /** Последняя выбранная область: окно уходит в неё и после сброса выбора. */
  let last: number | null = null;
  const from = () => regionPoint(last);
  const close = () => { opened = selected = null; only = null; };
</script>

{#snippet tabs()}
  <div class="tabs">{#each metrics as m (m)}<button class:on={metric === m} aria-pressed={metric === m} onclick={() => setMetric(m)}>{NAMES[m]()}{#if m === 'etas' && pending.length}&nbsp;<em class="az-badge">{pending.length}</em>{/if}</button>{/each}</div>
{/snippet}

{#if error}<ErrorState {error} retry={load} />
{:else if !data}<Skeleton card rows={10} />
{:else}
  <div class="azm stack" use:enter>
    {#if metric === 'year'}<Lazy load={yearLoader} regions={data.regions} {tabs} />
    {:else if metric === 'leader'}<Lazy load={leaderLoader} {tabs} />
    {:else}
    <BrandBar brands={data.brands} {counts} bind:brand />
    {#if role() === 'brand'}{@render tabs()}{:else}<Find changed={load} lead={tabs} />{/if}
    {#if metric === 'parts'}<p class="muted">{t('Ещё не выданные запчасти (без отменённых), только по открытым сейчас заявкам. Всего:', 'Hali berilmagan zapchastlar (bekor qilinganlarsiz), faqat hozir ochiq arizalar bo‘yicha. Jami:')} <b>{fmt(sumOpen(rows).open)}</b> {t('шт. Список — в разделах «АКТ» и «Отчёт»; статус меняет региональный менеджер.', 'dona. Ro‘yxat «AKT» va «Hisobot» bo‘limlarida; holatni region menejer o‘zgartiradi.')}</p>{/if}
    {#if metric === 'etas' && lead && inbox.length}<EtaInbox {inbox} oncard={(r) => (card = r)} />{/if}
    <section class="card mapcard intro m-{metric}" class:hud={metric !== 'parts'}>
      <div class="mapgrid">
        <div class="mapmain">
          {#key metric}<UzMap {rows} {metric} {selected} onpick={pick} onarrive={(id) => { last = id; opened = id; }} />{/key}
          {#if metric === 'open'}<p class="maplegend leadkey"><span class="ok">{t('В срок', 'Ochiq')}</span><span class="late">{t('Просрочено', 'Kechikkan')}</span></p>
          {:else}<div class="maplegend"><span>{NOTES[metric]?.()}{#if metric === 'days'}<small class="trendkey"><b class="better">▼</b> {t('быстрее', 'tezlashyapti')} <b class="worse">▲</b> {t('медленнее', 'sekinlashyapti')} ({t(`чем ${PERIOD} дней назад`, `${PERIOD} kun oldingiga nisbatan`)})</small>{/if}</span>
            <span class="scale">{#if metric === 'days'}{#each bands as b, i (i)}<span><i class="sw q{i}"></i><small>{b}</small></span>{/each}{:else if max}{#each { length: STEPS } as _, i (i)}<span><i class="sw q{i}"></i><small>{edge(i)}–{edge(i + 1)}</small></span>{/each}{:else}<small>{t('везде 0', 'hammasi 0')}</small>{/if}</span></div>{/if}
        </div>
        {#if metric !== 'parts'}<aside class="maprank" aria-label={t('Рейтинг регионов', 'Hududlar reytingi')}>
          {#if metric === 'open'}{@const all = sumOpen([...rows, lost])}
            <div class="leadsum"><h3><span>{brandName || t('Все бренды', 'Barcha brendlar')}</span><b>{t(`Всего: ${fmt(all.open)} заявок`, `Jami: ${fmt(all.open)} ta ariza`)}</b></h3><Split s={all} /></div>
          {:else}<h3><span>{NAMES[metric]()}</span><small>{metric === 'etas' ? t(`всего ждут: ${pending.length}, сверху самые просроченные`, `jami ${pending.length} ta kutmoqda, eng kechikkani tepada`) : t('сверху самые высокие', 'eng yuqorisi tepada')}</small></h3>{/if}
          {#each ranking as s, i (s.id)}
            <button type="button" aria-current={s.id === selected ? 'true' : undefined} onclick={() => pick(s.id)}><i>{quiet(s) ? '·' : i + 1}</i>
              <span>{place(s.name)}{#if metric === 'open'}<Split {s} />{:else}{#if quiet(s)}&nbsp;<small>{t('мало заявок', 'kam ariza')}</small>{/if}{#if metric === 'etas' && s.etas}<small class="etarank" class:err={!!s.late}>{s.late ? t(`дольше ${LATE_HOURS} ч: ${s.late}`, `${s.late} tasi ${LATE_HOURS} soatdan oshgan`) : t('просроченных нет', 'kechikkani yo‘q')}</small>{/if}
                <svg class="meter" viewBox="0 0 100 6" preserveAspectRatio="none" aria-hidden="true"><rect class="track" width="100" height="6" /><rect class="fill q{step(value(s, metric)!, max, metric)}" width={top ? Math.max(2, (100 * size(s)) / top) : 0} height="6" /></svg>{/if}</span>
              <b>{metric === 'open' ? fmt(s.open) : text(s, metric)}</b></button>
          {:else}<p class="muted">{t('Недостаточно данных для расчёта.', 'Hisoblash uchun ma’lumot yetarli emas.')}</p>{/each}
          {#if metric === 'open' && lost.open}<div class="leadlost"><i></i><span>{t('Без региона', 'Hududsiz')}<Split s={lost} /></span><b>{fmt(lost.open)}</b></div>{/if}
        </aside>{/if}
      </div>
    </section>
    {#if lead}<MapLead {regions} {speed} {totals} etas={metric === 'etas'} terms={data.terms} onregion={pick} ononly={(k) => { only = k; last = null; opened = 0; }} onlist={(ids) => (list = { regions: ids, late: true })} />{/if}
    {/if}
  </div>
{/if}

{#snippet who()}{#if region}<div class="az-group az-who"><b>{region.manager || t('Менеджер не назначен', 'Menejer biriktirilmagan')}</b>{#if region.manager}<span class="az-sub">{t('Скорость ответа на запросы', 'So‘rovga javob tezligi')}: {speedText(speed, region.manager)}</span>{/if}</div>{/if}{/snippet}
{#snippet back()}<button class="btn sm" onclick={close}>← {t('Весь Узбекистан', 'Butun O‘zbekiston')}</button>{/snippet}
{#if opened !== null && data && !list}
  {#if metric === 'etas'}<Panel wide title={region ? place(region.name) : t('Все регионы', 'Barcha hududlar')} sub={t(`ждут ответа: ${waiting}`, `${waiting} ta so‘rov javob kutmoqda`)} {from} onclose={close}>
    <div class="row wrap"><button class="btn sm" onclick={close}>← {t('Весь Узбекистан', 'Butun O‘zbekiston')}</button></div>
    {#key `${opened}|${only}|${brand}`}<Eta preset={{ region: opened, brand, only }} lead={who} />{/key}</Panel>
  {:else if metric === 'parts' && region}<Panel wide title={`${t('Запчасти', 'Zapchastlar')} · ${place(region.name)}`} sub={`${brandName || t('Все бренды', 'Barchasi')} · ${t('открытые заявки и «Списание», где внесена запчасть или прошивка', 'zapchast yoki proshivka kiritilgan ochiq va «Списание» arizalar')}`} onclose={close}>{#key opened}<PartsRegion region={region.id} brand={brandName} />{/key}</Panel>
  {:else}<Panel title={back} {from} onclose={close}><div class="azm">{#if region}<MapRegion {region} {regions} {cells} brands={data.brands} terms={data.terms} today={data.today} {lead} onlist={(f) => (list = { regions: [region.id], ...f })} />{/if}</div></Panel>{/if}
{/if}
{#if list}<Panel wide title={t('Открытые заявки', 'Ochiq arizalar')} sub={`${brandName || t('Все бренды', 'Barchasi')} · ${dmy(data.day ?? data.today)}${t('', ' holati')}`} onclose={() => (list = null)}><List preset={{ ...list, brand: brandName }} /></Panel>{/if}
{#if card}<Modal wide onclose={() => (card = null)}><EtaCard r={card} changed={async () => { await load(); card = [...etas.pending, ...etas.answered, ...etas.closed].find((r) => r.id === card?.id) ?? null; }} /></Modal>{/if}
