<script lang="ts">
  // Язык интерфейса прямо из боковой колонки (и «Ещё» на телефоне): RU | UZ, как в Telegram — без перехода в настройки.
  // Выбор сохраняется в профиле (setLang → PATCH /api/me), поэтому на других устройствах откроется тот же язык.
  // В свёрнутой колонке — одна кнопка с текущим языком: щелчок переключает на другой.
  import { app, setLang } from '../lib/state.svelte';
  let { compact = false }: { compact?: boolean } = $props();
  const LANGS = [['ru', 'RU', 'Русский'], ['uz', 'UZ', 'O‘zbekcha']] as const;
  const other = $derived(app.lang === 'ru' ? 'uz' : 'ru');
</script>

{#if compact}
  <button type="button" class="ls-one" title={app.lang === 'ru' ? 'O‘zbekchaga o‘tish' : 'Переключить на русский'} aria-label={app.lang === 'ru' ? 'O‘zbekcha' : 'Русский'} onclick={() => setLang(other)}>{app.lang.toUpperCase()}</button>
{:else}
  <div class="ls" role="radiogroup" aria-label={app.lang === 'uz' ? 'Til' : 'Язык'} style:--i={app.lang === 'uz' ? 1 : 0}>
    <i class="ls-thumb" aria-hidden="true"></i>
    {#each LANGS as [code, short, name] (code)}
      <button type="button" role="radio" aria-checked={app.lang === code} class:on={app.lang === code} title={name} onclick={() => app.lang !== code && setLang(code)}>{short}</button>
    {/each}
  </div>
{/if}

<style>
  .ls { position: relative; display: inline-grid; grid-template-columns: 1fr 1fr; flex: none; padding: 3px; border-radius: 10px; background: color-mix(in srgb, var(--text) 8%, transparent); }
  .ls-thumb { position: absolute; top: 3px; bottom: 3px; left: 3px; width: calc(50% - 3px); border-radius: 7px; background: var(--card-2); box-shadow: 0 1px 3px #0003;
    translate: calc(var(--i) * 100%) 0; transition: translate var(--dur-3, 280ms) var(--ease-out, ease-out); }
  .ls button { position: relative; z-index: 1; min-width: 34px; padding: 4px 8px; border: 0; background: none; color: var(--muted); font: inherit; font-size: 12px; font-weight: 700; letter-spacing: .03em; cursor: pointer; border-radius: 7px; transition: color var(--dur-2, 200ms); }
  .ls button.on { color: var(--text); }
  .ls button:hover:not(.on) { color: var(--text); }
  .ls-one { border: 0; border-radius: 8px; padding: 4px 8px; background: color-mix(in srgb, var(--text) 8%, transparent); color: var(--text); font: inherit; font-size: 12px; font-weight: 700; cursor: pointer; }
  .ls-one:hover { background: color-mix(in srgb, var(--text) 14%, transparent); }
</style>
