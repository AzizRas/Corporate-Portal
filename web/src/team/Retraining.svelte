<script lang="ts">
  // Повторное обучение на странице сотрудника («Моя команда → человек»): направить (руководитель или наставник),
  // ход обучения (день N из M, уроки), вернуть на линию раньше срока, продлить, «без результата»; история.
  import { api, ApiError } from '../lib/api';
  import { app } from '../lib/state.svelte';
  import { fmtDate } from '../lib/format';
  import { confirmBox, promptBox } from '../lib/dialog.svelte';
  import Modal from '../components/Modal.svelte';

  let { id, onchange }: { id: number; onchange?: () => void } = $props();
  const uz = $derived(app.lang === 'uz');
  const t = (ru: string, u: string) => (uz ? u : ru);
  const REASON: Record<string, [string, string]> = {
    script: ['Нарушение скрипта', 'Skript buzilishi'], product: ['Знание продукта', 'Mahsulotni bilish'], complaint: ['Жалоба клиента', 'Mijoz shikoyati'],
    quality: ['Низкая оценка качества', 'Sifat bahosi past'], test: ['Не сдан тест', 'Test topshirilmagan'], other: ['Другое', 'Boshqa'],
  };
  const reasonL = (k: string) => REASON[k]?.[uz ? 1 : 0] ?? k;

  let d: any = $state(null), msg = $state(''), busy = $state(false);
  let form: any = $state(null), cat: any = $state(null);
  const load = () => api.get(`/api/retraining/user/${id}`).then((r) => (d = r)).catch(() => (d = null));
  $effect(() => { id; load(); });

  async function openForm() {
    msg = '';
    cat ??= await api.get('/api/retraining/catalog');
    form = { reason: 'script', note: '', days: cat.default_days, lessons: [] as number[], course: cat.courses[0]?.id ?? null };
  }
  const course = $derived(cat?.courses.find((c: any) => c.id === form?.course));
  const toggle = (lid: number) => (form.lessons = form.lessons.includes(lid) ? form.lessons.filter((x: number) => x !== lid) : [...form.lessons, lid]);
  const errText = (e: unknown) => e instanceof ApiError ? ({ already: t('Уже на повторном обучении', 'Allaqachon qayta o‘qishda'), not_staff: t('Только для сотрудников в штате', 'Faqat shtatdagi xodimlar uchun'), invalid_lessons: t('Выберите уроки', 'Darslarni tanlang'), invalid_days: t('Срок — от 1 до 30 рабочих дней', 'Muddat — 1 dan 30 ish kunigacha'), note_required: t('Укажите причину', 'Sababini yozing'), forbidden: t('Нет прав', 'Huquq yo‘q') } as any)[e.code] ?? e.code : t('Ошибка', 'Xatolik');

  async function run(fn: () => Promise<unknown>) {
    busy = true; msg = '';
    try { await fn(); await load(); onchange?.(); } catch (e) { msg = errText(e); } finally { busy = false; }
  }
  const start = () => run(async () => { await api.post('/api/retraining', { user_id: id, reason: form.reason, note: form.note, days: Number(form.days), lessons: form.lessons }); form = null; });
  async function back() { if (await confirmBox(t('Вернуть на линию? Сотрудник снова в штате.', 'Liniyaga qaytarilsinmi? Xodim yana shtatda bo‘ladi.'))) run(() => api.post(`/api/retraining/${d.active.id}/return`, {})); }
  async function extend() {
    const n = await promptBox(t('На сколько рабочих дней продлить?', 'Necha ish kuniga uzaytirilsin?'), { value: '2' });
    if (n) run(() => api.post(`/api/retraining/${d.active.id}/extend`, { days: Number(n) }));
  }
  async function close() {
    const note = await promptBox(t('Без результата: что дальше? (обязательно)', 'Natija yo‘q: keyin nima? (majburiy)'));
    if (note?.trim()) run(() => api.post(`/api/retraining/${d.active.id}/close`, { note }));
  }
</script>

