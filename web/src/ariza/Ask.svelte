<script lang="ts">
  // Запрос срока региональному менеджеру: причина обязательна, для «Другое» обязателен и комментарий.
  // repeat — запрос уже есть: клиент обратился снова, причина обновится, второй запрос не создаётся.
  import './ariza.css';
  import { api } from '../lib/api';
  import Cat from './Cat.svelte';
  import { CATS, errText, t, toast, viewOnly } from './core.svelte';
  let { id, done, repeat = false }: { id: string; done: () => void; repeat?: boolean } = $props();
  let category = $state(''), note = $state(''), msg = $state(''), busy = $state(false);
  async function send() {
    if (viewOnly()) return;
    busy = true; msg = '';
    try {
      const r = await api.post(`/api/ariza/requests/${id}/eta`, { category, note });
      if (r.again) toast(r.notified ? t('Записали, менеджеру напомнили', 'Yozib qo‘yildi, menejerga eslatildi') : t('Записали. Менеджеру недавно напоминали, он увидит это в карточке', 'Yozib qo‘yildi. Menejerga yaqinda eslatilgan, buni kartada ko‘radi'));
      category = note = ''; done();
    } catch (e) { msg = errText(e); } finally { busy = false; }
  }
</script>

<div class="stack">
  <span class="muted small">{repeat ? t('Клиент спрашивает снова? Отметьте причину', 'Mijoz yana so‘rayaptimi? Sababini belgilang') : t('Причина запроса', 'So‘rov sababi')}</span>
  <div class="row wrap" role="radiogroup" aria-label={t('Причина запроса', 'So‘rov sababi')}>{#each CATS as c (c)}<button type="button" class="chip" class:on={category === c} role="radio" aria-checked={category === c} onclick={() => (category = c)}><Cat c={c} /></button>{/each}</div>
  {#if !repeat || category}<div class="az-line az-ask"><input bind:value={note} maxlength="200" placeholder={t('Комментарий (необязательно; для «Другое» обязательно)', 'Izoh (ixtiyoriy; «Boshqa»da majburiy)')} aria-label={t('Комментарий', 'Izoh')} /><button class="btn grad" disabled={busy || !category || (category === 'other' && !note.trim())} onclick={send}>{repeat ? t('Записать обращение', 'Murojaatni yozish') : t('Запросить срок у регионального менеджера', 'Region menejerdan muddat so‘rash')}</button></div>{/if}
  {#if msg}<p class="alert" role="alert">{msg}</p>{/if}
</div>
