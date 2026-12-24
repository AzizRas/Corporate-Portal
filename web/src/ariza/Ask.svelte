<script lang="ts">
  // Запрос срока региональному менеджеру: причина обязательна, для «Другое» обязателен и комментарий.
  import { api } from '../lib/api';
  import { CATS, catName, errText, t } from './core.svelte';
  let { id, done }: { id: string; done: () => void } = $props();
  let category = $state(''), note = $state(''), msg = $state(''), busy = $state(false);
  async function send() {
    busy = true; msg = '';
    try { await api.post(`/api/ariza/requests/${id}/eta`, { category, note }); done(); } catch (e) { msg = errText(e); } finally { busy = false; }
  }
</script>

<div class="stack">
  <div class="row wrap" role="radiogroup" aria-label={t('Причина запроса', 'So‘rov sababi')}>{#each CATS as c (c)}<button type="button" class="chip" class:on={category === c} role="radio" aria-checked={category === c} onclick={() => (category = c)}>{catName(c)}</button>{/each}</div>
  <label class="f">{t('Комментарий', 'Izoh')}<input bind:value={note} maxlength="200" /></label>
  {#if msg}<p class="alert" role="alert">{msg}</p>{/if}
  <div><button class="btn grad" disabled={busy || !category || (category === 'other' && !note.trim())} onclick={send}>{t('Спросить срок', 'Muddat so‘rash')}</button></div>
</div>
