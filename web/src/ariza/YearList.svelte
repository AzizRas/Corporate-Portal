<script lang="ts">
  // Список «название — полоса — число»; total — показать долю, rank — номера мест.
  import { fmt } from './map-core';
  import { t } from './core.svelte';
  let { rows, total = 0, rank = false }: { rows: [string, number][]; total?: number; rank?: boolean } = $props();
  const max = $derived(Math.max(0, ...rows.map(([, n]) => n)));
</script>

<ol class="yrows">{#each rows as [name, n], i (name)}<li>{#if rank}<em>{i + 1}</em>{/if}<span>{name}<svg class="meter" viewBox="0 0 100 6" preserveAspectRatio="none" aria-hidden="true"><rect class="track" width="100" height="6" /><rect class="fill" width={max ? Math.max(1, (100 * n) / max) : 0} height="6" /></svg></span><b>{fmt(n)}{#if total}<small>{Math.round((100 * n) / total)}%</small>{/if}</b></li>
{:else}<li class="muted">{t('Нет данных', 'Ma’lumot yo‘q')}</li>{/each}</ol>
