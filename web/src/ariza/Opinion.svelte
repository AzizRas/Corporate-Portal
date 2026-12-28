<script lang="ts">
  // Мнение клиента о закрытой заявке: оператор звонит и отмечает ответ. «Недоволен» — только с причиной, она уходит менеджеру региона.
  import './ariza.css';
  import { api } from '../lib/api';
  import { errText, t, toast, viewOnly } from './core.svelte';
  let { id, done, again = false }: { id: string; done: () => void; /** мнение уже записывали */ again?: boolean } = $props();
  let happy: boolean | null = $state(null), note = $state(''), msg = $state(''), busy = $state(false);
  async function save() {
    if (viewOnly() || happy === null || busy) return;
    if (!happy && !note.trim()) { msg = t('Напишите, чем недоволен клиент', 'Mijoz nimadan norozi ekanini yozing'); return; }
    busy = true; msg = '';
    try {
      await api.post(`/api/ariza/requests/${id}/opinion`, { happy, note });
      toast(happy ? t('Мнение клиента записано', 'Mijoz fikri yozildi') : t('Записано, менеджер получит сообщение', 'Yozildi, menejerga xabar boradi'));
      happy = null; note = ''; done();
    } catch (e) { msg = errText(e); } finally { busy = false; }
  }
</script>

<form class="stack" onsubmit={(e) => { e.preventDefault(); void save(); }}>
  <span class="muted small">{again ? t('Позвонили ещё раз? Отметьте новый ответ клиента', 'Yana qo‘ng‘iroq qildingizmi? Mijozning yangi javobini belgilang') : t('Позвоните клиенту и отметьте, доволен ли он', 'Mijozga qo‘ng‘iroq qilib, rozi yoki noroziligini belgilang')}</span>
  <div class="row wrap" role="radiogroup" aria-label={t('Мнение клиента', 'Mijoz fikri')}>
    <button type="button" class="chip" class:on={happy === true} role="radio" aria-checked={happy === true} onclick={() => (happy = true)}>{t('Доволен', 'Rozi')}</button>
    <button type="button" class="chip" class:on={happy === false} role="radio" aria-checked={happy === false} onclick={() => (happy = false)}>{t('Недоволен', 'Norozi')}</button></div>
  {#if happy !== null}<div class="az-line az-ask"><input bind:value={note} maxlength="200" placeholder={happy ? t('Комментарий (необязательно)', 'Izoh (ixtiyoriy)') : t('Чем недоволен клиент', 'Mijoz nimadan norozi')} aria-label={t('Комментарий', 'Izoh')} /><button class="btn grad" disabled={busy || (!happy && !note.trim())}>{t('Сохранить', 'Saqlash')}</button></div>{/if}
  {#if msg}<p class="alert" role="alert">{msg}</p>{/if}
</form>
