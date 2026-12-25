<script lang="ts">
  // Панель справа, как в дашборде заявок: обычная — карточка, wide — список почти на весь экран, dock — рядом с таблицей (она остаётся доступной), from — окно посередине, выходящее из области карты.
  import type { Snippet } from 'svelte';
  import { fly } from 'svelte/transition';
  import { t } from './core.svelte';
  import { drawer, enter, genie, pin, shade, type Point } from './motion';
  let { onclose, title, sub = '', wide = false, dock = false, from, children }: { onclose: () => void; title: Snippet | string; sub?: string; wide?: boolean; dock?: boolean; from?: () => Point; children: Snippet } = $props();
  const roomy = matchMedia('(min-width: 1100px)');
  let room = $state(roomy.matches), box: HTMLElement | undefined = $state();
  $effect(() => { const f = () => (room = roomy.matches); roomy.addEventListener('change', f); return () => roomy.removeEventListener('change', f); });
  const docked = $derived(dock && room);
  // Esc закрывает верхнее окно: если поверх панели открыто другое, панель остаётся
  function key(e: KeyboardEvent) {
    if (e.key !== 'Escape' || e.defaultPrevented) return;
    const tops = document.querySelectorAll('.modal-back');
    if (docked ? !tops.length : tops[tops.length - 1]?.contains(box!)) onclose();
  }
  const focus = (n: HTMLElement) => { n.focus({ preventScroll: true }); };
</script>

<svelte:window onkeydown={key} />
{#snippet inner()}
  <header class="azp-head" use:pin={'--azh'}><div><h2>{#if typeof title === 'string'}{title}{:else}{@render title()}{/if}</h2>{#if sub}<p class="muted">{sub}</p>{/if}</div><button type="button" class="btn sm" use:focus onclick={onclose}>{t('Закрыть', 'Yopish')}</button></header>
  <div class="stack">{@render children()}</div>
{/snippet}
{#if docked}<aside class="azp-dock" bind:this={box} use:enter transition:fly|global={drawer()}>{@render inner()}</aside>
{:else}<div class="modal-back azp-back" role="presentation" transition:shade|global onmousedown={(e) => e.target === e.currentTarget && onclose()}>
  {#if from}<div class="azp azp-mid" class:wide role="dialog" aria-modal="true" tabindex="-1" bind:this={box} use:enter in:genie|global={{ at: from }} out:genie|global={{ at: from, out: true }}>{@render inner()}</div>
  {:else}<div class="azp" class:wide role="dialog" aria-modal="true" tabindex="-1" bind:this={box} use:enter transition:fly|global={drawer()}>{@render inner()}</div>{/if}</div>{/if}
