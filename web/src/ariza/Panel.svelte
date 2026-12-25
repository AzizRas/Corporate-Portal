<script lang="ts">
  // Панель справа, как в дашборде заявок: обычная — карточка, wide — список почти на весь экран, dock — рядом с таблицей (она остаётся доступной).
  import type { Snippet } from 'svelte';
  import { fly } from 'svelte/transition';
  import { cubicOut } from 'svelte/easing';
  import { t } from './core.svelte';
  let { onclose, title, sub = '', wide = false, dock = false, children }: { onclose: () => void; title: Snippet | string; sub?: string; wide?: boolean; dock?: boolean; children: Snippet } = $props();
  const roomy = matchMedia('(min-width: 1100px)'), calm = matchMedia('(prefers-reduced-motion: reduce)');
  let room = $state(roomy.matches), box: HTMLElement | undefined = $state();
  $effect(() => { const f = () => (room = roomy.matches); roomy.addEventListener('change', f); return () => roomy.removeEventListener('change', f); });
  const docked = $derived(dock && room);
  const slide = () => ({ x: 620, opacity: 1, duration: calm.matches ? 0 : 320, easing: cubicOut });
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
  <header class="azp-head"><div><h2>{#if typeof title === 'string'}{title}{:else}{@render title()}{/if}</h2>{#if sub}<p class="muted">{sub}</p>{/if}</div><button type="button" class="btn sm" use:focus onclick={onclose}>{t('Закрыть', 'Yopish')}</button></header>
  <div class="stack">{@render children()}</div>
{/snippet}
{#if docked}<aside class="azp-dock" bind:this={box} transition:fly|global={slide()}>{@render inner()}</aside>
{:else}<div class="modal-back azp-back" role="presentation" onmousedown={(e) => e.target === e.currentTarget && onclose()}>
  <div class="azp" class:wide role="dialog" aria-modal="true" tabindex="-1" bind:this={box} transition:fly|global={slide()}>{@render inner()}</div></div>{/if}