{#if d && (d.active || d.history.length || d.can_start)}
  <section class="card stack rt">
    <div class="rt-head"><h3 class="card-title">{t('Повторное обучение', 'Qayta o‘qish')}</h3>
      {#if d.can_start && !d.active}<button class="btn sm" onclick={openForm}>{t('Направить на повторное обучение', 'Qayta o‘qishga yuborish')}</button>{/if}</div>
    {#if d.active}
      {@const a = d.active}
      <p><span class="chip warn">{t('на повторном обучении', 'qayta o‘qishda')} · {t('день', 'kun')} {a.day}/{a.days}</span>
        {#if a.overdue}<span class="chip bad">{t('срок истёк', 'muddat o‘tdi')}</span>{:else if a.ready}<span class="chip ok">{t('уроки пройдены', 'darslar tugadi')}</span>{/if}</p>
      <p class="small">{reasonL(a.reason)}{#if a.note}&nbsp;— {a.note}{/if}<br /><span class="muted xs">{t('направил', 'yubordi')} {a.by_name ?? '—'} · {fmtDate(a.starts_on)}&nbsp;→ {fmtDate(a.due_on)}</span></p>
      <div class="rt-bar"><i style:width={`${a.lessons.length ? (a.done / a.lessons.length) * 100 : 0}%`}></i></div>
      {#each a.lessons as l}<div class="tm-row"><span class:muted={l.done}>{l.done ? '✓ ' : ''}{uz ? l.title_uz || l.title_ru : l.title_ru}</span><span class="xs muted">{uz ? l.course_uz || l.course_ru : l.course_ru}</span></div>{/each}
      {#if d.can}<div class="row wrap"><button class="btn sm grad" disabled={busy} onclick={back}>{t('Вернуть на линию', 'Liniyaga qaytarish')}</button>
        <button class="btn sm" disabled={busy} onclick={extend}>{t('Продлить', 'Uzaytirish')}</button><button class="btn sm" disabled={busy} onclick={close}>{t('Без результата', 'Natija yo‘q')}</button></div>
        <p class="muted xs">{t('Вернуть можно раньше срока — как только сотрудник готов.', 'Xodim tayyor bo‘lishi bilan muddatdan oldin qaytarish mumkin.')}</p>{/if}
    {/if}
    {#if msg && !form}<div class="alert">{msg}</div>{/if}
    {#if d.history.length}
      <h4 class="tm-sub">{t('История', 'Tarix')}</h4>
      {#each d.history as h}<div class="tm-row"><span>{reasonL(h.reason)} · {h.status === 'returned' ? t('вернулся на линию', 'liniyaga qaytdi') : t('без результата', 'natija yo‘q')}{#if h.result_note}&nbsp;— {h.result_note}{/if}</span>
        <span class="xs muted">{fmtDate(h.starts_on)}{#if h.closed_on}&nbsp;→ {fmtDate(h.closed_on)}{/if}{#if h.closed_by_name}&nbsp;· {h.closed_by_name}{/if}</span></div>{/each}
    {/if}
  </section>
{/if}

{#if form && cat}
  <Modal onclose={() => (form = null)} wide>
    <h2>{t('Направить на повторное обучение', 'Qayta o‘qishga yuborish')}</h2>
    <p class="muted small">{t('На время обучения сотрудник выходит из штата (раздел «ЗП и KPI» остаётся открытым). Вернуть на линию можно раньше срока.',
      'O‘qish davrida xodim shtatdan chiqadi («ZP va KPI» bo‘limi ochiq qoladi). Muddatdan oldin liniyaga qaytarish mumkin.')}</p>
    <div class="grid rt-grid">
      <label class="f">{t('Причина', 'Sabab')}<select bind:value={form.reason}>{#each cat.reasons as r}<option value={r}>{reasonL(r)}</option>{/each}</select></label>
      <label class="f">{t('Срок, рабочих дней', 'Muddat, ish kuni')}<input type="number" min="1" max="30" bind:value={form.days} /></label>
    </div>
    <label class="f">{t('Комментарий', 'Izoh')}<textarea rows="2" maxlength="500" bind:value={form.note}></textarea></label>
    <label class="f">{t('Курс', 'Kurs')}<select bind:value={form.course}>{#each cat.courses as c}<option value={c.id}>{uz ? c.title_uz || c.title_ru : c.title_ru}</option>{/each}</select></label>
    <div class="rt-lessons">
      {#each course?.lessons ?? [] as l}<label class="chk"><input type="checkbox" checked={form.lessons.includes(l.id)} onchange={() => toggle(l.id)} /> <span>{t('День', 'Kun')} {l.day} · {uz ? l.title_uz || l.title_ru : l.title_ru}</span></label>{/each}
    </div>
    <p class="muted xs">{t('Выбрано уроков', 'Tanlangan darslar')}: {form.lessons.length}</p>
    {#if msg}<div class="alert">{msg}</div>{/if}
    <div class="row"><span class="sp"></span><button class="btn" onclick={() => (form = null)}>{t('Отмена', 'Bekor qilish')}</button>
      <button class="btn grad" disabled={busy || !form.lessons.length} onclick={start}>{t('Направить', 'Yuborish')}</button></div>
  </Modal>
{/if}

<style>
  .rt-head { display: flex; justify-content: space-between; align-items: center; gap: 10px; flex-wrap: wrap; }
  .rt-bar { height: 6px; border-radius: 99px; background: var(--chip); overflow: hidden; }
  .rt-bar i { display: block; height: 100%; background: var(--grad); }
  .rt-grid { grid-template-columns: repeat(auto-fit, minmax(200px, 1fr)); }
  .rt-lessons { display: grid; gap: 6px; max-height: 320px; overflow: auto; padding: 4px 0; margin-bottom: 6px; }
  .rt-lessons :global(label.chk) { display: flex; gap: 8px; align-items: center; }
  .chip.warn { color: var(--warn, #d9a400); } .chip.bad { color: var(--bad); } .chip.ok { color: var(--ok, #3cb371); }
</style>
