<script lang="ts">
  // Заявки, по которым пришёл ответ: кто и что написал; по нажатию открывается карточка запроса.
  import { dmy, place, t } from './core.svelte';
  let { inbox, oncard }: { inbox: any[]; oncard: (r: any) => void } = $props();
  /** Последнее сказанное: комментарий, если он позже ответа. */
  const said = (r: any): [string, string] => {
    const last = r.comments.at(-1);
    return last && (!r.answeredAt || Date.parse(last.at) > Date.parse(r.answeredAt)) ? [last.author, last.text] : [r.manager || r.answeredBy || r.requestedBy, r.promisedDate ? `${t('срок', 'muddat')} ${dmy(r.promisedDate)}${r.replyNote ? ` · ${r.replyNote}` : ''}` : r.note];
  };
</script>

{#if inbox.length}<section class="card stack"><h3>{t('Вам ответили', 'Sizga javob keldi')} · {inbox.length}</h3><div class="etainbox">{#each inbox as r (r.id)}{@const [who, what] = said(r)}
    <button type="button" onclick={() => oncard(r)}><b>{t('Заявка', 'Ariza')} {r.request}</b><span><b>{who}:</b> {what}</span><small>{r.regionId ? place(r.region) : t('Без региона', 'Hududsiz')}</small></button>{/each}</div></section>{/if}
