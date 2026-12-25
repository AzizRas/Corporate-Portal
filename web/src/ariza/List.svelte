<script lang="ts">
  import { untrack } from 'svelte';
  import { api } from '../lib/api';
  import { useLive } from '../lib/live.svelte';
  import ErrorState from '../components/ErrorState.svelte';
  import EmptyState from '../components/EmptyState.svelte';
  import Skeleton from '../components/Skeleton.svelte';
  import Modal from '../components/Modal.svelte';
  import Parts from './Parts.svelte';
  import Ask from './Ask.svelte';
  import Copy from './Copy.svelte';
  import EtaCard from './EtaCard.svelte';
  import { canAsk, dmy, etaFromRow, isManager, partTitle, regionName, st, t, waited } from './core.svelte';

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
  let open: any = $state(null), ask: any = $state(null), talk = $state('');
  type Flag = keyof typeof on;
  const FILTERS: { k: Flag; label: () => string; ok: (r: any) => boolean; ask?: boolean }[] = [
    { k: 'late', label: () => t('Срок прошёл', 'Muddati o‘tgan'), ok: (r) => r.late > 0 }, { k: 'p0', label: () => 'P0', ok: (r) => r.p0 },
    { k: 'noparts', label: () => t('Без запчастей', 'Zapchastsiz'), ok: (r) => !r.parts },
    { k: 'noanswer', label: () => t('Без ответа', 'Javobsiz'), ok: (r) => r.eta?.status === 'pending', ask: true },
    { k: 'broken', label: () => t('Обещанный срок прошёл', 'Va’dasi o‘tgan'), ok: (r) => r.eta?.status === 'answered' && r.eta.promisedDate < st.cur!.today, ask: true },
    { k: 'written', label: () => 'Списание', ok: (r) => r.written },
  ];
  const flags = $derived(FILTERS.filter((f) => !f.ask || canAsk()));
  // «Списание» — не открытая заявка: видно только по своему фильтру или при поиске по номеру
  const shows = (r: any, id: string) => !!id || on.written || !r.written;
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
  const count = (f: (typeof FILTERS)[number]) => all.filter((r) => (f.k === 'written' || !r.written) && (Object.keys(FIELD) as Sel[]).every((k) => !chosen[k] || FIELD[k].id(r) === chosen[k]) && f.ok(r)).length;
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
  // то же условие, что на сервере: прошло больше трёх календарных дней с приёма
  const mayAsk = (r: any) => canAsk() && !st.cur!.readOnly && !r.written && r.region_id && r.eta?.status !== 'pending' && (Date.parse(st.cur!.today) - Date.parse(r.received)) / 864e5 > 3;
  const talking = $derived((rows ?? []).find((r) => r.id === talk && r.eta));
</script>

