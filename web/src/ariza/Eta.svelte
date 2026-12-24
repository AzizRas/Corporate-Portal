<script lang="ts">
  // Запросы срока: оператор спрашивает, менеджер региона отвечает датой. Списки приходят одним запросом и обновляются по событиям.
  import { api } from '../lib/api';
  import { useLive } from '../lib/live.svelte';
  import { refreshAriza } from '../lib/notify.svelte';
  import ErrorState from '../components/ErrorState.svelte';
  import EmptyState from '../components/EmptyState.svelte';
  import Skeleton from '../components/Skeleton.svelte';
  import EtaCard from './EtaCard.svelte';
  import Find from './Find.svelte';
  import { isManager, regionName, t } from './core.svelte';

  let data: Record<string, any[]> | null = $state(null), error: unknown = $state(null), tab = $state('pending'), q = $state(''), region = $state(''), shown = $state(30);
  const load = () => api.get('/api/ariza/eta').then((r) => { data = r; error = null; }).catch((e) => { if (!data) error = e; });
  load();
  useLive('ariza', (ev) => { if (ev.type !== 'akt') void load(); });
  const changed = () => { void load(); void refreshAriza(); };
  const TABS = $derived([['pending', t('Ждут ответа', 'Javob kutmoqda')], ['fresh', t('Новые сообщения', 'Yangi xabarlar')], ['answered', t('Отвечено', 'Javob berilgan')], ['closed', t('Заявка закрыта', 'Ariza yopilgan')]]);
  const all = $derived(Object.values(data ?? {}).flat());
  const regions = $derived([...new Map(all.map((r) => [String(r.regionId ?? 0), regionName(r)]))].sort((a, b) => a[1].localeCompare(b[1])));
  const list = $derived((data?.[tab] ?? []).filter((r) => (!region || String(r.regionId ?? 0) === region) && (!q.trim() || [r.request, r.model, r.filial].some((x) => String(x ?? '').toLowerCase().includes(q.trim().toLowerCase())))));
</script>

{#if !isManager()}<Find {changed} />{/if}
{#if error}<ErrorState {error} retry={load} />
{:else if !data}<Skeleton card rows={6} />
{:else}
  <div class="tabs">{#each TABS as [k, n] (k)}<button class:on={tab === k} onclick={() => { tab = k; shown = 30; }}>{n} · {data[k].length}</button>{/each}</div>
  {#if all.length}<div class="az-bar mb-4"><input type="search" bind:value={q} placeholder={t('Заявка, модель или филиал', 'Ariza, model yoki filial')} aria-label={t('Поиск', 'Qidiruv')} />
    {#if regions.length > 1}<select bind:value={region} aria-label={t('Регион', 'Hudud')}><option value="">{t('Все регионы', 'Barcha hududlar')}</option>{#each regions as [id, n] (id)}<option value={id}>{n}</option>{/each}</select>{/if}</div>{/if}
  <div class="stack">
    {#each list.slice(0, shown) as r (r.id)}<EtaCard {r} {changed} />
    {:else}<section class="card"><EmptyState title={t('Здесь пусто', 'Bu yer bo‘sh')} hint={isManager() ? t('Запросы операторов появятся сразу, без обновления страницы.', 'Operatorlarning so‘rovlari sahifani yangilamasdan darhol ko‘rinadi.') : t('Найдите заявку выше и спросите срок у регионального менеджера.', 'Yuqorida arizani topib, region menejerdan muddatni so‘rang.')} /></section>{/each}
    {#if list.length > shown}<div><button class="btn" onclick={() => (shown += 30)}>{t('Показать ещё', 'Yana ko‘rsatish')} · {list.length - shown}</button></div>{/if}
  </div>
{/if}
