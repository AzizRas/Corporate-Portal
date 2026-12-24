<script lang="ts">
  import { api } from '../lib/api';
  import { useLive } from '../lib/live.svelte';
  import ErrorState from '../components/ErrorState.svelte';
  import EmptyState from '../components/EmptyState.svelte';
  import Skeleton from '../components/Skeleton.svelte';
  import Modal from '../components/Modal.svelte';
  import Parts from './Parts.svelte';
  import Ask from './Ask.svelte';
  import { canAsk, dmy, isManager, regionName, st, t } from './core.svelte';

  let rows: any[] | null = $state(null), error: unknown = $state(null);
  const load = () => api.get('/api/ariza/requests').then((r) => { rows = r.rows; error = null; }).catch((e) => { if (!rows) error = e; });
  load();
  useLive('ariza', () => { void load(); });

  let q = $state(''), region = $state(''), brand = $state(''), on = $state({ late: false, p0: false, noparts: false, written: false }), shown = $state(100);
  let open: any = $state(null), ask: any = $state(null);
  const PAGE = 100;
  const FILTERS: { k: keyof typeof on; label: () => string; ok: (r: any) => boolean }[] = [
    { k: 'late', label: () => t('Срок прошёл', 'Muddati o‘tgan'), ok: (r) => r.late > 0 }, { k: 'p0', label: () => 'P0', ok: (r) => r.p0 },
    { k: 'noparts', label: () => t('Без запчастей', 'Zapchastsiz'), ok: (r) => !r.parts }, { k: 'written', label: () => 'Списание', ok: (r) => r.written },
  ];
  // «Списание» — не открытая заявка: видно только по своему фильтру или при поиске по номеру
  const shows = (r: any, id: string) => !!id || on.written || !r.written;
  const names = (key: 'region_id' | 'brand', label: (r: any) => string) => [...new Map((rows ?? []).map((r) => [String(r[key]), label(r)]))].sort((a, b) => a[1].localeCompare(b[1]));
  const here = $derived((rows ?? []).filter((r) => (!region || String(r.region_id) === region) && (!brand || r.brand === brand)));
  const list = $derived(here.filter((r) => r.id.includes(q.trim()) && shows(r, q.trim()) && FILTERS.every((f) => !on[f.k] || f.ok(r))));
  const count = (f: (typeof FILTERS)[number]) => here.filter((r) => (f.k === 'written' || !r.written) && f.ok(r)).length;
  $effect(() => { void [q, region, brand, on.late, on.p0, on.noparts, on.written]; shown = PAGE; });
  const excel = $derived('/api/ariza/requests.xlsx?' + new URLSearchParams({ q: q.trim(), region, late: on.late ? '1' : '', p0: on.p0 ? '1' : '', parts: on.noparts ? 'no' : '', written: on.written ? '1' : '' }));
  // то же условие, что на сервере: прошло больше трёх календарных дней с приёма
  const mayAsk = (r: any) => canAsk() && !st.cur!.readOnly && !r.written && r.region_id && r.eta?.status !== 'pending' && (Date.parse(st.cur!.today) - Date.parse(r.received)) / 864e5 > 3;
</script>

{#if error}<ErrorState {error} retry={load} />
{:else if !rows}<Skeleton card rows={8} />
{:else}
  <section class="card stack">
    <div class="az-bar">
      <span class="az-count">{list.length}</span>
      {#each FILTERS as f (f.k)}<button class="chip" class:on={on[f.k]} aria-pressed={on[f.k]} onclick={() => (on[f.k] = !on[f.k])}>{f.label()}&nbsp;· {count(f)}</button>{/each}
      {#if !brand}<a class="btn sm az-end" href={excel} download>Excel</a>{/if}
    </div>
    <div class="az-bar">
      <input type="search" inputmode="numeric" bind:value={q} placeholder={t('Номер заявки', 'Ariza raqami')} aria-label={t('Номер заявки', 'Ariza raqami')} />
      <select bind:value={region} aria-label={t('Регион', 'Hudud')}><option value="">{t('Все регионы', 'Barcha hududlar')}</option>{#each names('region_id', regionName) as [id, n] (id)}<option value={id}>{n}</option>{/each}</select>
      <select bind:value={brand} aria-label={t('Бренд', 'Brend')}><option value="">{t('Все бренды', 'Barcha brendlar')}</option>{#each names('brand', (r) => r.brand) as [id, n] (id)}<option value={id}>{n}</option>{/each}</select>
    </div>
    {#if !list.length}<EmptyState title={t('Ничего не найдено', 'Hech narsa topilmadi')} hint={t('Измените фильтры или номер заявки.', 'Filtr yoki ariza raqamini o‘zgartiring.')} />
    {:else}
      <div class="scroll-x"><table class="table az-table">
        <thead><tr><th>{t('Заявка', 'Ariza')}</th><th>{t('Опоздание', 'Kechikish')}</th><th>{t('Филиал', 'Filial')}</th><th>{t('Техника', 'Texnika')}</th><th>{t('Запчасти', 'Zapchast')}</th>{#if canAsk()}<th>{t('Ответ менеджера', 'Menejer javobi')}</th>{/if}</tr></thead>
        <tbody>{#each list.slice(0, shown) as r (r.id)}<tr>
          <td><div><span class="az-id">{r.id}</span>{#if r.p0}&nbsp;<span class="az-pill bad">P0</span>{/if}<span class="az-sub">{r.status}</span></div></td>
          <td>{#if r.written}<span class="az-pill">Списание</span>{:else if r.late > 0}<span class="az-pill bad">{r.late} {t('дн.', 'kun')}</span>{:else}<span class="az-pill good">{t('В срок', 'Muddatida')}</span>{/if}</td>
          <td><div>{r.filial}<span class="az-sub">{regionName(r)} · {t('принята', 'qabul')} {dmy(r.received)}</span></div></td>
          <td><div>{r.product}<span class="az-sub">{[r.brand, r.model].filter(Boolean).join(' · ')}</span></div></td>
          <td><button class="btn sm" onclick={() => (open = r)}>{r.parts ? `${t('Запчастей', 'Kiritilgan')}: ${r.parts}` : isManager() && !st.cur!.readOnly ? t('+ Добавить', '+ Kiritish') : t('Открыть', 'Ochish')}</button>{#if r.akt}&nbsp;<span class="az-pill warn">{t('в АКТе', 'AKTda')}</span>{/if}</td>
          {#if canAsk()}<td>{#if r.eta?.status === 'answered'}<div><b>{dmy(r.eta.promisedDate)}</b><span class="az-sub">{r.eta.replyNote || r.eta.manager}</span></div>{:else if r.eta}<span class="az-pill warn">{t('ждём ответа', 'javob kutilmoqda')}</span>{/if}
            {#if mayAsk(r)}<button class="btn sm" onclick={() => (ask = r)}>{t('Спросить срок', 'Muddat so‘rash')}</button>{/if}</td>{/if}
        </tr>{/each}</tbody>
      </table></div>
      {#if list.length > shown}<div><button class="btn" onclick={() => (shown += PAGE)}>{t('Показать ещё', 'Yana ko‘rsatish')} · {list.length - shown}</button></div>{/if}
    {/if}
  </section>
{/if}

{#if open}{#key open.id}<Parts request={open} onclose={(saved) => { open = null; if (saved) load(); }} />{/key}{/if}
{#if ask}<Modal onclose={() => (ask = null)}><h2>{t('Заявка', 'Ariza')} {ask.id}</h2><p class="muted">{ask.filial} · {ask.product}</p><Ask id={ask.id} done={() => { ask = null; load(); }} /></Modal>{/if}
