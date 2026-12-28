<script lang="ts">
  import WideScroll from '../components/WideScroll.svelte';
  // Статистика заявок: разрезы открытых, менеджеры и поступление. Правила и числа — как в дашборде (stats-core.ts).
  import './stats.css';
  import { onDestroy } from 'svelte';
  import { api } from '../lib/api';
  import { useLive } from '../lib/live.svelte';
  import ErrorState from '../components/ErrorState.svelte';
  import Skeleton from '../components/Skeleton.svelte';
  import BrandBar from './BrandBar.svelte';
  import { count, enter } from './motion';
  import Flow from './Flow.svelte';
  import { brandCounts, PERIOD } from './map-core';
  import { add, averageOf, avgLate, closedOf, curOf, managerRows, pct, pointsOf, split, trendOf, type Bucket } from './stats-core';
  import { dmy, errText, place, role, t } from './core.svelte';

  let data: any = $state.raw(null), error: unknown = $state(null), msg = $state(''), brand = $state(0), region = $state(''), days = $state(30), seq = 0;
  /** loaded — период, за который пришли данные: график не рисуется по чужому периоду. */
  let loaded = $state(30);
  async function load() {
    const mine = ++seq, period = days;
    try { const d = await api.get(`/api/ariza/stats?days=${period}`); if (mine === seq) { data = d; loaded = period; error = null; msg = ''; } }
    catch (e) { if (mine !== seq) return; if (data) { msg = errText(e); days = loaded; } else error = e; }
  }
  load();
  let timer: ReturnType<typeof setTimeout> | undefined;
  useLive('ariza', (ev) => { if (ev.type === 'akt' || ev.type === 'eta') return; clearTimeout(timer); timer = setTimeout(load, 800); });
  onDestroy(() => clearTimeout(timer));

  const inRegion = (r: any) => region === '' || r.region_id === Number(region), keep = (r: any) => inRegion(r) && (!brand || r.brand_id === brand);
  const current = $derived<any[]>(data ? data.current.filter(keep) : []);
  const counts = $derived(brandCounts(data ? data.current.filter(inRegion) : [], 'open'));
  const all = $derived(curOf(current)), p0 = $derived(add(current.filter((r) => r.p0), ['open']).open);
  const byId = $derived(new Map<number, any>((data?.regions ?? []).map((r: any) => [r.id, r])));
  const regionName = (id: number) => (byId.has(id) ? place(byId.get(id).name) : t('Без региона', 'Hududsiz'));
  const brandName = (id: number) => data.brands.find((b: any) => b.id === id)?.name ?? '—';
  const managers = $derived(data ? managerRows(current, data.speed.filter(keep), (id) => byId.get(id)?.manager || t('Не назначен', 'Biriktirilmagan')) : []);
  const ages = $derived([t('0–3 дня', '0–3 kun'), t('4–7 дней', '4–7 kun'), t('8–30 дней', '8–30 kun'), t('Старше 30 дней', '30 kundan eski')].map((name, i) => ({ name, open: curOf(current.filter((r) => r.age === i)).open, overdue: 0 })));
  const statuses = $derived(split(current, (r) => r.status).map((s) => ({ name: s.k, open: s.open, overdue: 0 })));
  const points = $derived(data ? pointsOf(data, data.trend.filter(keep), loaded) : []), flow = $derived(add(points, ['total', 'open', 'overdue', 'written'] as const)), average = $derived(data ? averageOf(points, data) : 0);
  const per = $derived(({ day: t('день', 'kun'), week: t('неделю', 'hafta'), month: t('месяц', 'oy') } as Record<Bucket, string>)[(data?.bucket ?? 'day') as Bucket]);
  const PERIODS = $derived<[number, string][]>([[30, t('Последние 30 дней', 'Oxirgi 30 kun')], [90, t('Последние 90 дней', 'Oxirgi 90 kun')], [0, t('Весь период', 'Butun davr')]]);
  const ofFlow = (n: number) => `${pct(n, flow.total)}% ${t('поступивших', 'kelganlardan')}`;
</script>

