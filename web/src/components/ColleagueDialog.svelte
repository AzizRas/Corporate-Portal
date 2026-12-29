<script lang="ts">
  import { esc } from '../lib/esc';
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

<dialog bind:this={dialog} use:esc={() => dialog.close()} onclose={dismiss} aria-label={uz ? 'Hamkasb profili' : 'Профиль коллеги'}>
  <form method="dialog" class="close">
    <button class="btn" aria-label={uz ? 'Yopish' : 'Закрыть'}><Icon inline name="close" /></button>
  </form>
  <Colleague {id} preview />
</dialog>

<style>
  dialog {
    position: fixed;
    inset: 0;
    margin: auto;
    width: min(440px, calc(100% - 32px));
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
  dialog::backdrop { background: #12112285; }
  .close { position: absolute; z-index: 1; top: 12px; right: 12px; }
  .close button { display: grid; place-items: center; min-width: 44px; min-height: 44px; padding: 0; color: var(--text); }
</style>
