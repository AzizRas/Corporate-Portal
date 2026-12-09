<script lang="ts">
  // Панель «ответ на сообщение» над полем ввода — единый вид для чата и комментариев. Клик по тексту ведёт к сообщению.
  import Icon from '../components/Icon.svelte';
  import { wt } from '../lib/w18n';
  import { plainText } from './rich';
  let { msg, onjump, onclose }: { msg: any; onjump: () => void; onclose: () => void } = $props();
  const first = (n: string) => String(n ?? '').split(/\s+/)[0];
  const media = $derived.by((): { icon: string; label: string } | null => {
    const f = msg?.files?.[0] ?? msg?.file, mime = f?.mime ?? '';
    if (typeof msg?.sticker === 'string') return { icon: 'image', label: wt('ch_pv_sticker') };
    if (f?.voice) return { icon: 'mic', label: wt('ch_pv_voice') };
    if (!f) return null;
    if (/^image\//.test(mime)) return { icon: 'image', label: wt('ch_pv_photo') };
    if (/^video\//.test(mime)) return { icon: 'video', label: wt('ch_pv_video') };
    if (/^audio\//.test(mime)) return { icon: 'audio', label: wt('ch_pv_audio') };
    return { icon: 'clip', label: f.name ?? wt('ch_pv_file') };
  });
  const text = $derived(plainText(String(msg?.body ?? '')).trim());
</script>

<div class="ch-replybar">
  <span class="ch-replybar-ic"><Icon name="reply" /></span>
  <button type="button" class="ch-replybar-t" onclick={onjump}>
    <b>{wt('ch_reply_to', { n: first(msg?.author) })}</b>
    <span>{#if text}{text}{:else if media}<Icon name={media.icon} inline /> {media.label}{/if}</span>
  </button>
  <button type="button" class="ch-ib" aria-label={wt('ch_close')} onclick={onclose}><Icon name="close" /></button>
</div>
