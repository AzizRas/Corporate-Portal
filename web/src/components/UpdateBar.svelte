<script lang="ts">
  // «Вышла новая версия» — появляется после выкладки (lib/update.ts); тексты здесь, чтобы не утяжелять стартовый словарь
  import { app } from '../lib/state.svelte';
  let shown = $state(true);
  const uz = $derived(app.lang === 'uz');
</script>

{#if shown}
  <div class="up" role="status">
    <span>{uz ? 'Yangi versiya chiqdi' : 'Вышла новая версия'}</span>
    <button type="button" class="go" onclick={() => location.reload()}>{uz ? 'Yangilash' : 'Обновить'}</button>
    <button type="button" class="later" onclick={() => (shown = false)}>{uz ? 'Keyinroq' : 'Позже'}</button>
  </div>
{/if}

<style>
  .up { position: fixed; left: 50%; bottom: calc(84px + env(safe-area-inset-bottom)); transform: translateX(-50%); z-index: 1900; display: flex; align-items: center; gap: 8px; max-width: calc(100vw - 24px); padding: 8px 8px 8px 16px; border-radius: 14px; border: 1px solid var(--border); background: var(--card); color: var(--text); box-shadow: 0 8px 28px rgba(0, 0, 0, .22); font-size: 14px; font-weight: 600; white-space: nowrap; }
  button { min-height: 36px; padding: 0 12px; border: 0; border-radius: 10px; font: inherit; cursor: pointer; }
  .go { background: var(--accent); color: var(--grad-ink); }
  .later { background: none; color: var(--muted); }
</style>
