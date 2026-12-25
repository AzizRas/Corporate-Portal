<script lang="ts">
  // Запросы срока: оператор спрашивает, менеджер региона отвечает датой. Списки приходят одним запросом и обновляются по событиям.
  import { untrack } from 'svelte';
  import { api } from '../lib/api';
  import { useLive } from '../lib/live.svelte';
  import { refreshAriza } from '../lib/notify.svelte';
  import ErrorState from '../components/ErrorState.svelte';
  import EmptyState from '../components/EmptyState.svelte';
  import Skeleton from '../components/Skeleton.svelte';
  import Modal from '../components/Modal.svelte';
  import EtaCard from './EtaCard.svelte';
  import Copy from './Copy.svelte';
  import { onlyRows, type Only } from './map-core';
  import { catName, dmy, isManager, regionName, st, t, waited } from './core.svelte';

  /** Открыто из карты: запросы одного региона (0 — все) и бренда, only — по числу контроля. */
  let { preset, focus = '' }: { focus?: string; preset?: { region: number; brand: number; only: Only | null } } = $props();
  let only = $state(untrack(() => preset?.only ?? null));
  let data: Record<string, any[]> | null = $state(null), error: unknown = $state(null), tab = $state(''), q = $state(''), region = $state(''), filial = $state(''), brand = $state(''), status = $state(''), urgent = $state(false), sort = $state('cat'), shown = $state(30);
  const load = () => api.get('/api/ariza/eta').then((r) => { data = preset ? Object.fromEntries(Object.entries(r as Record<string, any[]>).map(([k, v]) => [k, v.filter((x) => (!preset.region || x.regionId === preset.region) && (!preset.brand || x.brandId === preset.brand))])) : r; tab ||= TABS.slice(0, 3).find(([k]) => rowsOf(k).length)?.[0] ?? 'done'; error = null; }).catch((e) => { if (!data) error = e; });
  load();
  useLive('ariza', (ev) => { if (ev.type !== 'akt') void load(); });
  let row = $state(0);
  /** Открыто из уведомления: #/ariza/eta/<id запроса>. */
  const wanted = $derived(/^\d+$/.test(focus) ? Number(focus) : 0);
  const target = $derived(wanted && data ? [...data.pending, ...data.answered, ...data.closed].find((r) => r.id === wanted) : null);
  const leave = () => { location.hash = '#/ariza/eta'; };
  const changed = () => { void load(); void refreshAriza(); };
  // вкладки — по тому, чей сейчас ход (turn считает сервер). При открытии — первая непустая, дальше сама не переключается
  const TABS = $derived([['reply', t('Ждут вашего ответа', 'Sizdan javob')], ['new', t('Новые ответы', 'Yangi javoblar')], ['wait', t('Ждём менеджера', 'Menejerdan kutilmoqda')], ['done', t('Отвечено', 'Javob berilgan')], ['closed', t('Заявка закрыта', 'Yopilgan arizalar')]].filter(([k]) => k !== 'wait' || !isManager()));
  const rowsOf = (k: string): any[] => (!data ? [] : k === 'new' ? data.fresh : k === 'closed' ? data.closed : [...data.pending, ...data.answered].filter((r) => r.turn === k));
  const all = $derived(only && data ? onlyRows(only, data.pending, data.answered, st.cur!.today) : rowsOf(tab));
  const values = (key: string) => { const m = new Map<string, number>(); for (const r of all) m.set(r[key], (m.get(r[key]) ?? 0) + 1); return [...m].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])); };
  const active = $derived(!!(q || region || filial || brand || status || urgent));
  const clear = () => { q = region = filial = brand = status = ''; urgent = false; };
  const regions = $derived([...new Map(all.map((r) => [String(r.regionId ?? 0), regionName(r)]))].sort((a, b) => a[1].localeCompare(b[1])));
  const list = $derived(all.filter((r) => (!filial || r.filial === filial) && (!brand || r.brand === brand) && (!status || r.requestStatus === status) && (!urgent || r.category === 'urgent') && (!region || String(r.regionId ?? 0) === region) && (!q.trim() || [r.request, r.model, r.product, r.description, r.filial].some((x) => String(x ?? '').toLowerCase().includes(q.trim().toLowerCase())))).sort((a, b) => (sort === 'wait' ? Date.parse(a.requestedAt) - Date.parse(b.requestedAt) : sort === 'age' ? b.age - a.age : 0)))
</script>

