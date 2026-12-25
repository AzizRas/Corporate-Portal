<script lang="ts">
  // Кнопки брендов с числом заявок: карта и статистика. 0 — все бренды.
  import { fmt } from './map-core';
  import { t } from './core.svelte';
  let { brands, counts, brand = $bindable() }: { brands: { id: number; name: string; logo: number | null }[]; counts: Map<number, number>; brand: number } = $props();
</script>

<div class="brandbar" role="group" aria-label={t('Бренд', 'Brend')}>{#each [{ id: 0, name: t('Все бренды', 'Barchasi'), logo: null }, ...brands] as b (b.id)}
  <button type="button" aria-pressed={brand === b.id} title={b.name} onclick={() => (brand = b.id)}>{#if b.logo}<img src="/api/ariza/brands/{b.id}/logo?v={b.logo}" alt={b.name} />{:else}<span>{b.name}</span>{/if}<small>{fmt(counts.get(b.id) ?? 0)}</small></button>{/each}</div>
