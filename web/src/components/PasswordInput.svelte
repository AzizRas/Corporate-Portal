<script lang="ts">
  // Поле пароля с «глазом». show можно связать у пары «новый — повтор», чтобы оба поля открывались вместе
  import { app } from '../lib/state.svelte';
  import Icon from './Icon.svelte';

  let { value = $bindable(''), show = $bindable(false), autocomplete = 'new-password' }:
    { value?: string; show?: boolean; autocomplete?: 'new-password' | 'current-password' } = $props();
  const label = $derived(app.lang === 'uz' ? 'Parolni ko‘rsatish' : 'Показать пароль');
</script>

<span class="pw">
  <input type={show ? 'text' : 'password'} bind:value {autocomplete} autocapitalize="off" spellcheck="false" required />
  <button type="button" class:on={show} onclick={() => (show = !show)} aria-label={label} title={label} aria-pressed={show}><Icon name="eye" inline /></button>
</span>

<style>
  .pw { position: relative; display: block; margin-top: 6px; }
  .pw input { padding-right: 48px; color: var(--text); }
  .pw input::-ms-reveal { display: none; }
  .pw button { position: absolute; top: 0; right: 0; bottom: 0; width: 44px; display: grid; place-items: center; padding: 0; border: 0; background: transparent; color: var(--muted); font-size: 18px; cursor: pointer; }
  .pw button.on { color: var(--accent); }
</style>
