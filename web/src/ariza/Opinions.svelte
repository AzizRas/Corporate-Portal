<script lang="ts">
  // Список мнений клиентов: недовольные без ответа (раздел «Запросы срока») или записанные мной (окно «Заявки» в чатах). Пустой не показывается.
  import { api } from '../lib/api';
  import { useLive } from '../lib/live.svelte';
  import { refreshAriza } from '../lib/notify.svelte';
  import OpinionCard from './OpinionCard.svelte';
  import { t } from './core.svelte';
  let { mine = false, onopen, onuser, known }: { mine?: boolean; onopen?: (id: string) => void; onuser?: (id: number) => void; known?: (id: number) => boolean } = $props();
  let rows: any[] = $state([]), shown = $state(5);
  const load = async () => { try { rows = (await api.get(`/api/ariza/opinions${mine ? '?mine=1' : ''}`)).rows; } catch { /* основной список страницы сам покажет ошибку связи */ } };
  void load();
  useLive('ariza', (ev) => { if (ev.type !== 'akt' && ev.type !== 'calls') void load(); });
  const changed = () => { void load(); void refreshAriza(); };
</script>

{#if rows.length}<section class="stack mb-4">
  <h3>{mine ? t('Мнения клиентов, записанные мной', 'Men yozgan mijoz fikrlari') : t(`Недовольные клиенты: ${rows.length}`, `Norozi mijozlar: ${rows.length}`)}</h3>
  {#each rows.slice(0, shown) as o (o.id)}<OpinionCard {o} {changed} {onopen} {onuser} {known} />{/each}
  {#if rows.length > shown}<button type="button" class="btn sm" onclick={() => (shown += 20)}>{t('Показать ещё', 'Yana ko‘rsatish')} ({rows.length - shown})</button>{/if}
</section>{/if}
