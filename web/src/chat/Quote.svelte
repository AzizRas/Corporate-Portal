<script lang="ts">
  // Цитата в пузыре, как в Telegram: кому ответили (своим цветом) и на что — миниатюра и слова либо вид вложения.
  import Icon from '../components/Icon.svelte';
  import { personName } from '../lib/deleted';
  import MediaThumb from './MediaThumb.svelte';
  import { brief, nameColor } from './media-kind';
  let { m, onclick }: { m: any; onclick: () => void } = $props();
  const b = $derived(brief({ body: m.reply_quote || m.reply_body, ...(m.reply_media ?? {}) }));
</script>

<button type="button" class="ch-quote {nameColor(m.reply_user_id)}" {onclick}>
  {#if b.thumb}<MediaThumb file={b.thumb} />{/if}
  <span class="ch-quote-t"><b>{personName(m.reply_author)}</b><span class:kind={!b.text} class:part={!!m.reply_quote}>{#if b.text}{b.text}{:else}{#if b.icon && !b.thumb}<Icon name={b.icon} inline />{/if}{b.label}{/if}</span></span>
</button>
