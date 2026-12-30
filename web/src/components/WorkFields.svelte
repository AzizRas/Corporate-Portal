<script lang="ts">
  // Рабочие данные сотрудника: дата выхода, график «с какой даты» и договор. Общие для «Учёта сотрудников» и карточки руководителя.
  // Что можно менять, решает сервер (can); сохраняется только изменённое — вызовом save() снаружи.
  import { api, ApiError } from '../lib/api';
  import { app } from '../lib/state.svelte';
  import { confirmBox } from '../lib/dialog.svelte';
  import { fmtDate } from '../lib/format';

  let { id }: { id: number } = $props();
  const uz = $derived(app.lang === 'uz');
  const t = (ru: string, uzs: string) => (uz ? uzs : ru);
  const DAYS: [string, string][] = [['Пн', 'Du'], ['Вт', 'Se'], ['Ср', 'Ch'], ['Чт', 'Pa'], ['Пт', 'Ju'], ['Сб', 'Sh'], ['Вс', 'Ya']];
  const dayNames = (off: number[]) => (off.length ? off.map((d) => t(...DAYS[d - 1])).join(', ') : t('плавающий', 'suzuvchi'));

  let d: any = $state(null), failed = $state(false);
  let hired = $state(''), off: number[] = $state([]), start = $state(''), end = $state(''), from = $state('');
  let kind = $state(''), number = $state(''), fixed = $state(false), endsOn = $state('');

  async function load() {
    const want = id;
    d = null; failed = false;
    try {
      const r = await api.get(`/api/employees/${want}/work`);
      if (want !== id) return;
      hired = r.hired_at ?? ''; off = [...r.pattern.days_off]; start = r.pattern.shift_start; end = r.pattern.shift_end; from = r.today;
      kind = r.contract?.kind ?? ''; number = r.contract?.number ?? ''; endsOn = r.contract?.ends_on ?? ''; fixed = !!endsOn;
      d = r;
    } catch { if (want === id) failed = true; }
  }
  $effect(() => { id; load(); });

  const toggle = (n: number) => (off = off.includes(n) ? off.filter((x) => x !== n) : [...off, n].sort());
  const patChanged = $derived(!!d && (off.join() !== d.pattern.days_off.join() || start !== d.pattern.shift_start || end !== d.pattern.shift_end));
  const contractNow = $derived(kind ? { kind, number: number.trim(), ends_on: fixed ? endsOn || null : null } : null);
  const contractWas = $derived(d?.contract ? { kind: d.contract.kind, number: d.contract.number, ends_on: d.contract.ends_on } : null);

  const mins = (s: string) => Number(s.slice(0, 2)) * 60 + Number(s.slice(3, 5));
  const summary = $derived.by(() => {
    if (!start || !end) return '';
    const h = ((mins(end) - mins(start) + 1440) % 1440) / 60, n = off.length ? 7 - off.length : 6;
    const f = (x: number) => String(Math.round(x * 10) / 10);
    return t(`${n} дн. × ${f(h)} ч = ${f(n * h)} ч в неделю, вместе с перерывами`, `${n} kun × ${f(h)} soat = haftasiga ${f(n * h)} soat, tanaffuslar bilan`);
  });
  // выходной, в который отдыхает больше половины подразделения вместе с этим человеком
  const crowded = $derived(d && d.mates.total >= 2 ? off.filter((n) => (d.mates.off[n - 1] + 1) * 2 > d.mates.total + 1) : []);
  const tenure = $derived.by(() => {
    if (!d || !hired || hired > d.today) return '';
    const [y, m, day] = hired.split('-').map(Number), [Y, M, D] = d.today.split('-').map(Number);
    const total = (Y - y) * 12 + M - m - (D < day ? 1 : 0), yy = Math.floor(total / 12), mm = total % 12;
    if (total < 1) return t('меньше месяца', 'bir oydan kam');
    return [yy ? t(`${yy} г.`, `${yy} yil`) : '', mm ? t(`${mm} мес.`, `${mm} oy`) : ''].filter(Boolean).join(' ');
  });

  const ERR: Record<string, [string, string]> = {
    invalid_hired: ['Проверьте дату выхода на работу: она должна быть позже даты рождения и не дальше года вперёд', 'Ishga kelgan sanani tekshiring: tug‘ilgan sanadan keyin va bir yildan uzoq bo‘lmasligi kerak'],
    invalid_days_off: ['Должен остаться хотя бы один рабочий день', 'Kamida bitta ish kuni qolishi kerak'],
    invalid_shift: ['Укажите время начала и окончания смены', 'Smena boshlanishi va tugash vaqtini kiriting'],
    invalid_from: ['График можно поставить не раньше года назад и не дальше года вперёд', 'Grafik sanasi bir yil oldin va bir yil keyin oralig‘ida bo‘lishi kerak'],
    invalid_contract: ['Выберите вид договора', 'Shartnoma turini tanlang'],
    invalid_contract_end: ['Укажите дату окончания договора', 'Shartnoma tugash sanasini kiriting'],
    forbidden: ['Эти данные вам менять нельзя', 'Bu ma’lumotlarni o‘zgartira olmaysiz'],
  };
  const fail = (code: string): string => t(...(ERR[code] ?? ['Не удалось сохранить рабочие данные', 'Ish ma’lumotlarini saqlab bo‘lmadi']));

  /** Сохранить изменённое. Возвращает текст ошибки, '' — сохранено, null — человек передумал. */
  export async function save(): Promise<string | null> {
    if (!d) return '';
    const body: any = {};
    if (hired !== (d.hired_at ?? '')) body.hired_at = hired;
    if (d.can.schedule && patChanged) body.schedule = { days_off: off, shift_start: start, shift_end: end, from };
    if (d.can.contract && JSON.stringify(contractNow) !== JSON.stringify(contractWas)) {
      if (kind && fixed && !endsOn) return fail('invalid_contract_end');
      body.contract = contractNow;
    }
    if (!Object.keys(body).length) return '';
    if (body.hired_at > d.today && !(await confirmBox(t(`Дата выхода на работу ещё не наступила: ${fmtDate(hired)}. Сохранить?`, `Ishga kelgan sana hali kelmagan: ${fmtDate(hired)}. Saqlansinmi?`)))) return null;
    try { await api.put(`/api/employees/${id}/work`, body); await load(); return ''; }
    catch (e) { return fail(e instanceof ApiError ? e.code : ''); }
  }
  let nextErr = $state('');
  async function cancelNext() {
    nextErr = '';
    try { await api.put(`/api/employees/${id}/work`, { schedule: { ...d.pattern, from: d.next.from } }); await load(); }
    catch (e) { nextErr = fail(e instanceof ApiError ? e.code : ''); }
  }
