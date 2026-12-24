<script lang="ts">
  import { api } from '../lib/api';
  import { fmtDayTime } from '../lib/format';
  import Copy from './Copy.svelte';
  import { addDays, canAsk, catName, dmy, errText, isManager, regionName, roleShort, st, t, waited } from './core.svelte';
  let { r, changed }: { r: any; changed: () => void } = $props();

  const MAX_AHEAD = 7, REASON_AFTER = 3;   // те же пределы проверяет сервер
  let date = $state(''), note = $state(''), text = $state(''), msg = $state(''), busy = $state(false);
  const today = $derived(st.cur!.today), ro = $derived(st.cur!.readOnly);
  const far = $derived(!!date && date > addDays(today, REASON_AFTER));
  const answer = $derived(isManager() && !ro && r.status === 'pending' && r.open);
  const days = $derived(r.promisedDate ? Math.round((Date.parse(r.promisedDate) - Date.parse(today)) / 864e5) : 0);
  const reminded = $derived(r.remindedAt && Date.now() - Date.parse(r.remindedAt) < 3 * 3600e3);
  async function run(f: () => Promise<unknown>) { busy = true; msg = ''; try { await f(); changed(); return true; } catch (e) { msg = errText(e); return false; } finally { busy = false; } }
  const send = async () => { if (await run(() => api.post(`/api/ariza/eta/${r.id}/comments`, { text }))) text = ''; };
</script>

<article class="card stack az-card" class:unread={r.unread}>
  <div class="row wrap">
    <Copy text={r.request} /><span class="az-pill">{r.requestStatus}</span><span class="az-pill" class:bad={r.category === 'urgent'} class:warn={r.category === 'repeat' || r.category === 'overdue'}>{catName(r.category)}</span>
    {#if r.turn === 'reply'}<span class="az-pill bad">{t('Ждут вашего ответа', 'Sizdan javob kutilyapti')}</span>{:else if r.turn === 'wait'}<span class="az-pill warn">{t('Ждём менеджера', 'Menejer javobi kutilmoqda')}</span>{/if}
    {#if r.moved}<span class="az-pill bad">{t('Срок переносили', 'Muddat surilgan')}: {r.moved}</span>{/if}
    {#if r.status === 'pending' && r.open}<span class="az-pill" class:bad={Date.now() - Date.parse(r.requestedAt) >= 864e5}>{t('ждёт', 'kutmoqda')}: {waited(r.requestedAt)}</span>{/if}
    <span class="muted small az-end">{t('открыта', 'ochiq')} {r.age} {t('дн.', 'kun')}</span>
  </div>
  <p class="muted">{[r.brand, r.product, r.model].filter(Boolean).join(' · ')} — {r.filial}, {regionName(r)}{#if r.received}{' · '}{t('принята', 'qabul qilingan')} {dmy(r.received)}{/if}</p>
  {#if r.description}<p>{r.description}</p>{/if}
  <p class="az-quote"><span class="az-sub">{r.requestedBy}{#if r.requesterRole}{' · '}{roleShort(r.requesterRole)}{/if} · {fmtDayTime(r.requestedAt)}</span>{r.note || t('Когда будет готово?', 'Qachon tayyor bo‘ladi?')}</p>
  {#if r.status === 'answered'}
    <p class="az-quote"><span class="az-sub">{r.manager} · {fmtDayTime(r.answeredAt)}</span><b>{dmy(r.promisedDate)}</b>&nbsp;
      {#if r.open}<span class="az-pill" class:bad={days < 0} class:warn={days === 0} class:good={days > 0}>{days < 0 ? `${t('прошёл, дней', 'o‘tdi, kun')}: ${-days}` : days === 0 ? t('сегодня', 'bugun') : `${t('осталось дней', 'qoldi, kun')}: ${days}`}</span>{/if}{#if r.replyNote}<br />{r.replyNote}{/if}</p>
  {/if}
  {#each r.comments as c (c.at + c.author)}<p class="az-quote" class:new={c.new}><span class="az-sub">{c.author}{#if c.role}{' · '}{roleShort(c.role)}{/if} · {fmtDayTime(c.at)}</span>{c.text}</p>{/each}

  {#if answer}
    <div class="stack">
      <div class="row wrap"><b>{t('Когда закроете?', 'Qachon yopasiz?')}</b>
        {#each [[0, t('Сегодня', 'Bugun')], [1, t('Завтра', 'Ertaga')], [2, t('2 дня', '2 kun')], [3, t('3 дня', '3 kun')]] as [n, label] (n)}<button type="button" class="chip" class:on={date === addDays(today, Number(n))} onclick={() => (date = addDays(today, Number(n)))}>{label}</button>{/each}
        <input class="w-220" type="date" min={today} max={addDays(today, MAX_AHEAD)} bind:value={date} aria-label={t('Другая дата', 'Boshqa sana')} /></div>
      <div class="az-line"><input bind:value={note} maxlength="200" placeholder={far ? t('Почему дольше трёх дней (обязательно)', 'Nega 3 kundan uzoq (majburiy)') : t('Комментарий', 'Izoh')} aria-label={t('Комментарий к сроку', 'Muddatga izoh')} />
        <button class="btn grad" disabled={busy || !date || (far && !note.trim())} onclick={() => run(() => api.put(`/api/ariza/eta/${r.id}`, { date, note }))}>{t('Ответить', 'Javob berish')}</button></div>
    </div>
  {/if}
  {#if r.canComment && !ro}<div class="az-line"><input bind:value={text} maxlength="200" placeholder={t('Написать комментарий', 'Izoh yozing')} aria-label={t('Комментарий', 'Izoh')} onkeydown={(e) => e.key === 'Enter' && text.trim() && !busy && send()} /><button class="btn" disabled={busy || !text.trim()} onclick={send}>{t('Отправить', 'Yuborish')}</button></div>{/if}
  {#if msg}<p class="alert" role="alert">{msg}</p>{/if}
  {#if !ro}<div class="row wrap">
    {#if r.turn === 'reply' && r.status === 'answered'}<button class="btn sm" disabled={busy} onclick={() => run(() => api.post(`/api/ariza/eta/${r.id}/no-reply`))}>{t('Ответ не нужен', 'Javob shart emas')}</button>{/if}
    {#if r.unread}<button class="btn sm" disabled={busy} onclick={() => run(() => api.post(`/api/ariza/eta/${r.id}/seen`))}>{t('Прочитано', 'O‘qildi')}</button>{/if}
    {#if canAsk() && r.status === 'pending' && r.open}<button class="btn sm" disabled={busy || reminded} onclick={() => run(() => api.post(`/api/ariza/eta/${r.id}/remind`))}>{reminded ? `${t('Напомнили', 'Eslatildi')}: ${waited(r.remindedAt)} ${t('назад', 'oldin')}` : t('Напомнить менеджеру', 'Menejerga eslatish')}</button>{/if}
  </div>{/if}
</article>
