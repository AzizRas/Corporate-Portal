<script lang="ts">
  import WideScroll from '../components/WideScroll.svelte';
  import { untrack } from 'svelte';
  import { api } from '../lib/api';
  import { useLive } from '../lib/live.svelte';
  import ErrorState from '../components/ErrorState.svelte';
  import Skeleton from '../components/Skeleton.svelte';
  import Parts from './Parts.svelte';
  import Copy from './Copy.svelte';
  import Group from './Group.svelte';
  import { canAsk, isManager, regionName, requests, st, t } from './core.svelte';
  import { enter } from './motion';

  /** Список открыт из карты или «Итогов дня»: только эти регионы и бренд, с включённым фильтром; day — прошлый день. */
  let { preset }: { preset?: { regions: number[]; brand: string; late?: boolean; p0?: boolean; day?: string } } = $props();
  let rows: any[] | null = $state(null), error: unknown = $state(null);
  const load = () => api.get(`/api/ariza/requests${preset?.day ? `?day=${preset.day}` : ''}`).then((r) => { rows = preset ? r.rows.filter((x: any) => preset.regions.includes(x.region_id)) : r.rows; error = null; }).catch((e) => { if (!rows) error = e; });
  load();
  useLive('ariza', () => { void load(); });

  const PAGE = 100;
  let q = $state(''), manager = $state(''), region = $state(''), brand = $state(untrack(() => preset?.brand ?? '')), status = $state(''), shown = $state(PAGE);
  let on = $state({ late: untrack(() => !!preset?.late), p0: untrack(() => !!preset?.p0), noparts: false, written: false, noanswer: false, broken: false });
  let parts: { leave: () => Promise<boolean> } | undefined = $state();
  /** Другая заявка открывается, не закрывая панель; несохранённое — после вопроса. */
  const show = async (r: any) => { if (open?.id === r.id || (open && parts && !(await parts.leave()))) return; open = r; };
  const rowClick = (e: MouseEvent, r: any) => { if (isManager() && !(e.target as Element).closest('button, a, input, select') && !getSelection()?.toString()) void show(r); };
  let open: any = $state(null);
  type Flag = keyof typeof on;
  const FILTERS: { k: Flag; label: () => string; ok: (r: any) => boolean; ask?: boolean }[] = [
    { k: 'late', label: () => t('Просроченные', 'Muddati o‘tgan'), ok: (r) => r.late > 0 }, { k: 'p0', label: () => 'P0', ok: (r) => r.p0 },
    { k: 'noparts', label: () => t('Без запчастей', 'Zapchastsiz'), ok: (r) => !r.parts },
    { k: 'noanswer', label: () => t('Без ответа', 'Javobsiz'), ok: (r) => r.eta?.status === 'pending', ask: true },
    { k: 'broken', label: () => t('Обещанный срок прошёл', 'Va‘dasi o‘tgan'), ok: (r) => r.eta?.status === 'answered' && r.eta.promisedDate < st.cur!.today, ask: true },
    { k: 'written', label: () => 'Списание', ok: (r) => r.written },
  ];
  const flags = $derived(FILTERS.filter((f) => (preset ? f.k !== 'noparts' && f.k !== 'written' && (!f.ask || canAsk()) : !f.ask)));
  // «Списание» — не открытая заявка: видно только по своему фильтру или при поиске по номеру
  const shows = (r: any, id: string) => !r.written || (!preset && (!!id || on.written));
  // руководству заявки из АКТа здесь не показываем: они на странице «АКТ запчастей». Менеджер видит все свои
  const all = $derived((rows ?? []).filter((r) => isManager() || !r.akt)), hidden = $derived((rows ?? []).filter((r) => !isManager() && r.akt));
  type Sel = 'manager' | 'region' | 'brand' | 'status';
  const FIELD: Record<Sel, { id: (r: any) => string; name: (r: any) => string }> = {
    manager: { id: (r) => String(r.managerId ?? 0), name: (r) => r.manager || t('Менеджер не назначен', 'Menejer biriktirilmagan') }, region: { id: (r) => String(r.region_id), name: regionName },
    brand: { id: (r) => r.brand, name: (r) => r.brand }, status: { id: (r) => r.status, name: (r) => r.status },
  };
  const chosen = $derived<Record<Sel, string>>({ manager, region, brand, status });
  const fits = (r: any, skip?: Sel | 'flags') => r.id.includes(q.trim()) && shows(r, q.trim()) && (Object.keys(FIELD) as Sel[]).every((k) => k === skip || !chosen[k] || FIELD[k].id(r) === chosen[k])
    && (skip === 'flags' || FILTERS.every((f) => !on[f.k] || f.ok(r)));
  const list = $derived(all.filter((r) => fits(r))), inAkt = $derived(hidden.filter((r) => fits(r)).length);
  const count = (f: (typeof FILTERS)[number]) => all.filter((r) => (f.k === 'written' || !r.written) && (!region || FIELD.region.id(r) === region) && f.ok(r)).length;
  /** Варианты списка с числом заявок при остальных фильтрах; выбранный остаётся, даже если заявок в нём не осталось. */
  function options(k: Sel) {
    const m = new Map<string, { id: string; name: string; n: number }>();
    for (const r of all) { const id = FIELD[k].id(r), o = m.get(id) ?? { id, name: FIELD[k].name(r), n: 0 }; if (fits(r, k)) o.n++; m.set(id, o); }
    return [...m.values()].filter((o) => o.n || o.id === chosen[k]).sort((a, b) => b.n - a.n || a.name.localeCompare(b.name));
  }
  $effect(() => { void [q, manager, region, brand, status, ...Object.values(on)]; shown = PAGE; });
  // у руководства заявки собраны по региональным менеджерам
  const groups = $derived.by(() => {
    if (isManager()) return [{ key: '', name: '', phone: '', regions: '', n: list.length, rows: list.slice(0, shown) }];
    const m = new Map<string, any[]>();
    for (const r of list) { const k = FIELD.manager.id(r); m.set(k, [...(m.get(k) ?? []), r]); }
    let left = shown;
    return [...m].sort((a, b) => b[1].length - a[1].length).map(([key, rs]) => { const part = rs.slice(0, Math.max(left, 0)); left -= part.length; return { key, name: FIELD.manager.name(rs[0]), phone: rs[0].managerPhone ?? '', regions: [...new Set(rs.map(regionName))].join(', '), n: rs.length, rows: part }; }).filter((g) => g.rows.length);
  });
  const excel = $derived('/api/ariza/requests.xlsx?' + new URLSearchParams({ q: q.trim(), region, brandName: brand, status, late: on.late ? '1' : '', p0: on.p0 ? '1' : '', parts: on.noparts ? 'no' : '', written: on.written ? '1' : '', akt: isManager() ? '' : 'no' }));
  /** «Все менеджеры (99)»: сколько заявок останется, если снять этот фильтр. */
  const total = (k: Sel) => all.filter((r) => fits(r, k)).length;
  const mineRegions = $derived([...new Map((rows ?? []).map((r) => [String(r.region_id), regionName(r)]))].sort((a, b) => a[1].localeCompare(b[1])));
