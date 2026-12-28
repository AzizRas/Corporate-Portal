<script lang="ts">
  // Панель «ответ на сообщение» над полем ввода — единый вид для чата и комментариев. Клик по тексту ведёт к сообщению.
  import Icon from '../components/Icon.svelte';
  import { firstName } from '../lib/deleted';
  import { wt } from '../lib/w18n';
  import MediaThumb from './MediaThumb.svelte';
  import { brief, nameColor } from './media-kind';
  let { msg, onjump, onclose }: { msg: any; onjump: () => void; onclose: () => void } = $props();
  const b = $derived(brief(msg?.quote ? { ...msg, body: msg.quote } : msg));
</script>

<div class="ch-replybar {nameColor(msg?.user_id)}">
  <span class="ch-replybar-ic"><Icon name="reply" /></span>
  {#if b.thumb}<MediaThumb file={b.thumb} />{/if}
  <button type="button" class="ch-replybar-t" onclick={onjump}>
    <b>{wt('ch_reply_to', { n: firstName(msg?.author) })}</b>
    <span>{#if b.text}{msg?.quote ? `«${b.text}»` : b.text}{:else}{#if b.icon && !b.thumb}<Icon name={b.icon} inline /> {/if}{b.label}{/if}</span>
  </button>
  <button type="button" class="ch-ib" aria-label={wt('ch_close')} onclick={onclose}><Icon name="close" /></button>
</div>
