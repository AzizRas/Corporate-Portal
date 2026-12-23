<script lang="ts">
  import type { HubItem } from '../lib/nav-core';
  import Icon from './Icon.svelte';
  import { strip } from '../lib/strip.svelte';
  // Заголовок раздела с подзаголовком «для кого» и единственный ряд вкладок раздела: переключение между страницами одного раздела меню.
  // Страницы внутри раздела своих рядов вкладок не рисуют; допускается только переключатель-фильтр Segmented (ТЗ №4, A6).
  // Если в разделе одна вкладка, ряд не рисуется, а заголовок и подзаголовок остаются.
  // art — полоса с горами; в «Управлении» её нет, там обычный заголовок, а вкладки на компьютере показывает боковая колонка.
  // bare — рабочий инструмент (помощник оператора): полосы с заголовком нет, чтобы содержимое было на первом экране.
  let { items, active, title, sub, art = true, bare = false }: { items: HubItem[]; active?: string; title: string; sub: string; art?: boolean; bare?: boolean } = $props();
</script>

{#if !bare}<div class:pk-strip={art} class:plain={!art}>
<header class="hub-head">
  <h2>{title}</h2>
  {#if sub}<p class="muted small">{sub}</p>{/if}
</header>
{#if art && strip.run}<button class="btn grad" onclick={strip.run}>+ {strip.label}</button>{/if}
</div>{/if}
{#if items.length > 1}
  <nav class="tabs hub-tabs" aria-label={title}>
    {#each items as i (i.id)}
      <a href={'#' + i.href} class:on={active === i.id} data-tour={'nav-' + i.id} aria-current={active === i.id ? 'page' : undefined}>
        <Icon inline name={i.icon} />{i.label}{#if i.badge}<em class="hub-badge">{i.badge > 99 ? '99+' : i.badge}</em>{/if}
      </a>
    {/each}
  </nav>
{/if}

<style>
  .plain { margin-bottom: var(--sp-4); }
  .plain h2 { font-size: clamp(26px, 2.4vw, 36px); font-weight: 800; letter-spacing: -.045em; line-height: 1.16; }
  .plain p { margin-top: var(--sp-1); }
  .hub-tabs { margin-bottom: var(--sp-4); }
  .hub-tabs a { display: inline-flex; align-items: center; gap: var(--sp-2); }
  .hub-badge { font-style: normal; background: var(--grad); color: var(--grad-ink); border-radius: 10px; padding: 0 6px; font-size: 11px; font-weight: 700; }
  /* у страницы есть свой заголовок — второй над ним не нужен */
  :global(.main:has(.page-head h1)) .plain { display: none; }
  @media (min-width: 881px) { :global(.app--admin:has(.side:not(.collapsed))) .plain ~ .hub-tabs { display: none; } }
</style>
