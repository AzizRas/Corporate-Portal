<script lang="ts">
  // Карта заявок: скорость, открытые и просроченные, P0, запчасти, запросы срока. Правила и числа — как в дашборде (map-core.ts), карта — UzMap.svelte.
  import './map.css';
  import { onDestroy } from 'svelte';
  import { api } from '../lib/api';
  import { useLive } from '../lib/live.svelte';
  import ErrorState from '../components/ErrorState.svelte';
  import Skeleton from '../components/Skeleton.svelte';
  import Modal from '../components/Modal.svelte';
  import EtaCard from './EtaCard.svelte';
  import Eta from './Eta.svelte';
  import Find from './Find.svelte';
  import List from './List.svelte';
  import MapLead from './MapLead.svelte';
  import MapRegion from './MapRegion.svelte';
  import PartsRegion from './PartsRegion.svelte';
  import UzMap from './UzMap.svelte';
  import { BANDS, brandCounts, brokenRows, firstMetric, fmt, isLate, LATE_HOURS, lateShare, metricsFor, onlyRows, partsByRegion, PERIOD, QUIET, rankRows, regionStats, step, STEPS, sumOpen, text, value, WINDOW, type Metric, type Only, type Row } from './map-core';
  import { canAsk, dmy, place, role, t } from './core.svelte';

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

  const NAMES: Record<Metric, () => string> = { days: () => t('Скорость', 'Tezlik'), open: () => t('Открытые и просроченные', 'Ochiq va kechikish'), p0: () => 'P0', parts: () => t('Запчасти', 'Zapchast'), etas: () => t('Запросы срока', 'So‘rovlar') };
  const NOTES: Record<Metric, () => string> = {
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

  const setMetric = (m: Metric) => { metric = m; selected = opened = null; };
  const pick = (id: number) => {
    document.getElementById('uzmap')?.scrollIntoView({ block: 'center', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
    if (selected === id) opened = id; else selected = id;
  };
  const close = () => { opened = selected = null; only = null; };
</script>

{#snippet bar(s: { open: number; overdue: number })}
  {@const ok = s.open ? (100 * (s.open - s.overdue)) / s.open : 0}
  <svg class="split" viewBox="0 0 100 6" preserveAspectRatio="none" aria-hidden="true"><rect class="track" width="100" height="6" />{#if s.open}<rect class="ok" width={ok} height="6" /><rect class="late" x={ok} width={100 - ok} height="6" />{/if}</svg>
{/snippet}
{#snippet halves(s: { open: number; overdue: number })}
  {@const late = lateShare(s)}
  {#if late === null}<small class="parts">{t('Открытых заявок нет', 'Ochiq ariza yo‘q')}</small>
  {:else}<small class="parts"><span class="ok">{t('В срок', 'Ochiq')} <b>{fmt(s.open - s.overdue)}</b> · {100 - late}%</span><span class="late">{t('Просрочено', 'Kechikkan')} <b>{fmt(s.overdue)}</b> · {late}%</span></small>{/if}
{/snippet}

{#if error}<ErrorState {error} retry={load} />
{:else if !data}<Skeleton card rows={10} />
{:else}
  <div class="azm stack">
    <div class="brandbar" role="group" aria-label={t('Бренд', 'Brend')}>{#each [{ id: 0, name: t('Все бренды', 'Barchasi'), logo: null }, ...data.brands] as b (b.id)}
      <button type="button" aria-pressed={brand === b.id} title={b.name} onclick={() => (brand = b.id)}>{#if b.logo}<img src="/api/ariza/brands/{b.id}/logo?v={b.logo}" alt={b.name} />{:else}<span>{b.name}</span>{/if}<small>{fmt(counts.get(b.id) ?? 0)}</small></button>{/each}</div>
    <div class="tabs">{#each metrics as m (m)}<button class:on={metric === m} aria-pressed={metric === m} onclick={() => setMetric(m)}>{NAMES[m]()}{#if m === 'etas' && pending.length}{' · '}{pending.length}{/if}</button>{/each}</div>
    {#if metric === 'parts'}<p class="muted">{t('Ещё не выданные запчасти по открытым заявкам, без отменённых. Всего, штук:', 'Hali berilmagan zapchastlar (bekor qilinganlarsiz), faqat ochiq arizalar bo‘yicha. Jami, dona:')} <b>{fmt(sumOpen(rows).open)}</b></p>{/if}
    <section class="card mapcard intro m-{metric}" class:hud={metric !== 'parts'}>
      <div class="mapgrid">
        <div class="mapmain">
          {#key metric}<UzMap {rows} {metric} {selected} onpick={pick} onarrive={(id) => (opened = id)} />{/key}
          {#if metric === 'open'}<p class="maplegend leadkey"><span class="ok">{t('В срок', 'Ochiq')}</span><span class="late">{t('Просрочено', 'Kechikkan')}</span></p>
          {:else}<div class="maplegend"><span>{NOTES[metric]()}{#if metric === 'days'}<small class="trendkey"><b class="better">▼</b> {t('быстрее', 'tezlashyapti')} <b class="worse">▲</b> {t('медленнее', 'sekinlashyapti')} ({t(`чем ${PERIOD} дней назад`, `${PERIOD} kun oldingiga nisbatan`)})</small>{/if}</span>
            <span class="scale">{#if metric === 'days'}{#each bands as b, i (i)}<span><i class="sw q{i}"></i><small>{b}</small></span>{/each}{:else if max}{#each { length: STEPS } as _, i (i)}<span><i class="sw q{i}"></i><small>{edge(i)}–{edge(i + 1)}</small></span>{/each}{:else}<small>{t('везде 0', 'hammasi 0')}</small>{/if}</span></div>{/if}
        </div>
        {#if metric !== 'parts'}<aside class="maprank" aria-label={t('Рейтинг регионов', 'Hududlar reytingi')}>
          {#if metric === 'open'}{@const all = sumOpen([...rows, lost])}
            <div class="leadsum"><h3><span>{brandName || t('Все бренды', 'Barcha brendlar')}</span><b>{t('Всего заявок', 'Jami arizalar')}: {fmt(all.open)}</b></h3>{@render bar(all)}{@render halves(all)}</div>
          {:else}<h3><span>{NAMES[metric]()}</span><small>{metric === 'etas' ? t(`всего ждут: ${pending.length}, сверху самые просроченные`, `jami ${pending.length} ta kutmoqda, eng kechikkani tepada`) : t('сверху самые высокие', 'eng yuqorisi tepada')}</small></h3>{/if}
          {#each ranking as s, i (s.id)}
            <button type="button" aria-current={s.id === selected ? 'true' : undefined} onclick={() => pick(s.id)}><i>{quiet(s) ? '·' : i + 1}</i>
              <span>{place(s.name)}{#if metric === 'open'}{@render bar(s)}{@render halves(s)}{:else}{#if quiet(s)}&nbsp;<small>{t('мало заявок', 'kam ariza')}</small>{/if}{#if metric === 'etas' && s.etas}<small class="etarank" class:err={!!s.late}>{s.late ? t(`дольше ${LATE_HOURS} ч: ${s.late}`, `${s.late} tasi ${LATE_HOURS} soatdan oshgan`) : t('просроченных нет', 'kechikkani yo‘q')}</small>{/if}
                <svg class="meter" viewBox="0 0 100 6" preserveAspectRatio="none" aria-hidden="true"><rect class="track" width="100" height="6" /><rect class="fill q{step(value(s, metric)!, max, metric)}" width={top ? Math.max(2, (100 * size(s)) / top) : 0} height="6" /></svg>{/if}</span>
              <b>{metric === 'open' ? fmt(s.open) : text(s, metric)}</b></button>
          {:else}<p class="muted">{t('Недостаточно данных для расчёта.', 'Hisoblash uchun ma’lumot yetarli emas.')}</p>{/each}
          {#if metric === 'open' && lost.open}<div class="leadlost"><i></i><span>{t('Без региона', 'Hududsiz')}{@render bar(lost)}{@render halves(lost)}</span><b>{fmt(lost.open)}</b></div>{/if}
        </aside>{/if}
      </div>
    </section>
    {#if role() !== 'brand' && role() !== 'manager'}<Find changed={load} />{/if}
    {#if lead}<MapLead {regions} {speed} {totals} {inbox} etas={metric === 'etas'} terms={data.terms} onregion={pick} ononly={(k) => { only = k; opened = 0; }} onlist={(ids) => (list = { regions: ids, late: true })} oncard={(r) => (card = r)} />{/if}
    <p class="muted small">{t('Состояние на', 'Holat sanasi')}: {dmy(data.day)}</p>
  </div>
{/if}

{#if opened !== null && data && !list}
  <Modal wide onclose={close}>
    <div class="azm">
      {#if metric === 'etas'}<h2>{region ? place(region.name) : t('Все регионы', 'Barcha hududlar')}</h2>
        {#if region}<p class="muted mb-4">{region.manager || t('Менеджер не назначен', 'Menejer biriktirilmagan')}</p>{/if}
        {#key `${opened}|${only}|${brand}`}<Eta preset={{ region: opened, brand, only }} />{/key}
      {:else if region && metric === 'parts'}<h2>{t('Запчасти', 'Zapchastlar')} · {place(region.name)}</h2>{#key opened}<PartsRegion region={region.id} brand={brandName} />{/key}
      {:else if region}<MapRegion {region} {regions} {cells} brands={data.brands} terms={data.terms} today={data.today} {lead} onlist={(f) => (list = { regions: [region.id], ...f })} />{/if}
      <p class="mt-4"><button class="btn" onclick={close}>{t('Закрыть', 'Yopish')}</button></p>
    </div>
  </Modal>
{/if}
{#if list}<Modal wide onclose={() => (list = null)}><h2>{list.p0 ? t('Открытые P0', 'Ochiq P0') : list.late ? t('Просроченные заявки', 'Kechikkan arizalar') : t('Открытые заявки', 'Ochiq arizalar')}{brandName ? ` · ${brandName}` : ''}</h2><List preset={{ ...list, brand: brandName }} /></Modal>{/if}
{#if card}<Modal wide onclose={() => (card = null)}><EtaCard r={card} changed={async () => { await load(); card = [...etas.pending, ...etas.answered, ...etas.closed].find((r) => r.id === card?.id) ?? null; }} /></Modal>{/if}
