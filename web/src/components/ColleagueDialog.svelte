<script lang="ts">
  import { onMount } from 'svelte';
  import { app, colleaguePreview } from '../lib/state.svelte';
  import Colleague from '../pages/Colleague.svelte';
  import Icon from './Icon.svelte';

  let { id }: { id: number } = $props();
  let dialog: HTMLDialogElement;
  const uz = $derived(app.lang === 'uz');

  onMount(() => {
    const element = dialog;
    element.showModal();
    return () => element.close();
  });

  function dismiss(event: Event) {
    if (event.currentTarget === dialog && colleaguePreview.id === id) colleaguePreview.id = null;
  }
</script>

<dialog bind:this={dialog} onclose={dismiss} aria-label={uz ? 'Hamkasb profili' : 'Профиль коллеги'}>
  <form method="dialog" class="close">
    <button class="btn" aria-label={uz ? 'Yopish' : 'Закрыть'}><Icon name="close" /></button>
  </form>
  <Colleague {id} preview />
</dialog>

<style>
  dialog {
    position: fixed;
    inset: 0 0 0 auto;
    margin: auto clamp(0px, 3vw, 36px) auto auto;
    width: min(440px, 100%);
    max-width: 100%;
    max-height: 92dvh;
    overflow: auto;
    padding: 0;
    border: 1px solid var(--border);
    border-radius: 24px;
    color: var(--text);
    background: var(--card);
    box-shadow: 0 18px 64px #0005;
  }
  dialog::backdrop { background: #12121485; }
  .close { position: absolute; z-index: 1; top: 12px; right: 12px; }
  .close button { display: grid; place-items: center; min-width: 44px; min-height: 44px; padding: 0; }
  @media (max-width: 560px) {
    dialog { inset: auto 0 0; margin: auto 0 0; border-radius: 24px 24px 0 0; width: 100%; }
  }
</style>
