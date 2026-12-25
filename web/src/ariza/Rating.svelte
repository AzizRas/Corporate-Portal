<script lang="ts">
  // «Рейтинг»: региональные менеджеры, операторы и отзывы клиентов. Кому какой раздел — как в дашборде.
  import './rating.css';
  import RatingBoard from './RatingBoard.svelte';
  import Operators from './Operators.svelte';
  import Feedback from './Feedback.svelte';
  import { role, t } from './core.svelte';
  const NAMES = { managers: () => t('Региональные менеджеры', 'Region menejerlar'), operators: () => t('Операторы', 'Operatorlar'), feedback: () => t('Отзывы клиентов', 'Mijozlar fikri') };
  type Tab = keyof typeof NAMES;
  const tabs: Tab[] = role() === 'operator' ? ['operators', 'feedback'] : role() === 'manager' ? ['managers', 'feedback'] : ['managers', 'operators', 'feedback'];
  let tab: Tab = $state(tabs[0]);
</script>

<div class="azr stack">
  <div class="tabs">{#each tabs as id (id)}<button class:on={tab === id} aria-pressed={tab === id} onclick={() => (tab = id)}>{NAMES[id]()}</button>{/each}</div>
  {#if tab === 'managers'}<RatingBoard />{:else if tab === 'operators'}<Operators />{:else}<Feedback />{/if}
</div>
