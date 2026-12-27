<script lang="ts">
  import { app } from '../lib/state.svelte';
  import { bt } from './b18n';
  import My from './My.svelte';
  import Board from './Board.svelte';
  import Settings from './Settings.svelte';
  import Log from './Log.svelte';
  const control = $derived(app.user?.breaks === 'control'), admin = $derived(!!app.user?.roles.includes('admin'));
  let tab: 'board' | 'mine' | 'log' | 'settings' = $state('board');
  const tabs = $derived((['board', 'mine', 'log', 'settings'] as const).filter((x) => x !== 'settings' || admin));
</script>

{#if !control}<My />
{:else}
  <div class="tabs" role="tablist">{#each tabs as x}<button class="btn sm" class:grad={tab === x} role="tab" aria-selected={tab === x} onclick={() => (tab = x)}>{bt(x)}</button>{/each}</div>
  {#if tab === 'board'}<Board />{:else if tab === 'mine'}<My />{:else if tab === 'log'}<Log />{:else}<Settings />{/if}
{/if}

<style>
  .tabs { display: flex; flex-wrap: wrap; gap: 8px; margin-bottom: 14px; }
</style>
