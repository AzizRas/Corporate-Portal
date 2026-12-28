<script lang="ts">
  // Запрос срока региональному менеджеру: причина обязательна, для «Другое» обязателен и комментарий.
  // repeat — запрос уже есть: клиент обратился снова, причина обновится, второй запрос не создаётся.
  // speed — срок обещан и ещё не прошёл: просим ускорить; значение — когда менеджер ответил (3 часа после ответа можно только «Срочно»).
  import './ariza.css';
  import { api } from '../lib/api';
  import Icon from '../components/Icon.svelte';
  import Cat from './Cat.svelte';
  import { CATS, errText, reminded, t, toast, viewOnly, when } from './core.svelte';
  let { id, done, repeat = false, speed = null, open = false }: { id: string; done: () => void; repeat?: boolean; speed?: string | null; /** сразу раскрыто, без кнопки */ open?: boolean } = $props();
  let category = $state(''), note = $state(''), msg = $state(''), busy = $state(false), shown = $state(false);
  const soon = $derived(!!speed && reminded(speed));
  /** Срок ещё не прошёл — такой причины нет; сразу после ответа остаётся только «Срочно». */
  const cats = $derived(!speed ? CATS : CATS.filter((c) => (soon ? c === 'urgent' : c !== 'overdue')));
  async function send() {
    if (viewOnly()) return;
    busy = true; msg = '';
    try {
      const r = await api.post(`/api/ariza/requests/${id}/eta`, { category, note });
      if (r.again) toast(r.notified ? t('Записали, менеджеру напомнили', 'Yozib qo‘yildi, menejerga eslatildi') : t('Записали. Менеджеру недавно напоминали, он увидит это в карточке', 'Yozib qo‘yildi. Menejerga yaqinda eslatilgan, buni kartada ko‘radi'));
      else if (speed) toast(t('Менеджера попросили ускорить', 'Menejerdan tezlashtirish so‘raldi'));
      category = note = ''; shown = false; done();
    } catch (e) { msg = errText(e); } finally { busy = false; }
  }
</script>

{#if speed && !shown && !open}<div><button type="button" class="btn sm" onclick={() => (shown = true)}><Icon name="rocket" inline /> {t('Попросить ускорить', 'Tezlashtirishni so‘rash')}</button></div>
{:else}<div class="stack">
  <span class="muted small">{speed ? t('Почему нужно раньше? Обещанный срок остаётся в силе, пока менеджер не ответит', 'Nega ertaroq kerak? Menejer javob berguncha va’da qilingan muddat kuchda qoladi') : repeat ? t('Клиент спрашивает снова? Отметьте причину', 'Mijoz yana so‘rayaptimi? Sababini belgilang') : t('Причина запроса', 'So‘rov sababi')}</span>
  <div class="row wrap" role="radiogroup" aria-label={t('Причина запроса', 'So‘rov sababi')}>{#each cats as c (c)}<button type="button" class="chip" class:on={category === c} role="radio" aria-checked={category === c} onclick={() => (category = c)}><Cat c={c} /></button>{/each}</div>
  {#if soon}<span class="muted small">{t(`Менеджер недавно ответил: до ${when(new Date(Date.parse(speed!) + 3 * 36e5).toISOString())} можно спросить только срочно`, `Menejer yaqinda javob bergan: ${when(new Date(Date.parse(speed!) + 3 * 36e5).toISOString())} gacha faqat «Juda zarur» bilan so‘rash mumkin`)}</span>{/if}
  {#if !(repeat || speed) || category}<div class="az-line az-ask"><input bind:value={note} maxlength="200" placeholder={t('Комментарий (необязательно; для «Другое» обязательно)', 'Izoh (ixtiyoriy; «Boshqa»da majburiy)')} aria-label={t('Комментарий', 'Izoh')} /><button class="btn grad" disabled={busy || !category || (category === 'other' && !note.trim())} onclick={send}>{speed ? t('Попросить ускорить', 'Tezlashtirishni so‘rash') : repeat ? t('Записать обращение', 'Murojaatni yozish') : t('Запросить срок у регионального менеджера', 'Region menejerdan muddat so‘rash')}</button></div>{/if}
  {#if msg}<p class="alert" role="alert">{msg}</p>{/if}
</div>{/if}
