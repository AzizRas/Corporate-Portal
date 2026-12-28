<script lang="ts">
  // Один срок сразу по нескольким заявкам: менеджер отметил карточки в чате региона.
  import { api } from '../lib/api';
  import Modal from '../components/Modal.svelte';
  import { addDays, dmy, errText, st, standing, t, toast, viewOnly, weekday } from './core.svelte';
  let { rows, onclose, done }: { rows: any[]; onclose: () => void; /** остались неотвеченными */ done: (left: number[]) => void } = $props();
  const MAX_AHEAD = 7, REASON_AFTER = 3;   // те же пределы проверяет сервер
  const today = $derived(st.cur!.today);
  let date = $state(''), note = $state(''), msg = $state(''), busy = $state(false), failed: { id: number; message: string }[] = $state([]);
  const redo = $derived(rows.filter((r) => r.broken > 0 && !standing(r)).length);
  const need = $derived(redo > 0 || (!!date && rows.some((r) => date > (standing(r) ?? addDays(today, REASON_AFTER)))));
  const left = $derived(failed.length ? rows.filter((r) => failed.some((f) => f.id === r.id)) : rows);
  const label = (n: number, d: string) => (n === 0 ? t('Сегодня', 'Bugun') : n === 1 ? t('Завтра', 'Ertaga') : weekday(d));
  async function save() {
    if (viewOnly()) return;
    busy = true; msg = '';
    try {
      const r = await api.post('/api/ariza/eta/answers', { ids: left.map((x) => x.id), date, note });
      if (r.done.length) toast(t(`Срок ${dmy(date)} дан, заявок: ${r.done.length}`, `${dmy(date)} muddati berildi, arizalar: ${r.done.length}`));
      done(r.failed.map((f: any) => f.id));
      if (r.failed.length) failed = r.failed; else onclose();
    } catch (e) { msg = errText(e); } finally { busy = false; }
  }
</script>

<Modal {onclose}>
  <div class="stack">
    <h2>{t(`Один срок, заявок: ${left.length}`, `Bitta muddat, arizalar: ${left.length}`)}</h2>
    <p class="muted small nums">{left.map((r) => r.request).join(', ')}</p>
    <div class="days" role="radiogroup" aria-label={t('Дата', 'Sana')}>{#each Array.from({ length: MAX_AHEAD + 1 }, (_, i) => addDays(today, i)) as d, i (d)}<button type="button" role="radio" aria-checked={date === d} class:on={date === d} onclick={() => { date = d; msg = ''; }}>{dmy(d).slice(0, 5)}<small>{label(i, d)}</small></button>{/each}</div>
    <input bind:value={note} maxlength="200" placeholder={need ? t('Причина (обязательно)', 'Sababi (majburiy)') : t('Комментарий, если нужен', 'Izoh, kerak bo‘lsa')} aria-label={need ? t('Причина', 'Sabab') : t('Комментарий', 'Izoh')} />
    {#if redo}<p class="muted small">{t(`По заявкам (${redo}) обещание уже нарушали, поэтому нужна причина. Она запишется ко всем отмеченным.`, `${redo} ta ariza bo‘yicha va’da buzilgan, shuning uchun sabab kerak. U belgilangan hamma arizaga yoziladi.`)}</p>{/if}
    {#if failed.length}<div class="alert" role="alert">{t('Не сохранились:', 'Saqlanmadi:')}{#each failed as f (f.id)}<br />{rows.find((r) => r.id === f.id)?.request}: {f.message}{/each}</div>{/if}
    {#if msg}<p class="alert" role="alert">{msg}</p>{/if}
    <div class="row"><button type="button" class="btn" onclick={onclose}>{failed.length ? t('Закрыть', 'Yopish') : t('Отмена', 'Bekor qilish')}</button><button type="button" class="btn grad" disabled={busy || !date || (need && !note.trim())} onclick={save}>{t('Дать срок', 'Muddat berish')}</button></div>
  </div>
</Modal>

<style>
  .nums { overflow-wrap: anywhere; }
  .days { display: grid; grid-template-columns: repeat(auto-fit, minmax(92px, 1fr)); gap: 6px; }
  .days button { min-height: 48px; padding: 4px; border: 1px solid var(--border); border-radius: 10px; background: var(--card); color: inherit; font: inherit; font-weight: 700; cursor: pointer; }
  .days small { display: block; font-weight: 500; color: var(--muted); }
  .days button.on { background: var(--accent); border-color: var(--accent); color: var(--grad-ink); } .days button.on small { color: inherit; }
</style>
