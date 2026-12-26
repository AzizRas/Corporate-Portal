<script lang="ts">
  import WideScroll from '../components/WideScroll.svelte';
  // «Обзор дня»: было + поступило − закрыто − списание = открыто, за сегодня или любой прошлый день. Строение — как у «Ko‘rish» в дашборде; числа считает сервер.
  import { api } from '../lib/api';
  import { useLive } from '../lib/live.svelte';
  import ErrorState from '../components/ErrorState.svelte';
  import Skeleton from '../components/Skeleton.svelte';
  import { fmtDayTime } from '../lib/format';
  import Find from './Find.svelte';
  import Head from './Head.svelte';
  import List from './List.svelte';
  import Panel from './Panel.svelte';
  import { flip } from 'svelte/animate';
  import { fade } from 'svelte/transition';
  import { appear, count, enter, slide } from './motion';
  import { FLOW, group, sumCells, type Cell, type Sums } from './day-core';
  import { brandCounts } from './map-core';
  import { dmy, errText, place, role, t } from './core.svelte';

  let data: any = $state.raw(null), error: unknown = $state(null), msg = $state(''), day = $state(''), brand = $state(0), q = $state(''), late = $state(false), p0 = $state(false), seq = 0;
  let open: any = $state(null), list: { regions: number[]; late?: boolean; p0?: boolean } | null = $state(null);
  async function load() {
    const mine = ++seq;
    try { const d = await api.get(`/api/ariza/day${day ? `?day=${day}` : ''}`); if (mine === seq) { data = d; error = null; msg = ''; } }
    catch (e) { if (mine !== seq) return; if (data) msg = errText(e); else error = e; }
  }
  void load();
  useLive('ariza', (ev) => { if (ev.type !== 'akt' && ev.type !== 'eta') void load(); });

  const cells = $derived<Cell[]>(data ? data.cells.filter((c: Cell) => !brand || c.brand_id === brand) : []), all = $derived(sumCells(cells)), counts = $derived(data ? brandCounts(data.cells, 'open') : new Map<number, number>());
  // заявки филиалов без региона не теряются: отдельной строкой, если они есть
  const regions = $derived<any[]>(data ? [...data.regions, ...(cells.some((c) => c.region_id === 0) ? [{ id: 0, name: '', manager: '', phone: '' }] : [])] : []), ids = $derived(regions.map((r) => r.id));
  const nameOf = (r: any) => (r.id ? place(r.name) : t('Без региона', 'Hududsiz'));
  const key = $derived<'p0' | 'overdue' | 'open'>(p0 ? 'p0' : late ? 'overdue' : 'open'), narrowed = $derived(!!(q.trim() || late || p0));
  const rows = $derived(regions.map((r) => ({ r, s: sumCells(cells.filter((c) => c.region_id === r.id)) })).filter(({ r, s }) => (!late || s.overdue) && (!p0 || s.p0) && `${nameOf(r)} ${r.name} ${r.manager}`.toLowerCase().includes(q.trim().toLowerCase())).sort((a, b) => b.s[key] - a.s[key]));
  const total = $derived(sumCells(rows.flatMap(({ r }) => cells.filter((c) => c.region_id === r.id))));
  const brandName = $derived(data?.brands.find((b: any) => b.id === brand)?.name ?? ''), brandText = $derived(brandName || t('Все бренды', 'Barchasi'));
  /** В первый день сравнивать не с чем. */
  const flow = (v: number) => (data.baseline ? '—' : v);
  const mine = $derived(open ? cells.filter((c) => c.region_id === open.id) : []), sums = $derived(sumCells(mine));
  // список открывается вместо карточки региона, как в дашборде
  const show = (regions: number[], f: { late?: boolean; p0?: boolean } = {}) => { open = null; list = { regions, ...f }; };
  const AGES = $derived([t('0–3 дня', '0–3 kun'), t('4–7 дней', '4–7 kun'), t('8–30 дней', '8–30 kun'), t('Старше 30 дней', '30 kundan eski')]);
  const KPI = $derived([[t('Было открыто', 'Kechagi ochiq'), t('на прошлой загрузке', 'oldingi yuklashda')], [t('Поступило', 'Yangi'), t('новые заявки', 'yangi arizalar')], [t('Закрыто', 'Yopilgan'), t('решённые', 'hal qilingan')], ['Списание', t('списанные', 'hisobdan chiqarilgan')]]);
  const sub = $derived(!data ? '' : data.day ? `${t('На', '')} ${dmy(data.day)}${data.day === data.today ? t(' (сегодня)', ' (bugun)') : ''}${t(' · загружено: ', ' holati · yuklangan: ')}${fmtDayTime(data.updatedAt)}`.trim() : t('За этот день данных нет', 'Bu kun uchun ma’lumot yo‘q'));
