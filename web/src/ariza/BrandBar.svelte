<script lang="ts">
  // Кнопки брендов: карта, статистика, отчёт. 0 — все бренды. counts — число у бренда (без него только имена), names — имя рядом с логотипом.
  import { fmt } from './map-core';
  import { t } from './core.svelte';
  import { fitLogo, type Fitted } from './brand-logo';
  type Brand = { id: number; name: string; logo: number | null; src?: string };
  let { brands, counts = null, names = false, brand = $bindable() }: { brands: Brand[]; counts?: Map<number, number> | null; names?: boolean; brand: number } = $props();

  let fitted: Record<string, Fitted> = $state({});
  $effect(() => {
    for (const b of brands) if (b.logo) {
      const url = b.src ?? `/api/ariza/brands/${b.id}/logo?v=${b.logo}`;
      void fitLogo(url).then((x) => { if (x) fitted[url] = x; });
    }
  });
</script>

<div class="brandbar" role="group" aria-label={t('Бренд', 'Brend')}>{#each [{ id: 0, name: t('Все бренды', 'Barchasi'), logo: null } as Brand, ...brands] as b (b.id)}
  {@const url = b.logo ? b.src ?? `/api/ariza/brands/${b.id}/logo?v=${b.logo}` : ''}
  <button type="button" aria-pressed={brand === b.id} title={b.name} onclick={() => (brand = b.id)}>
    {#if url}<span class="bplate bfit" style:background={fitted[url]?.bg}><img src={fitted[url]?.src ?? url} alt={names ? '' : b.name} /></span>
    {:else if !b.id}<span class="bplate" aria-hidden="true"><svg width="18" height="18" viewBox="0 0 18 18" fill="currentColor"><rect x="1" y="1" width="7" height="7" rx="2" /><rect x="10" y="1" width="7" height="7" rx="2" /><rect x="1" y="10" width="7" height="7" rx="2" /><rect x="10" y="10" width="7" height="7" rx="2" /></svg></span>
    {:else if names}<span class="bplate" aria-hidden="true">{b.name.slice(0, 1).toUpperCase()}</span>{/if}
    {#if names || !url}<span class="bname">{b.name}</span>{/if}
    {#if counts}<small>{fmt(counts.get(b.id) ?? 0)}</small>{/if}
  </button>{/each}</div>
