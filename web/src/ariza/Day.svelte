<script lang="ts">
  // «Итоги дня»: по регионам было + поступило − закрыто − списание = открыто, за сегодня или любой прошлый день. Числа считает сервер (dashboard), как в дашборде.
  import { api } from '../lib/api';
  import { useLive } from '../lib/live.svelte';
  import ErrorState from '../components/ErrorState.svelte';
  import EmptyState from '../components/EmptyState.svelte';
  import Modal from '../components/Modal.svelte';
  import Skeleton from '../components/Skeleton.svelte';
  import { fmtDayTime } from '../lib/format';
  import BrandBar from './BrandBar.svelte';
  import List from './List.svelte';
  import { FLOW, group, sumCells, type Cell, type Sums } from './day-core';
  import { brandCounts } from './map-core';
  import { dmy, errText, place, t } from './core.svelte';

  let data: any = $state.raw(null), error: unknown = $state(null), msg = $state(''), day = $state(''), brand = $state(0), q = $state(''), late = $state(false), p0 = $state(false), seq = 0;
  let open: any = $state(null), list: { regions: number[]; late?: boolean; p0?: boolean } | null = $state(null);
  async function load() {
    const mine = ++seq;
    try { const d = await api.get(`/api/ariza/day${day ? `?day=${day}` : ''}`); if (mine === seq) { data = d; error = null; msg = ''; } }
    catch (e) { if (mine !== seq) return; if (data) msg = errText(e); else error = e; }
  }
  void load();
  useLive('ariza', (ev) => { if (ev.type !== 'akt' && ev.type !== 'eta') void load(); });

  const cells = $derived<Cell[]>(data ? data.cells.filter((c: Cell) => !brand || c.brand_id === brand) : []), all = $derived(sumCells(cells));
  // заявки филиалов без региона не теряются: отдельной строкой, если они есть
  const regions = $derived<any[]>(data ? [...data.regions, ...(cells.some((c) => c.region_id === 0) ? [{ id: 0, name: '', manager: '', phone: '' }] : [])] : []);
  const nameOf = (r: any) => (r.id ? place(r.name) : t('Без региона', 'Hududsiz'));
  const key = $derived<'p0' | 'overdue' | 'open'>(p0 ? 'p0' : late ? 'overdue' : 'open'), narrowed = $derived(!!(q.trim() || late || p0));
  const rows = $derived(regions.map((r) => ({ r, s: sumCells(cells.filter((c) => c.region_id === r.id)) })).filter(({ r, s }) => (!late || s.overdue) && (!p0 || s.p0) && `${nameOf(r)} ${r.name} ${r.manager}`.toLowerCase().includes(q.trim().toLowerCase())).sort((a, b) => b.s[key] - a.s[key]));
  const total = $derived(sumCells(rows.flatMap(({ r }) => cells.filter((c) => c.region_id === r.id))));
  const brandName = $derived(data?.brands.find((b: any) => b.id === brand)?.name ?? '');
  /** В первый день сравнивать не с чем. */
  const flow = (v: number) => (data.baseline ? '—' : v);
  const mine = $derived(open ? cells.filter((c) => c.region_id === open.id) : []);
  const AGES = $derived([t('0–3 дня', '0–3 kun'), t('4–7 дней', '4–7 kun'), t('8–30 дней', '8–30 kun'), t('Старше 30 дней', '30 kundan eski')]);
  const HEAD = $derived([t('Было', 'Kechagi ochiq'), t('+ Поступило', '+ Yangi'), t('− Закрыто', '− Yopilgan'), '− Списание', t('= Открыто', '= Hozir ochiq'), t('Просрочено', 'Muddati o‘tgan'), 'P0']);
</script>