{#snippet pick(k: Sel, label: string, value: string, set: (v: string) => void)}
  {@const o = options(k)}
  <select {value} onchange={(e) => set(e.currentTarget.value)} aria-label={label}><option value="">{label}</option>{#each o as x (x.id)}<option value={x.id}>{x.name} ({x.n})</option>{/each}</select>
{/snippet}

{#if error}<ErrorState {error} retry={load} />
{:else if !rows}<Skeleton card rows={8} />
{:else}
  <section class="stack" class:card={!preset} class:az-beside={isManager() && !!open}>
    <div class="az-bar">
      <span class="az-count">{list.length}</span>
      {#if inAkt}<span class="muted">{t('ещё в АКТе', 'yana AKTda')}: {inAkt}</span>{/if}
      {#each flags as f (f.k)}<button class="chip" class:on={on[f.k]} aria-pressed={on[f.k]} onclick={() => (on[f.k] = !on[f.k])}>{f.label()}&nbsp;· {count(f)}</button>{/each}
      <span class="row wrap az-end">{#key list.length}<Copy text={list.map((r) => r.id).join('\n')} label={t('Скопировать ID', 'ID larni nusxalash')} title={t('Номера всех заявок в списке', 'Ro‘yxatdagi hamma ariza raqamlari')} />{/key}
        {#if !preset && !manager && !on.noanswer && !on.broken}<a class="btn sm" href={excel} download>Excel</a>{/if}</span>
    </div>
    <div class="az-bar">
      <input type="search" inputmode="numeric" bind:value={q} placeholder={t('Номер заявки', 'Ariza raqami')} aria-label={t('Номер заявки', 'Ariza raqami')} />
      {#if !isManager()}{@render pick('manager', t('Все менеджеры', 'Barcha menejerlar'), manager, (v) => { manager = v; region = ''; })}{/if}
      {@render pick('region', t('Все регионы', 'Barcha hududlar'), region, (v) => (region = v))}
      {@render pick('brand', t('Все бренды', 'Barcha brendlar'), brand, (v) => (brand = v))}
      {@render pick('status', t('Все статусы', 'Barcha statuslar'), status, (v) => (status = v))}
    </div>
    {#if !list.length}<EmptyState title={t('Ничего не найдено', 'Hech narsa topilmadi')} hint={inAkt ? t('Подходящие заявки есть на странице «АКТ запчастей».', 'Mos arizalar «Zapchast AKTi» sahifasida.') : t('Измените фильтры или номер заявки.', 'Filtr yoki ariza raqamini o‘zgartiring.')} />
    {:else}
      {#each groups as g (g.key)}
      {#if g.name}<div class="az-group"><b>{g.name}</b>{#if g.phone}&nbsp;<a href="tel:{g.phone.replace(/[^\d+]/g, '')}">{g.phone}</a>{/if}<span class="az-sub">{g.regions} · {t('заявок', 'ariza')}: {g.n}</span></div>{/if}
      <div class="scroll-x"><table class="table az-table">
        {#if isManager()}
        <thead><tr><th>{t('Заявка', 'Ariza')}</th><th>{t('Опоздание', 'Kechikish')}</th><th>{t('Филиал', 'Filial')}</th><th>{t('Техника', 'Texnika')}</th><th>{t('Запчасти', 'Zapchast')}</th></tr></thead>
        <tbody>{#each g.rows as r (r.id)}<tr class:az-open={isManager()} class:az-cur={open?.id === r.id} onclick={(e) => rowClick(e, r)}>
          <td><div><Copy text={r.id} />{#if r.p0}&nbsp;<span class="az-pill bad">P0</span>{/if}<span class="az-sub">{r.status}</span></div></td>
          <td>{#if r.written}<span class="az-pill">Списание</span>{:else if r.late > 0}<span class="az-pill bad">{r.late} {t('дн.', 'kun')}</span>{:else}<span class="az-pill good">{t('В срок', 'Muddatida')}</span>{/if}</td>
          <td><div>{r.filial}<span class="az-sub">{regionName(r)} · {t('принята', 'qabul')} {dmy(r.received)}</span></div></td>
          <td><div>{r.product}<span class="az-sub">{[r.brand, r.model].filter(Boolean).join(' · ')}</span>{#if r.description}<span class="az-sub az-desc">{r.description}</span>{/if}</div></td>
          <td><div>{#each r.items as i, n (n)}<div><button class="az-link" onclick={() => show(r)}>{partTitle(i)}</button></div>{/each}{#if !r.items.length || (isManager() && !st.cur!.readOnly)}<button class="btn sm" onclick={() => show(r)}>{r.parts ? t('Изменить', 'O‘zgartirish') : isManager() && !st.cur!.readOnly ? t('+ Добавить', '+ Kiritish') : t('Открыть', 'Ochish')}</button>{/if}{#if r.akt}&nbsp;<span class="az-pill warn">{t('в АКТе', 'AKTda')}</span>{/if}</div></td>
        </tr>{/each}</tbody>
        {:else}
        <thead><tr><th>ID</th><th>{t('Статус', 'Status')}</th><th>{t('Опоздание', 'Kechikdi')}</th><th>{t('Филиал', 'Filial')}</th><th>{t('Бренд', 'Brend')}</th><th>{t('Вид техники', 'Texnika turi')}</th><th>{t('Модель', 'Model')}</th><th>{t('Описание', 'Tavsif')}</th><th>{t('Запчасти', 'Zapchast')}</th>{#if canAsk()}<th>{t('Ответ рег. менеджера', 'Region menejer javobi')}</th>{/if}<th>{t('Принята', 'Qabul qilingan')}</th></tr></thead>
        <tbody>{#each g.rows as r (r.id)}<tr>
          <td><div class="az-nowrap"><Copy text={r.id} />{#if r.p0}&nbsp;<span class="az-pill p0">P0</span>{/if}</div></td>
          <td>{r.status}</td><td class="az-nowrap">{#if r.written}Списание{:else if r.late > 0}<span class="az-late">{r.late} {t('дн.', 'kun')}</span>{:else}<span class="muted">{t('в срок', 'muddatida')}</span>{/if}</td>
          <td>{r.filial}</td><td>{r.brand}</td><td>{r.product}</td><td>{r.model}</td><td class="az-desc2">{r.description}</td>
          <td><div>{#each r.items as i, n (n)}<div><button class="az-link" onclick={() => show(r)}>{partTitle(i)}</button></div>{:else}<span class="muted">—</span>{/each}</div></td>
          {#if canAsk()}<td><div>{#if r.eta}<button class="az-link" onclick={() => (talk = r.id)}>{#if r.eta.status === 'answered'}<b>{dmy(r.eta.promisedDate)}</b>{:else}{t('ждём ответа', 'javob kutilmoqda')} · {waited(r.eta.requestedAt)}{/if}</button>
              {#if r.eta.status === 'answered' && r.eta.promisedDate < st.cur!.today}<span class="az-pill bad">{t('срок прошёл', 'muddati o‘tdi')}</span>{/if}<span class="az-sub">{r.eta.status === 'answered' ? [r.eta.replyNote, r.eta.manager].filter(Boolean).join(' · ') : r.eta.note}</span>{#if r.eta.comments?.length}<span class="az-sub">{t('комментариев', 'izohlar')}: {r.eta.comments.length}</span>{/if}{/if}
            {#if mayAsk(r)}<button class="btn sm" onclick={() => (ask = r)}>{t('Отправить запрос', 'So‘rov yuborish')}</button>{/if}</div></td>{/if}
          <td class="az-nowrap">{dmy(r.received)}</td>
        </tr>{/each}</tbody>
        {/if}
      </table></div>
      {/each}
      {#if list.length > shown}<div><button class="btn" onclick={() => (shown += PAGE)}>{t('Показать ещё', 'Yana ko‘rsatish')} · {list.length - shown}</button></div>{/if}
    {/if}
  </section>
{/if}

{#if open}{#key open.id}<Parts bind:this={parts} request={open} onclose={(saved) => { open = null; if (saved) load(); }} />{/key}{/if}
{#if ask}<Modal onclose={() => (ask = null)}><h2>{t('Заявка', 'Ariza')} <Copy text={ask.id} /></h2><p class="muted">{ask.filial} · {ask.product}</p>{#if ask.description}<p class="az-quote">{ask.description}</p>{/if}<Ask id={ask.id} done={() => { ask = null; load(); }} /></Modal>{/if}
{#if talking}<Modal wide onclose={() => (talk = '')}><EtaCard r={etaFromRow(talking)} changed={load} /></Modal>{/if}
