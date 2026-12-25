<script lang="ts">
  // «Загрузка и настройки»: загрузка файлов, справочники (администратор заявок) и история изменений.
  import Load from './Load.svelte';
  import Refs from './Refs.svelte';
  import History from './History.svelte';
  import { role, t } from './core.svelte';
  const NAMES = { load: () => t('Загрузка', 'Yuklash'), refs: () => t('Регионы и бренды', 'Hudud va brendlar'), history: () => t('История', 'Tarix') };
  type Tab = keyof typeof NAMES;
  const tabs: Tab[] = role() === 'admin' ? ['load', 'refs', 'history'] : ['load', 'history'];
  let tab: Tab = $state('load');
</script>

<div class="tabs">{#each tabs as id (id)}<button class:on={tab === id} aria-pressed={tab === id} onclick={() => (tab = id)}>{NAMES[id]()}</button>{/each}</div>
{#if tab === 'load'}<Load />{:else if tab === 'refs'}<Refs />{:else}<History />{/if}
