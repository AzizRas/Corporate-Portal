<script lang="ts">
  // На телефоне текст в ленте не выделяется (долгое нажатие открывает меню), поэтому для части сообщения — отдельное окно, как в Telegram.
  import { onMount } from 'svelte';
  import Modal from '../components/Modal.svelte';
  import { wt } from '../lib/w18n';
  import { plainText } from './rich';
  import { QUOTE_MAX } from './quote-mark';
  let { body, canReply, onquote, onclose }: { body: string; canReply: boolean; onquote: (text: string) => void; onclose: () => void } = $props();
  const text = $derived(plainText(body));
  let el: HTMLElement | undefined = $state(), picked = $state('');
  // скрытое под спойлер здесь стоит точками — такую часть сервер цитировать не даст
  const quotable = $derived(!!picked && picked.length <= QUOTE_MAX && !/•{3}/.test(picked));
  function read() {
    const s = window.getSelection();
    if (!s?.rangeCount || !el || !el.contains(s.anchorNode) || !el.contains(s.focusNode)) return;
    picked = s.toString().trim();
  }
  onMount(() => {
    // сначала выделено всё: остаётся подвинуть края
    if (el) window.getSelection()?.selectAllChildren(el);
    read();
    document.addEventListener('selectionchange', read);
    return () => { document.removeEventListener('selectionchange', read); window.getSelection()?.removeAllRanges(); };
  });
  async function copy() { try { await navigator.clipboard.writeText(picked || text); } catch { /* нет доступа к буферу */ } onclose(); }
  const keep = (e: Event) => e.preventDefault();   // нажатие на кнопку не снимает выделение
</script>

<Modal {onclose}>
  <h2>{wt('ch_pick_part')}</h2>
  <p class="muted st-hint">{picked.length > QUOTE_MAX ? wt('ch_pick_long', { n: QUOTE_MAX }) : wt('ch_pick_hint')}</p>
  <div class="st-text" bind:this={el}>{text}</div>
  <div class="st-acts">
    <button type="button" class="btn" onmousedown={keep} onclick={copy}>{wt('ch_pick_copy')}</button>
    {#if canReply}<button type="button" class="btn grad" disabled={!quotable} onmousedown={keep} onclick={() => onquote(picked)}>{wt('ch_reply_short')}</button>{/if}
  </div>
</Modal>

<style>
  .st-hint { margin: 4px 0 12px; font-size: 13.5px; }
  .st-text { max-height: 46vh; overflow-y: auto; padding: 12px 14px; border-radius: 12px; background: var(--card-2); font-size: 16px; line-height: 1.5; white-space: pre-wrap; overflow-wrap: anywhere; user-select: text; -webkit-user-select: text; -webkit-touch-callout: default; }
  .st-acts { display: flex; gap: 10px; margin-top: 14px; }
  .st-acts .btn { flex: 1; min-height: 46px; justify-content: center; }
</style>