</script>

{#if failed}
  <p class="muted small">{t('Не удалось загрузить график и дату выхода', 'Grafik va ishga kelgan sanani yuklab bo‘lmadi')} <button type="button" class="btn xs" onclick={load}>{t('Повторить', 'Qayta urinish')}</button></p>
{:else if d}
  <h3 class="wf-h">{t('График работы', 'Ish grafigi')}</h3>
  <div class="wf-days" role="group" aria-label={t('Постоянные выходные', 'Doimiy dam olish kunlari')}>
    <span class="muted small">{t('Выходные', 'Dam olish kunlari')}</span>
    {#each DAYS as n, i}<button type="button" class="chip" class:on={off.includes(i + 1)} aria-pressed={off.includes(i + 1)} disabled={!d.can.schedule} onclick={() => toggle(i + 1)}>{t(...n)}</button>{/each}
  </div>
  <div class="wf-grid">
    <label class="f">{t('Смена с', 'Smena boshi')}<input type="time" bind:value={start} disabled={!d.can.schedule} /></label>
    <label class="f">{t('Смена до', 'Smena oxiri')}<input type="time" bind:value={end} disabled={!d.can.schedule} /></label>
    {#if patChanged}<label class="f">{t('Действует с', 'Qaysi sanadan')}<input type="date" bind:value={from} /></label>{/if}
  </div>
  <p class="muted xs wf-note">{summary}{#if patChanged && from}. {t(`Дни до ${fmtDate(from)} останутся по прежнему графику.`, `${fmtDate(from)} gacha bo‘lgan kunlar avvalgi grafikda qoladi.`)}{/if}</p>
  {#if !off.length}<p class="wf-warn small">{t('Закреплённого выходного нет: он плавающий, его ставят на каждую неделю в разделе «График».', 'Doimiy dam olish kuni yo‘q: u suzuvchi, har hafta «Grafik» bo‘limida qo‘yiladi.')}</p>{/if}
  {#each crowded as n}<p class="wf-warn small">{t(DAYS[n - 1][0], DAYS[n - 1][1])}: {t(`в этот день отдыхает больше половины подразделения (${d.mates.off[n - 1] + 1} из ${d.mates.total + 1})`, `shu kuni bo‘linmaning yarmidan ko‘pi dam oladi (${d.mates.total + 1} kishidan ${d.mates.off[n - 1] + 1} nafari)`)}</p>{/each}
  {#if d.next}
    <p class="small wf-next">{t('Назначено', 'Belgilangan')}: {fmtDate(d.next.from)} — {t('выходные', 'dam olish')}: {dayNames(d.next.days_off)}, {d.next.shift_start}–{d.next.shift_end}
      {#if d.can.schedule}<button type="button" class="btn xs" onclick={cancelNext}>{t('Отменить', 'Bekor qilish')}</button>{/if}</p>
    {#if nextErr}<p class="wf-warn small">{nextErr}</p>{/if}
  {/if}

  <h3 class="wf-h">{t('Выход на работу', 'Ishga kelishi')}</h3>
  <div class="wf-grid">
    <label class="f">{t('Работает с', 'Ishga kelgan sana')}<input type="date" min="1970-01-01" bind:value={hired} /></label>
    {#if tenure}<div class="wf-tenure"><span class="muted small">{t('Стаж', 'Ish staji')}</span><b class="wf-val">{tenure}</b></div>{/if}
  </div>
  {#if hired !== (d.hired_at ?? '')}<p class="muted xs wf-note">{t('От этой даты считаются посещаемость и справка с места работы.', 'Davomat va ish joyidan ma’lumotnoma shu sanadan hisoblanadi.')}</p>{/if}

  {#if d.can.contract}
    <h3 class="wf-h">{t('Договор', 'Shartnoma')}</h3>
    <div class="wf-grid">
      <label class="f">{t('Вид', 'Turi')}<select bind:value={kind}><option value="">{t('Не указан', 'Ko‘rsatilmagan')}</option><option value="gpx">{t('ГПХ', 'GPX')}</option><option value="official">{t('Официальный (трудовой)', 'Rasmiy (mehnat shartnomasi)')}</option></select></label>
      {#if kind}
        <label class="f">{t('Номер', 'Raqami')}<input bind:value={number} maxlength="60" autocomplete="off" /></label>
        <label class="f">{t('Срок', 'Muddati')}<select bind:value={fixed}><option value={false}>{t('Бессрочный', 'Muddatsiz')}</option><option value={true}>{t('До даты', 'Muddatli')}</option></select></label>
        {#if fixed}<label class="f">{t('Действует до', 'Tugash sanasi')}<input type="date" bind:value={endsOn} /></label>{/if}
      {/if}
    </div>
    {#if kind && fixed}<p class="muted xs wf-note">{t('За 30 дней до окончания придёт напоминание руководителю, администраторам и HR.', 'Tugashiga 30 kun qolganda rahbar, administrator va HRga eslatma boradi.')}</p>{/if}
  {/if}
{/if}

<style>
  .wf-h { margin: 14px 0 6px; font-size: 15px; }
  .wf-days { display: flex; flex-wrap: wrap; gap: 6px; align-items: center; margin-bottom: 8px; }
  .wf-days > span { margin-right: 6px; }
  .wf-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(min(200px, 100%), 1fr)); gap: 10px; }
  .wf-tenure { display: flex; flex-direction: column; } .wf-val { padding: 12px 0; font-weight: 600; }
  .wf-note { margin: 6px 0 0; }
  .wf-warn { margin: 6px 0 0; color: var(--warn, #d97706); }
  .wf-next { margin: 8px 0 0; }
</style>