{#snippet tile(name: string, value: string | number, hint: string, bad = false)}<div class="card"><span class="muted small">{name}</span><b class:worse={bad} use:count={value}></b><small>{hint}</small></div>{/snippet}
{#snippet bars(rows: { name: string; open: number; overdue: number }[], share: boolean)}
  {@const max = Math.max(1, ...rows.map((r) => r.open))}
  <div class="bars">{#each rows as r (r.name)}{@const late = (100 * r.overdue) / max}{@const rest = (100 * (r.open - r.overdue)) / max}
    <span class="bl" title={r.name}>{r.name}</span>
    <svg width="100%" height="14" role="img" aria-label="{r.name}: {r.open}{share ? `, ${t('просрочено', 'muddati o‘tgan')} ${r.overdue}` : ''}">
      {#if late}<rect class="s2" width="{late}%" height="14" rx="3"><title>{r.name} — {t('просрочено', 'muddati o‘tgan')}: {r.overdue}</title></rect>{/if}
      {#if rest}<rect class="s1" x="{late}%" width="{rest}%" height="14" rx="3"><title>{r.name} — {share ? t('в срок', 'muddatida') : t('открыто', 'ochiq')}: {r.open - r.overdue}</title></rect>{/if}</svg>
    <span class="bv">{r.open}{#if share}&nbsp;<small>{pct(r.overdue, r.open)}%</small>{/if}</span>
  {:else}<p class="muted">{t('Нет данных', 'Ma’lumot yo‘q')}</p>{/each}</div>
{/snippet}
{#snippet legend()}<p class="legend"><span><i class="s2"></i>{t('просрочено', 'muddati o‘tgan')}</span><span><i class="s1"></i>{t('в срок', 'muddatida')}</span><small>{t('процент — доля просроченных среди открытых', 'foiz — ochiqlarning qanchasi muddati o‘tgan')}</small></p>{/snippet}
{#snippet arrow(v: number, avg: number)}{@const d = trendOf(v, avg)}{@const hint = `${t(`Среднее за ${PERIOD} дней`, `${PERIOD} kunlik o‘rtacha`)}: ${Math.round(avg)}. ${d > 0 ? t('Стало больше', 'Ko‘paygan') : d < 0 ? t('Стало меньше', 'Kamaygan') : t('Почти без изменений', 'Deyarli o‘zgarmagan')}`}<span class="arrow" class:worse={d > 0} class:better={d < 0} role="img" title={hint} aria-label={hint}>{d > 0 ? '↑' : d < 0 ? '↓' : '→'}</span>{/snippet}

{#if error}<ErrorState {error} retry={load} />
{:else if !data}<Skeleton card rows={10} />
{:else}
  <div class="azs stack" use:enter={`${brand}|${region}|${data.bucket}|${points.length}`}>
    <BrandBar brands={data.brands} {counts} bind:brand />
    <div class="az-bar"><select bind:value={region} aria-label={t('Область', 'Viloyat')}><option value="">{t('Все области', 'Barcha viloyatlar')}</option>{#each data.regions as r (r.id)}<option value={String(r.id)}>{place(r.name)}</option>{/each}</select></div>
    <div class="tiles">
      {@render tile(t('Открытые заявки', 'Ochiq arizalar'), all.open, t('сейчас не решены', 'hozir hal qilinmagan'))}
      {@render tile(t('Просрочено', 'Muddati o‘tgan'), all.overdue, t(`${pct(all.overdue, all.open)}% открытых`, `ochiqlarning ${pct(all.overdue, all.open)}%`), true)}
      {@render tile(t('Среднее опоздание', 'O‘rtacha kechikish'), `${avgLate(all)} ${t('дн.', 'kun')}`, t('у просроченных', 'muddati o‘tganlarda'))}
      {@render tile(t('Открытых P0', 'P0 ochiq'), p0, t(`${pct(p0, all.open)}% открытых`, `ochiqlarning ${pct(p0, all.open)}%`))}
    </div>
    <div class="grid2">
      <section class="card"><h3>{t('По областям', 'Viloyatlar kesimida')}</h3>{@render legend()}{@render bars(split(current, (r) => r.region_id).map((s) => ({ ...s, name: regionName(s.k) })), true)}</section>
      <section class="card"><h3>{t('По брендам', 'Brendlar kesimida')}</h3>{@render legend()}{@render bars(split(current, (r) => r.brand_id).map((s) => ({ ...s, name: brandName(s.k) })), true)}</section>
      {#if role() !== 'operator'}<section class="card wide"><h3>{t('Региональные менеджеры', 'Region menejerlar')}</h3><WideScroll><table class="table managers-now"><thead><tr><th>{t('Менеджер', 'Menejer')}</th><th class="n">{t('Открыто', 'Ochiq')}</th><th class="n">{t('Просрочено', 'Muddati o‘tgan')}</th><th class="n">{t('Доля', 'Ulushi')}</th><th class="n">{t('Среднее опоздание', 'O‘rtacha kechikish')}</th><th class="n">P0</th></tr></thead>
        <tbody>{#each managers as m (m.name)}<tr><td>{m.name}</td>{#each m.cells as c, i (i)}<td class="n"><span>{c.v}{i === 2 ? '%' : i === 3 ? ` ${t('дн.', 'kun')}` : ''}{@render arrow(c.v, c.avg)}</span></td>{/each}</tr>{:else}<tr><td colspan="6" class="muted">{t('Нет данных', 'Ma’lumot yo‘q')}</td></tr>{/each}</tbody></table></WideScroll>
        <p class="muted small">{t(`Стрелка — сравнение со средним за ${PERIOD} дней, разница больше 10%.`, `Strelka — ${PERIOD} kunlik o‘rtachaga nisbatan, farq 10% dan ko‘p bo‘lsa.`)}</p></section>{/if}
      <section class="card"><h3>{t('Статусы открытых заявок', 'Ochiq arizalar statusi')}</h3>{@render bars(statuses, false)}</section>
      <section class="card"><h3>{t('Возраст открытых заявок (со дня приёма)', 'Ochiq arizalar yoshi (qabul qilinganidan beri)')}</h3>{@render bars(ages, false)}</section>
    </div>
    <section class="card stack">
      <div class="row wrap"><h3>{t('Поступление заявок', 'Kelib tushgan arizalar')}</h3><select class="az-end period" bind:value={days} onchange={load} aria-label={t('Период', 'Davr')}>{#each PERIODS as [v, n] (v)}<option value={v}>{n}</option>{/each}</select></div>
      {#if msg}<p class="alert" role="alert">{msg}</p>{/if}
      <div class="sum">
        <div><span>{t('Пришло', 'Kelgan')}</span><b>{flow.total}</b><small>{t(`в среднем ${average} за ${per}`, `o‘rtacha ${average} ta / ${per}`)}</small></div>
        <div><span><i class="s3"></i>{t('Закрыто', 'Yopilgan')}</span><b>{closedOf(flow)}</b><small>{ofFlow(closedOf(flow))}</small></div>
        <div><span><i class="s4"></i>Списание</span><b>{flow.written}</b><small>{ofFlow(flow.written)}</small></div>
        <div><span><i class="s1"></i>{t('Открыто, в срок', 'Ochiq, muddatida')}</span><b>{flow.open - flow.overdue}</b><small>{ofFlow(flow.open - flow.overdue)}</small></div>
        <div><span><i class="s2"></i>{t('Просрочено', 'Muddati o‘tgan')}</span><b>{flow.overdue}</b><small>{ofFlow(flow.overdue)}</small></div>
      </div>
      <Flow {points} bucket={data.bucket} {average} />
      <p class="legend"><span><i class="dash"></i>{t('среднее поступление', 'o‘rtacha kelish')}</span><small>{t(`Каждый столбец — один период по дате приёма. Цвет — что с этими заявками сейчас, поэтому в новых столбцах закрытых меньше.`, `Har ustun — bir ${per}, qabul sanasi bo‘yicha. Ranglar o‘sha arizalarning hozirgi holati, shuning uchun yangi kunlarda yopilgani kam.`)}</small></p>
      <details><summary>{t('Показать таблицей', 'Jadval ko‘rinishi')}</summary><WideScroll><table class="table"><thead><tr><th>{t('Начало периода', 'Davr boshi')}</th><th class="n">{t('Пришло', 'Kelgan')}</th><th class="n">{t('Закрыто', 'Yopilgan')}</th><th class="n">{t('Закрыто, %', 'Yopilgan, %')}</th><th class="n">Списание</th><th class="n">{t('Ещё открыто', 'Hali ochiq')}</th><th class="n">{t('Просрочено', 'Muddati o‘tgan')}</th></tr></thead>
        <tbody>{#each [...points].reverse() as p (p.at)}<tr><td>{dmy(p.at)}</td><td class="n">{p.total}</td><td class="n">{closedOf(p)}</td><td class="n">{p.total ? `${pct(closedOf(p), p.total)}%` : '—'}</td><td class="n">{p.written}</td><td class="n">{p.open}</td><td class="n">{p.overdue}</td></tr>{/each}</tbody></table></WideScroll></details>
    </section>
    <section class="card"><h3>{t('Ежедневные загрузки', 'Kunlik yuklashlar')}</h3>
      {#if data.uploads.length < 2}<p class="muted">{t('Изменения по дням появятся здесь со второго дня загрузок.', 'Kunma-kun o‘zgarish ikkinchi kundan boshlab shu yerda chiqadi.')}</p>
      {:else}<WideScroll><table class="table"><thead><tr><th>{t('Дата', 'Sana')}</th><th class="n">{t('Новые', 'Yangi')}</th><th class="n">{t('Закрыто', 'Yopilgan')}</th><th class="n">Списание</th><th class="n">{t('Открыто', 'Ochiq')}</th></tr></thead><tbody>{#each data.uploads as u (u.day)}<tr><td>{dmy(u.day)}</td><td class="n">{u.incoming}</td><td class="n">{u.closed}</td><td class="n">{u.written}</td><td class="n">{u.open}</td></tr>{/each}</tbody></table></WideScroll><p class="muted small">{t('По всем областям и брендам.', 'Barcha viloyat va brendlar bo‘yicha.')}</p>{/if}</section>
  </div>
{/if}
