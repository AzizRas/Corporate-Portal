<script lang="ts">
  // Открытые заявки двумя цветами: в срок и просроченные — полоса, числа и проценты.
  import { fmt, lateShare } from './map-core';
  import { t } from './core.svelte';
  let { s }: { s: { open: number; overdue: number } } = $props();
  const ok = $derived(s.open ? (100 * (s.open - s.overdue)) / s.open : 0), late = $derived(lateShare(s));
</script>

<svg class="split" viewBox="0 0 100 6" preserveAspectRatio="none" aria-hidden="true"><rect class="track" width="100" height="6" />{#if s.open}<rect class="ok" width={ok} height="6" /><rect class="late" x={ok} width={100 - ok} height="6" />{/if}</svg>
{#if late === null}<small class="parts">{t('Открытых заявок нет', 'Ochiq ariza yo‘q')}</small>
{:else}<small class="parts"><span class="ok">{t('В срок', 'Ochiq')} <b>{fmt(s.open - s.overdue)}</b> · {100 - late}%</span><span class="late">{t('Просрочено', 'Kechikkan')} <b>{fmt(s.overdue)}</b> · {late}%</span></small>{/if}
