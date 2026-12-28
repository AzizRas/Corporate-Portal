<script module lang="ts">
  // Поиск смонтирован один раз (в боковой колонке). Открывают его три способа: кнопка в колонке, лупа в верхней панели телефона и Ctrl+K — состояние общее.
  export const ui = $state({ open: false });
  export function openSearch() { ui.open = true; }
</script>

<script lang="ts">
  // В стартовом пакете — только кнопка и Ctrl+K. Само окно (SearchPanel) подгружается при первом открытии,
  // а при наведении на кнопку — заранее, чтобы к щелчку оно уже было готово.
  import { wt } from '../lib/w18n-core';
  import Icon from './Icon.svelte';
  let Panel: any = $state(null);
  const preload = () => import('./SearchPanel.svelte').then((m) => (Panel = m.default));
  $effect(() => { if (ui.open && !Panel) void preload(); });
  function key(e: KeyboardEvent) {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); ui.open = !ui.open; }
  }
</script>

<svelte:window onkeydown={key} />

<button class="nv" title="{wt('sr_open')} (Ctrl+K)" onclick={openSearch} onpointerenter={() => { if (!Panel) void preload(); }}><i><Icon name="search" /></i><span class="lbl">{wt('sr_open')}</span><kbd>Ctrl K</kbd></button>

{#if Panel}<Panel />{/if}
