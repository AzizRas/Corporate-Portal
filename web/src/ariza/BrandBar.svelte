<script lang="ts">
  // Кнопки брендов: карта, статистика, отчёт. 0 — все бренды. counts — число у бренда (без него только имена), names — имя рядом с логотипом.
  import { fmt } from './map-core';
  import { t } from './core.svelte';
  type Brand = { id: number; name: string; logo: number | null; src?: string };
  let { brands, counts = null, names = false, brand = $bindable() }: { brands: Brand[]; counts?: Map<number, number> | null; names?: boolean; brand: number } = $props();
</script>

<div class="brandbar" role="group" aria-label={t('Бренд', 'Brend')}>{#each [{ id: 0, name: t('Все бренды', 'Barchasi'), logo: null } as Brand, ...brands] as b (b.id)}
  <button type="button" aria-pressed={brand === b.id} title={b.name} onclick={() => (brand = b.id)}>{#if b.logo}<img src={b.src ?? `/api/ariza/brands/${b.id}/logo?v=${b.logo}`} alt={names ? '' : b.name} />{#if names}<span>{b.name}</span>{/if}{:else}<span>{b.name}</span>{/if}{#if counts}<small>{fmt(counts.get(b.id) ?? 0)}</small>{/if}</button>{/each}</div>