{#snippet num(v: number, regions: number[], f: { late?: boolean; p0?: boolean } = {})}{#if v}<button type="button" class="az-num" class:bad={f.late || f.p0} onclick={(e) => { e.stopPropagation(); list = { regions, ...f }; }}>{v}</button>{:else}0{/if}{/snippet}
{#snippet flows(s: Sums)}{#each FLOW as k (k)}<td class="n">{flow(s[k])}</td>{/each}{/snippet}
{#snippet table(title: string, items: [any, Sums][], name: (k: any) => string)}
  <div class="scroll-x"><table class="table"><thead><tr><th>{title}</th>{#each HEAD.slice(0, 6) as h (h)}<th class="n">{h}</th>{/each}</tr></thead>
    <tbody>{#each items as [k, s] (k)}<tr><td>{name(k)}</td>{@render flows(s)}<td class="n"><b>{s.open}</b></td><td class="n">{s.overdue}</td></tr>{/each}</tbody></table></div>
{/snippet}

{#if error}<ErrorState {error} retry={load} />
{:else if !data}<Skeleton card rows={8} />
{:else}
  <div class="stack azd">
    <BrandBar brands={data.brands} counts={brandCounts(data.cells, 'open')} bind:brand />
    <div class="az-bar">
      <input type="date" value={day || data.day || data.today} max={data.today} onchange={(e) => { day = e.currentTarget.value === data.today ? '' : e.currentTarget.value; void load(); }} aria-label={t('Дата', 'Sana')} />
      {#if day}<button class="btn sm" onclick={() => { day = ''; void load(); }}>{t('Сегодня', 'Bugun')}</button>{/if}
      <button class="chip" class:on={late} aria-pressed={late} onclick={() => (late = !late)}>{t('Просрочено', 'Muddati o‘tgan')}</button><button class="chip" class:on={p0} aria-pressed={p0} onclick={() => (p0 = !p0)}>P0</button>
      <input type="search" bind:value={q} placeholder={t('Регион или менеджер', 'Hudud yoki menejer')} aria-label={t('Регион или менеджер', 'Hudud yoki menejer')} />
      {#if data.day}<span class="muted small az-end">{t(`На ${dmy(data.day)}, загружено ${fmtDayTime(data.updatedAt)}`, `${dmy(data.day)} holati, yuklangan: ${fmtDayTime(data.updatedAt)}`)}</span>{/if}
    </div>
    {#if msg}<p class="alert" role="alert">{msg}</p>{/if}
    {#if !data.day}<section class="card"><EmptyState title={t('За этот день данных нет', 'Bu kun uchun ma’lumot yo‘q')} hint={t('Выберите более позднюю дату.', 'Keyinroq sanani tanlang.')} /></section>
    {:else}
      {#if data.baseline}<p class="alert info">{t('Это первая загрузка: было, поступило, закрыто и списание считаются со следующего дня.', 'Bu birinchi yuklash: kechagi, yangi, yopilgan va списание ertangi kundan sanaladi.')}</p>{/if}
      <dl class="card az-sum">
        {#each FLOW as k, i (k)}<div><dt>{HEAD[i]}</dt><dd>{flow(all[k])}</dd></div>{/each}
        <div><dt>{HEAD[4]}</dt><dd>{all.open}</dd></div><div><dt>{HEAD[5]}</dt><dd>{@render num(all.overdue, regions.map((r) => r.id), { late: true })}</dd></div><div><dt>P0</dt><dd>{@render num(all.p0, regions.map((r) => r.id), { p0: true })}</dd></div>
      </dl>
      <section class="card">
        <div class="scroll-x"><table class="table">
          <thead><tr><th>{t('Регион', 'Hudud')}</th><th>{t('Менеджер', 'Menejer')}</th>{#each HEAD as h (h)}<th class="n">{h}</th>{/each}</tr></thead>
          <tbody>{#each rows as { r, s } (r.id)}<tr class="az-open" onclick={() => (open = r)}><td><button type="button" class="az-num" onclick={(e) => { e.stopPropagation(); open = r; }}>{nameOf(r)}</button></td><td>{r.manager || t('не назначен', 'biriktirilmagan')}{#if r.phone}<br /><a href="tel:{r.phone.replace(/[^\d+]/g, '')}" onclick={(e) => e.stopPropagation()}>{r.phone}</a>{/if}</td>{@render flows(s)}<td class="n">{@render num(s.open, [r.id])}</td><td class="n">{@render num(s.overdue, [r.id], { late: true })}</td><td class="n">{@render num(s.p0, [r.id], { p0: true })}</td></tr>
          {:else}<tr><td colspan="9" class="muted">{t('Ничего не найдено', 'Hech narsa topilmadi')}</td></tr>{/each}</tbody>
          {#if rows.length}<tfoot><tr><td colspan="2">{t('Всего', 'Jami')}</td>{@render flows(total)}<td class="n">{total.open}</td><td class="n">{#if narrowed}{total.overdue}{:else}{@render num(total.overdue, regions.map((r) => r.id), { late: true })}{/if}</td><td class="n">{#if narrowed}{total.p0}{:else}{@render num(total.p0, regions.map((r) => r.id), { p0: true })}{/if}</td></tr></tfoot>{/if}
        </table></div>
      </section>
    {/if}
  </div>
{/if}

{#if open}<Modal wide onclose={() => (open = null)}><div class="stack azd">
  <div><h2>{nameOf(open)}</h2><p class="muted">{open.manager || t('Менеджер не назначен', 'Menejer biriktirilmagan')}{#if open.phone}{' · '}<a href="tel:{open.phone.replace(/[^\d+]/g, '')}">{open.phone}</a>{/if}{brandName ? ` · ${brandName}` : ''} · {dmy(data.day)}</p></div>
  {@render table(t('Бренд', 'Brend'), group(mine, 'brand_id'), (k) => data.brands.find((b: any) => b.id === k)?.name ?? '—')}
  {@render table(t('Филиал', 'Filial'), group(mine, 'filial'), (k) => k)}
  <div class="az-two">
    <table class="table"><thead><tr><th>{t('Статус открытых', 'Ochiqlar statusi')}</th><th class="n">{t('Заявок', 'Arizalar')}</th></tr></thead><tbody>{#each group(mine, 'status').filter(([, s]) => s.open) as [k, s] (k)}<tr><td>{k}</td><td class="n">{s.open}</td></tr>{/each}</tbody></table>
    <table class="table"><thead><tr><th>{t('Возраст открытых', 'Ochiqlar yoshi')}</th><th class="n">{t('Заявок', 'Arizalar')}</th></tr></thead><tbody>{#each AGES as name, i (i)}<tr><td>{name}</td><td class="n">{sumCells(mine.filter((c) => c.age === i)).open}</td></tr>{/each}</tbody></table>
  </div></div></Modal>{/if}
{#if list}<Modal wide onclose={() => (list = null)}><h2>{list.p0 ? t('Открытые P0', 'Ochiq P0') : list.late ? t('Просроченные заявки', 'Kechikkan arizalar') : t('Открытые заявки', 'Ochiq arizalar')}{brandName ? ` · ${brandName}` : ''} · {dmy(data.day)}</h2><List preset={{ ...list, brand: brandName, day: data.day === data.today ? undefined : data.day }} /></Modal>{/if}