</script>

{#snippet pick(k: Sel, all: string, label: string, value: string, set: (v: string) => void)}
  {@const o = options(k)}
  <select {value} onchange={(e) => set(e.currentTarget.value)} aria-label={label}><option value="">{all} ({total(k)})</option>{#each o as x (x.id)}<option value={x.id}>{x.name} ({x.n})</option>{/each}</select>
{/snippet}
{#snippet more()}{#if list.length > shown}<div><button class="btn" onclick={() => (shown += PAGE)}>{t('Показать ещё', 'Yana ko‘rsatish')} ({list.length - shown})</button></div>{/if}{/snippet}

{#if error}<ErrorState {error} retry={load} />
{:else if !rows}<Skeleton card rows={8} />
{:else if !preset}
  <div class="stack" class:az-beside={!!open} use:enter>
    <section class="card stack">
      <b>{requests(list.length)}</b>
      <div class="az-bar">
        {#each flags as f (f.k)}<button class="chip" class:on={on[f.k]} aria-pressed={on[f.k]} onclick={() => (on[f.k] = !on[f.k])}>{f.label()}&nbsp;<b>{count(f)}</b></button>{/each}
        <select bind:value={region} aria-label={t('Регион', 'Hudud')}><option value="">{t('Все регионы', 'Barcha hududlar')}</option>{#each mineRegions as [id, n] (id)}<option value={id}>{n}</option>{/each}</select>
        <input type="search" inputmode="numeric" bind:value={q} placeholder={t('Поиск по ID заявки', 'Ariza ID bo‘yicha qidirish')} aria-label={t('Поиск по ID заявки', 'Ariza ID bo‘yicha qidirish')} />
        <a class="btn grad az-end" href={excel} download>{t('Экспорт в Excel', 'Excel ga eksport')}</a>
      </div>
      <WideScroll><table class="table az-table az-mine">
        <thead><tr><th>{t('Заявка', 'Ariza')}</th><th>{t('Просрочка', 'Kechikish')}</th><th>{t('Филиал', 'Filial')}</th><th>{t('Техника', 'Texnika')}</th><th>{t('Запчасти', 'Zapchast')}</th></tr></thead>
        <tbody>{#each list.slice(0, shown) as r (r.id)}<tr class="az-open" class:az-cur={open?.id === r.id} onclick={(e) => rowClick(e, r)}>
          <td><div class="az-nowrap"><Copy text={r.id} />{#if r.p0}&nbsp;<span class="az-pill p0">P0</span>{/if}</div></td>
          <td>{#if r.written}<span class="az-pill">Списание</span>{:else if r.late > 0}<span class="az-pill bad">{r.late} {t('дн.', 'kun')}</span>{:else}<span class="az-pill good">{t('В срок', 'Muddatida')}</span>{/if}</td>
          <td>{r.filial}</td><td><div><b>{r.product}</b><span class="az-sub">{[r.brand, r.model].filter(Boolean).join(' · ')}</span></div></td>
          <td><button class="btn sm" class:az-has={r.parts} onclick={() => show(r)}>{r.parts ? `${t('Внесено', 'Kiritilgan')} · ${r.parts}` : t('+ Внести', '+ Kiritish')}</button></td>
        </tr>{:else}<tr><td colspan="5" class="muted">{t('Ничего не найдено', 'Hech narsa topilmadi')}</td></tr>{/each}</tbody>
      </table></WideScroll>
      {@render more()}
    </section>
    <p class="muted small">{t('Сначала самые просроченные. Нажмите на заявку, чтобы внести запчасть.', 'Eng ko‘p kechikkani birinchi. Zapchast kiritish uchun arizani bosing.')}</p>
  </div>
{:else}
  <div class="stack">
    <div class="az-bar">
      <input type="search" inputmode="numeric" bind:value={q} placeholder={t('Поиск по ID', 'ID bo‘yicha qidirish')} aria-label={t('Поиск по ID', 'ID bo‘yicha qidirish')} />
      {@render pick('manager', t('Все менеджеры', 'Barcha menejerlar'), t('Региональный менеджер', 'Region menejer'), manager, (v) => { manager = v; region = ''; })}
      {@render pick('region', manager ? t('Все его области', 'Barcha viloyatlari') : t('Все области', 'Barcha viloyatlar'), t('Область', 'Viloyat'), region, (v) => (region = v))}
      {@render pick('status', t('Все статусы', 'Barcha statuslar'), t('Статус', 'Status'), status, (v) => (status = v))}
      {#each flags as f (f.k)}<button class="chip" class:on={on[f.k]} aria-pressed={on[f.k]} onclick={() => (on[f.k] = !on[f.k])}>{f.label()}</button>{/each}
      {#key list.length}<Copy text={list.map((r) => r.id).join('\n')} label={t('Копировать ID', 'ID larni nusxalash')} title={t('Номера всех заявок в списке', 'Ro‘yxatdagi hamma ariza raqamlari')} />{/key}
    </div>
    <p><b>{requests(list.length)}</b>{#if inAkt}&nbsp;<span class="muted">· {t(`В АКТе: ${inAkt} (здесь не показаны)`, `AKTda: ${inAkt} ta (bu yerda ko‘rsatilmaydi)`)}</span>{/if}</p>
    {#each groups as g (g.key)}<Group {g} onshow={show} changed={load} />
    {:else}<p class="muted">{t('Ничего не найдено', 'Hech narsa topilmadi')}</p>{/each}
    {@render more()}
  </div>
{/if}

{#if open}{#key open.id}<Parts bind:this={parts} request={open} onclose={(saved) => { open = null; if (saved) load(); }} />{/key}{/if}
