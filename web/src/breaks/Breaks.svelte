<script lang="ts">
  import { app } from '../lib/state.svelte';
  import { bt } from './b18n';
  import My from './My.svelte';
  import Board from './Board.svelte';
  import Settings from './Settings.svelte';
  import Stats from './Stats.svelte';
  import Log from './Log.svelte';
  const control = $derived(app.user?.breaks === 'control'), admin = $derived(!!app.user?.roles.includes('admin'));
  let tab: 'board' | 'stats' | 'mine' | 'log' | 'settings' = $state('board');
  const tabs = $derived((['board', 'stats', 'mine', 'log', 'settings'] as const).filter((x) => x !== 'settings' || admin));
</script>

{#if !control}<My />
{:else}
  <div class="tabs" role="tablist">{#each tabs as x}<button role="tab" aria-selected={tab === x} onclick={() => (tab = x)}>{bt(x)}</button>{/each}</div>
  {#if tab === 'board'}<Board />{:else if tab === 'stats'}<Stats />{:else if tab === 'mine'}<My />{:else if tab === 'log'}<Log />{:else}<Settings />{/if}
{/if}

<style>
  .tabs { display: flex; flex-wrap: wrap; gap: 4px; width: fit-content; max-width: 100%; padding: 4px; margin-bottom: 16px; border-radius: 14px; background: var(--card); border: 1px solid var(--border); }
  @media (max-width: 880px) { .tabs { flex-wrap: nowrap; overflow-x: auto; scrollbar-width: none; } button { flex: none; } }
  button { border: 0; border-radius: 10px; min-height: 40px; padding: 0 16px; background: none; color: var(--muted); font: inherit; font-weight: 700; cursor: pointer; }
  button:hover { color: var(--text); } button[aria-selected='true'] { background: color-mix(in srgb, var(--accent) 14%, var(--card)); color: var(--accent-ink); }
</style>