</script>

{#snippet num(v: number, regions: number[], f: { late?: boolean; p0?: boolean } = {}, run = false)}{#if v}<button type="button" class="az-num" class:bad={f.late} class:p0={f.p0} title={t('Открыть список заявок', 'Arizalar ro‘yxatini ochish')} onclick={(e) => { e.stopPropagation(); show(regions, f); }}>{#if run}<span use:count={v}></span>{:else}{v}{/if}&nbsp;›</button>{:else}<span class="muted">0</span>{/if}{/snippet}
{#snippet flows(s: Sums)}{#each FLOW as k (k)}<td class="n">{flow(s[k])}</td>{/each}{/snippet}
{#snippet simple(title: string, items: [string, number][])}<section><h3>{title}</h3><table class="table"><tbody>{#each items as [k, n] (k)}<tr><td>{k}</td><td class="n">{n}</td></tr>{/each}</tbody></table></section>{/snippet}
{#snippet table(title: string, items: [any, Sums][], name: (k: any) => string)}
  <section><h3>{title}</h3><WideScroll><table class="table"><thead><tr><th>{title}</th><th class="n">{t('Было', 'Kechagi')}</th><th class="n">+</th><th class="n">−</th><th class="n">Списание</th><th class="n">{t('Открыто', 'Ochiq')}</th><th class="n">{t('Просрочено', 'Muddati o‘tgan')}</th></tr></thead>
    <tbody>{#each items as [k, s] (k)}<tr><td>{name(k)}</td>{@render flows(s)}<td class="n"><b>{s.open}</b></td><td class="n">{s.overdue}</td></tr>{/each}</tbody>
    <tfoot><tr><td>{t('Всего', 'Jami')}</td>{@render flows(sums)}<td class="n">{sums.open}</td><td class="n">{sums.overdue}</td></tr></tfoot></table></WideScroll></section>
{/snippet}

<Head title={t('Обзор дня', 'Ko‘rish')} {sub} />
{#if error}<ErrorState {error} retry={load} />
{:else if !data}<Skeleton card rows={8} />
{:else}
  <div class="stack azd" use:enter>
    <div class="az-kpis">
      {#each FLOW as k, i (k)}<div class="card az-kpi k{i}"><span>{KPI[i][0]}</span><b use:count={flow(all[k])}></b><small>{KPI[i][1]}</small></div><i aria-hidden="true">{['+', '−', '−', '='][i]}</i>{/each}
      <div class="card az-kpi k4"><span>{t('Сейчас открыто', 'Hozir ochiq')}</span><b use:count={all.open}></b><small>{t('из них просрочено:', 'shundan muddati o‘tgan:')} {@render num(all.overdue, ids, { late: true }, true)} · P0: {@render num(all.p0, ids, { p0: true }, true)}</small></div>
    </div>
    {#if role() !== 'brand'}<Find center changed={() => {}} />{/if}
    {#if msg}<p class="alert" role="alert">{msg}</p>{/if}
    <section class="card stack">
      <div class="az-bar">
        <b>{brandName ? t(`Бренд ${brandName}`, `${brandName} brendi`) : t('Все бренды', 'Barcha brendlar')} · {t(`регионов: ${rows.length}`, `${rows.length} ta hudud`)}</b>
        <span class="az-bar az-end"><button class="chip" class:on={late} aria-pressed={late} onclick={() => (late = !late)}>{t('Просрочено', 'Muddati o‘tgan')}</button><button class="chip" class:on={p0} aria-pressed={p0} onclick={() => (p0 = !p0)}>P0</button>
          <label class="row">{t('Дата', 'Sana')} <input type="date" value={day || data.day || data.today} max={data.today} onchange={(e) => { const v = e.currentTarget.value; day = v === data.today ? '' : v; void load(); }} /></label>
          <input type="search" bind:value={q} placeholder={t('Регион или менеджер', 'Hudud yoki menejerni qidiring')} aria-label={t('Регион или менеджер', 'Hudud yoki menejerni qidiring')} /></span>
      </div>
      <WideScroll><table class="table az-board">
        <thead><tr><th>{t('Регион', 'Hudud')}</th><th>{t('Рег. менеджер', 'Region menejer')}</th>
          <th><select class="az-brandpick" class:on={!!brand} bind:value={brand} aria-label={t('Бренд', 'Brend')}><option value={0}>{t('Бренд: все', 'Brend: Barchasi')}</option>{#each data.brands as b (b.id)}<option value={b.id}>{b.name} ({counts.get(b.id) ?? 0})</option>{/each}</select></th>
          <th class="n">{t('Было', 'Kechagi ochiq')}</th><th class="n">{t('+ Поступило', '+ Yangi')}</th><th class="n">{t('− Закрыто', '− Yopilgan')}</th><th class="n">− Списание</th><th class="n">{t('= Открыто', '= Hozir ochiq')}</th><th class="n">{t('Просрочено', 'Muddati o‘tgan')}</th><th class="n">P0</th></tr></thead>
        <tbody>{#each rows as { r, s } (r.id)}<tr class="az-open" tabindex="0" animate:flip={slide()} in:fade={appear()} onclick={() => (open = r)} onkeydown={(e) => { if (e.key === 'Enter' && e.target === e.currentTarget) open = r; }}><td><b>{nameOf(r)}</b></td><td><div><b>{r.manager || t('не назначен', 'biriktirilmagan')}</b>{#if r.phone}<span class="az-sub">{r.phone}</span>{/if}</div></td><td class="muted">{brandText}</td>{@render flows(s)}<td class="n big">{@render num(s.open, [r.id])}</td><td class="n">{@render num(s.overdue, [r.id], { late: true })}</td><td class="n">{@render num(s.p0, [r.id], { p0: true })}</td></tr>
        {:else}<tr><td colspan="10" class="muted">{t('Ничего не найдено', 'Hech narsa topilmadi')}</td></tr>{/each}</tbody>
        {#if rows.length}<tfoot><tr><td colspan="3">{t('Всего', 'Jami')}</td>{@render flows(total)}<td class="n">{total.open}</td><td class="n">{#if narrowed}{total.overdue}{:else}{@render num(total.overdue, ids, { late: true })}{/if}</td><td class="n">{#if narrowed}{total.p0}{:else}{@render num(total.p0, ids, { p0: true })}{/if}</td></tr></tfoot>{/if}
      </table></WideScroll>
    </section>
    <p class="muted small">{#if data.day && data.baseline}{t('Это первая загрузка: «Было», «Поступило», «Закрыто» и «Списание» появятся со следующей. ', 'Bu birinchi yuklash: «Kechagi», «Yangi», «Yopilgan» va «Списание» ertangi yuklashdan boshlab chiqadi. ')}{/if}{t('Нажмите на число «Открыто» или «Просрочено» — откроются номера заявок. Нажмите на строку — телефон менеджера, бренды, филиалы, статусы и возраст заявок.', '«Hozir ochiq» yoki «Muddati o‘tgan» sonini bosing: ariza ID lari ochiladi. Qator ustiga bosing: menejer telefoni, brend, filial, status va arizalar yoshi ochiladi.')}</p>
  </div>
{/if}

{#if open}<Panel title={`${nameOf(open)} · ${brandText}`} onclose={() => (open = null)}>
  <div class="azd stack">
    <div class="az-phone"><small>{t('Региональный менеджер', 'Region menejer')}</small><b>{open.manager || t('Пока не назначен', 'Hali biriktirilmagan')}</b>{#if open.phone}<a href="tel:{open.phone.replace(/[^\d+]/g, '')}">{open.phone}</a>{/if}</div>
    <div class="row wrap"><button class="btn grad" onclick={() => show([open.id])}>{t('Все открытые заявки', 'Barcha ochiq arizalar')} ({sums.open})</button>{#if sums.overdue}<button class="btn" onclick={() => show([open.id], { late: true })}>{t('Просрочено', 'Muddati o‘tgan')} ({sums.overdue})</button>{/if}{#if sums.p0}<button class="btn" onclick={() => show([open.id], { p0: true })}>P0 ({sums.p0})</button>{/if}</div>
    {@render simple(t('Возраст открытых заявок', 'Ochiq arizalar yoshi'), AGES.map((n, i) => [n, sumCells(mine.filter((c) => c.age === i)).open]))}
    {@render simple(t('Статусы открытых заявок', 'Ochiq arizalar statusi'), group(mine, 'status').filter(([, s]) => s.open).map(([k, s]) => [k, s.open]))}
    {@render table(t('Филиал', 'Filial'), group(mine, 'filial'), (k) => k)}
    {@render table(t('Бренд', 'Brend'), group(mine, 'brand_id'), (k) => data.brands.find((b: any) => b.id === k)?.name ?? t('архивный', 'arxivdagi'))}
  </div></Panel>{/if}
{#if list}<Panel wide title={t('Открытые заявки', 'Ochiq arizalar')} sub={`${brandText} · ${dmy(data.day)}${t('', ' holati')}`} onclose={() => (list = null)}><List preset={{ ...list, brand: brandName, day: data.day === data.today ? undefined : data.day }} /></Panel>{/if}