{#if error}<ErrorState {error} retry={load} />
{:else if !data}<Skeleton card rows={6} />
{:else}
  {#if target}<Modal wide onclose={leave}><EtaCard r={target} {changed} /></Modal>{:else if wanted}<p class="alert info" role="status">{t('Этого запроса в ваших списках уже нет.', 'Bu so‘rov ro‘yxatlaringizda endi yo‘q.')}</p>{/if}
  <div class="tabs">{#each TABS as [k, n] (k)}<button class:on={!only && tab === k} onclick={() => { only = null; tab = k; shown = 30; }}>{n}{#if rowsOf(k).length}{' · '}{rowsOf(k).length}{/if}</button>{/each}</div>
  {#if all.length || active}<div class="az-bar mb-4"><input type="search" bind:value={q} placeholder={t('Заявка, модель, описание', 'Ariza, model yoki tavsif')} aria-label={t('Поиск', 'Qidiruv')} />
    {#if regions.length > 1}<select bind:value={region} aria-label={t('Регион', 'Hudud')}><option value="">{t('Все регионы', 'Barcha hududlar')}</option>{#each regions as [id, n] (id)}<option value={id}>{n}</option>{/each}</select>{/if}
    <select bind:value={filial} aria-label={t('Филиал', 'Filial')}><option value="">{t('Все филиалы', 'Barcha filiallar')}</option>{#each values('filial') as [v, n] (v)}<option value={v}>{v} ({n})</option>{/each}</select>
    <select bind:value={brand} aria-label={t('Бренд', 'Brend')}><option value="">{t('Все бренды', 'Barcha brendlar')}</option>{#each values('brand') as [v, n] (v)}<option value={v}>{v} ({n})</option>{/each}</select>
    <select bind:value={status} aria-label={t('Статус заявки', 'Ariza holati')}><option value="">{t('Все статусы', 'Barcha holatlar')}</option>{#each values('requestStatus') as [v, n] (v)}<option value={v}>{v} ({n})</option>{/each}</select>
    <select bind:value={sort} aria-label={t('Порядок', 'Tartib')}><option value="cat">{t('Сначала срочные', 'Muhimlik bo‘yicha')}</option><option value="wait">{t('Дольше всех ждут', 'Eng uzoq kutayotgan')}</option><option value="age">{t('Самые старые заявки', 'Eng eski ariza')}</option></select>
    <button class="chip" class:on={urgent} aria-pressed={urgent} onclick={() => (urgent = !urgent)}>{t('Только срочные', 'Faqat zarur')}&nbsp;· {all.filter((r) => r.category === 'urgent').length}</button>
    {#if active}<button class="btn sm" onclick={clear}>{t('Сбросить', 'Tozalash')}</button>{/if}
    <Copy text={list.map((r) => r.request).join('\n')} label={t('Скопировать ID', 'ID larni nusxalash')} title={t('Номера всех заявок в списке', 'Ro‘yxatdagi hamma ariza raqamlari')} /></div>{/if}
  {#if preset && list.length}
    <div class="scroll-x"><table class="table az-table"><thead><tr><th>ID</th><th>{t('Причина', 'Sabab')}</th><th>{t('Заявка', 'Ariza')}</th><th>{t('Филиал', 'Filial')}</th><th>{t('Запрос оператора', 'Operator so‘rovi')}</th><th>{t('Ответ рег. менеджера', 'Region menejer javobi')}</th></tr></thead>
      <tbody>{#each list.slice(0, shown) as r (r.id)}
        <tr class="az-open" class:az-cur={row === r.id} tabindex="0" aria-expanded={row === r.id} onclick={(e) => { if (!(e.target as Element).closest('button, a')) row = row === r.id ? 0 : r.id; }} onkeydown={(e) => { if (e.key === 'Enter' && e.target === e.currentTarget) row = row === r.id ? 0 : r.id; }}>
          <td><div><Copy text={r.request} />{#if r.turn === 'reply'}<span class="az-sub az-late">{t('ждут вашего ответа', 'sizdan javob')}</span>{/if}{#if r.unread}<span class="az-pill good">{t('Новое', 'Yangi')}</span>{/if}</div></td>
          <td><span class="az-pill" class:bad={r.category === 'urgent'} class:warn={r.category === 'repeat' || r.category === 'overdue'}>{catName(r.category)}</span></td>
          <td><div>{[r.brand, r.product, r.model].filter(Boolean).join(' · ')}<span class="az-sub">{r.requestStatus} · {t('открыта', 'ochiq')} {r.age} {t('дн.', 'kun')}</span></div></td><td>{r.filial}</td>
          <td><div>{r.note || '—'}<span class="az-sub">{r.requestedBy}</span></div></td>
          <td><div>{#if r.status === 'answered'}<b class:az-late={r.open && r.promisedDate < st.cur!.today}>{dmy(r.promisedDate)}</b>{#if r.replyNote}<span class="az-sub">{r.replyNote}</span>{/if}{:else}{t('ждёт', 'kutmoqda')}: {waited(r.requestedAt)}{/if}{#if r.comments.length}<span class="az-sub">{t('комментариев', 'izohlar')}: {r.comments.length}</span>{/if}</div></td></tr>
        {#if row === r.id}<tr class="az-opened"><td colspan="6"><EtaCard {r} {changed} /></td></tr>{/if}
      {/each}</tbody></table></div>
    {#if list.length > shown}<div class="mt-4"><button class="btn" onclick={() => (shown += 30)}>{t('Показать ещё', 'Yana ko‘rsatish')} · {list.length - shown}</button></div>{/if}
  {:else}
  <div class="stack">
    {#each list.slice(0, shown) as r (r.id)}<EtaCard {r} {changed} />
    {:else}<section class="card"><EmptyState title={t('Здесь пусто', 'Bu yer bo‘sh')} hint={isManager() ? t('Запросы операторов появятся сразу, без обновления страницы.', 'Operatorlarning so‘rovlari sahifani yangilamasdan darhol ko‘rinadi.') : t('Найдите заявку выше и спросите срок у регионального менеджера.', 'Yuqorida arizani topib, region menejerdan muddatni so‘rang.')} /></section>{/each}
    {#if list.length > shown}<div><button class="btn" onclick={() => (shown += 30)}>{t('Показать ещё', 'Yana ko‘rsatish')} · {list.length - shown}</button></div>{/if}
  </div>
  {/if}
{/if}
