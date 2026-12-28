<script lang="ts">
  // «Рейтинг»: региональные менеджеры, операторы и отзывы клиентов. Операторам не показываем менеджеров, менеджерам — операторов и отзывы (так же закрыт и API).
  import './rating.css';
  import RatingBoard from './RatingBoard.svelte';
  import Operators from './Operators.svelte';
  import Feedback from './Feedback.svelte';
  import { role, t } from './core.svelte';
  const NAMES = { managers: () => t('Региональные менеджеры', 'Region menejerlar'), operators: () => t('Операторы', 'Operatorlar'), feedback: () => t('Отзывы клиентов', 'Mijozlar fikri') };
  type Tab = keyof typeof NAMES;
  const tabs: Tab[] = role() === 'operator' ? ['operators', 'feedback'] : role() === 'manager' ? ['managers'] : ['managers', 'operators', 'feedback'];
  let tab: Tab = $state(tabs[0]);
</script>

<div class="azr stack">
  {#if tabs.length > 1}<div class="tabs">{#each tabs as id (id)}<button class:on={tab === id} aria-pressed={tab === id} onclick={() => (tab = id)}>{NAMES[id]()}</button>{/each}</div>{/if}
  {#if tab === 'managers'}<RatingBoard />{:else if tab === 'operators'}<Operators />{:else}<Feedback />{/if}
</div>
