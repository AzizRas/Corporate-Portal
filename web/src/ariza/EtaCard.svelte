<script lang="ts">
  import { onMount } from 'svelte';
  import { api } from '../lib/api';
  import Icon from '../components/Icon.svelte';
  import Ask from './Ask.svelte';
  import Brand from './Brand.svelte';
  import Cat from './Cat.svelte';
  import Copy from './Copy.svelte';
  import Who from './Who.svelte';
  import { addDays, asksText, brokenText, canAsk, dmy, errText, isBroken, isManager, isPromised, longWait, regionName, reminded, roleShort, st, standing, t, toast, viewOnly, waited, weekday, when } from './core.svelte';
  /** onread — карточка в общем списке: новый ответ читают по кнопке. Без него карточка уже открыта, и ответ прочитан.
   * bare — внутри результата поиска: заявка уже описана рядом, шапка не нужна. */
  let { r, changed, onread, bare = false, onuser, known }: { /** профиль по нажатию на имя */ onuser?: (id: number) => void; known?: (id: number) => boolean; r: any; changed: () => void; onread?: () => void; bare?: boolean } = $props();

  const MAX_AHEAD = 7, REASON_AFTER = 3;   // те же пределы проверяет сервер
  let date = $state(''), note = $state(''), text = $state(''), msg = $state(''), busy = $state(false), asking = $state(false);
  const today = $derived(st.cur!.today);
  const late = $derived(isBroken(r));
  const answer = $derived(isManager() && r.canComment && r.open && (r.status === 'pending' || late));
  /** Обещание уже нарушали: новая дата — только с причиной. */
  const prior = $derived(standing(r));
  const redo = $derived(!prior && r.broken > 0);
  const days = $derived(r.promisedDate ? Math.round((Date.parse(r.promisedDate) - Date.parse(today)) / 864e5) : 0);
  /** За сколько ответили. */
  const took = (from: string, to: string) => { const m = Math.max(0, Math.round((Date.parse(to) - Date.parse(from)) / 6e4)); return m < 1 ? t('меньше минуты', '1 daqiqadan kam') : m < 60 ? t(`за ${m} мин`, `${m} daqiqada`) : m < 1440 ? t(`за ${Math.floor(m / 60)} ч`, `${Math.floor(m / 60)} soatda`) : t(`за ${Math.floor(m / 1440)} дн.`, `${Math.floor(m / 1440)} kunda`); };
  async function run(f: () => Promise<unknown>) { if (viewOnly()) return false; busy = true; msg = ''; try { await f(); changed(); return true; } catch (e) { msg = errText(e); return false; } finally { busy = false; } }
  const send = async () => { if (await run(() => api.post(`/api/ariza/eta/${r.id}/comments`, { text }))) text = ''; };
  const last = $derived(r.comments[r.comments.length - 1]);
  /** «Ждут вас»: последнее сообщение стоит прямо над полем ответа. */
  const turn = $derived(r.turn === 'reply' && r.canComment && !answer && !!last);
  async function save(d: string) {
    if (!d) { msg = t('Выберите дату', 'Sanani tanlang'); return; }
    if (redo && !note.trim()) { date = d; msg = t('Обещание нарушено: укажите причину новой даты', 'Va’da buzilgan: yangi sananing sababini yozing'); return; }
    if (d > (prior ?? addDays(today, REASON_AFTER)) && !note.trim()) { date = d; msg = prior ? t('Позже обещанного: укажите причину', 'Va’dadan kechroq: sababini yozing') : t('Дольше 3 дней: укажите причину', '3 kundan uzoq: sababini yozing'); return; }
    if (await run(() => api.put(`/api/ariza/eta/${r.id}`, { date: d, note }))) toast(t('Ответ отправлен', 'Javob yuborildi'));
  }
  onMount(() => { if (r.unread && !onread && !st.cur!.readOnly) api.post(`/api/ariza/eta/${r.id}/seen`).then(changed).catch(() => {}); });
</script>

<article class="stack az-card" class:card={!bare} class:unread={r.unread && !bare}>
  {#if !bare}<div class="row wrap">
    {#if r.turn === 'reply'}<span class="az-pill turn bad"><i class="az-dot c-urgent"></i>{t('Ждут вашего ответа', 'Sizdan javob kutilyapti')}</span>{:else if r.turn === 'wait'}<span class="az-pill turn warn"><i class="az-dot c-overdue"></i>{t('Должен ответить менеджер', 'Menejer javob berishi kerak')}</span>{/if}
    {#if r.unread}<span class="az-pill new">{t('Новый ответ', 'Yangi javob')}</span>{/if}
    <span class="az-no">{t('Заявка', 'Ariza')} <Copy text={r.request} /></span><span class="az-pill">{r.requestStatus}</span><span class="az-pill" class:bad={r.category === 'urgent'} class:warn={r.category === 'repeat' || r.category === 'overdue'}><Cat c={r.category} /></span>
    {#if r.moved}<span class="az-pill bad">{t(`Срок переносили: ${r.moved}`, `Muddat ${r.moved} marta surildi`)}</span>{/if}
    {#if r.open && r.asks > 1}<span class="az-pill warn">{asksText(r.asks)}</span>{/if}
    <span class="muted small">{t(`открыта ${r.age} дн.`, `${r.age} kun ochiq`)}</span>
    {#if r.status === 'pending'}<b class="small" class:az-late={longWait(r.requestedAt)} class:muted={!longWait(r.requestedAt)}><Icon name="hourglass" inline /> {t(`ждёт ${waited(r.requestedAt)}`, `${waited(r.requestedAt)} kutmoqda`)}</b>{/if}
  </div>
  <p class="row wrap">{#if r.brand}<Brand name={r.brand} />{/if}{#if r.product}<span class="muted" aria-hidden="true">|</span>{r.product}{/if}</p>
  <p class="muted">{regionName(r)}, {r.filial}{#if r.received}{' · '}{t(`принята ${dmy(r.received)}`, `qabul qilingan ${dmy(r.received)}`)}{/if}</p>{/if}
  <ol class="az-steps">
    <li><i>1</i><span><b>{t('Запросил', 'So‘radi')}</b> <Who id={r.requesterId} name={r.requestedBy} {onuser} {known} /> <em>({roleShort(r.requesterRole ?? 'operator')})</em></span><time>{when(r.requestedAt)}</time></li>
    {#if r.status === 'answered'}<li><i>2</i><span><b>{t('Ответил', 'Javob berdi')}</b> <Who id={r.managerId} name={r.manager} {onuser} {known} /> <em>({roleShort('manager')})</em></span><time>{when(r.answeredAt)}{#if !r.broken} <small>{took(r.requestedAt, r.answeredAt)}</small>{/if}</time></li>
    {:else}<li class="wait"><i>2</i><span>{t('Ответ регионального менеджера', 'Region menejer javobi')} <b>{t('ожидается', 'kutilmoqda')}</b></span></li>{/if}
  </ol>
  {#if r.note && (!bare || r.status === 'pending')}<p class="az-quote"><span class="az-sub">{t('Комментарий оператора', 'Operator izohi')}</span>{r.note}</p>{/if}
  {#if !bare && canAsk() && r.open && (r.status === 'pending' || late)}<div class="row wrap"><button class="btn sm" aria-expanded={asking} onclick={() => (asking = !asking)}><Icon name="users" inline /> {t('Клиент спросил снова', 'Mijoz yana so‘radi')}</button>{#if r.status === 'pending'}<button class="btn sm" disabled={busy || reminded(r.remindedAt)} onclick={() => run(() => api.post(`/api/ariza/eta/${r.id}/remind`))}><Icon name="bell" inline /> {reminded(r.remindedAt) ? t(`Напомнили · ${waited(r.remindedAt)} назад`, `Eslatildi · ${waited(r.remindedAt)} oldin`) : t('Напомнить менеджеру', 'Menejerga eslatish')}</button>{/if}</div>
    {#if asking}<Ask id={r.request} repeat done={() => { asking = false; changed(); }} />{/if}{/if}
  {#if !bare && canAsk() && isPromised(r)}<Ask id={r.request} speed={r.answeredAt} done={changed} />{/if}
  {#if prior}<p class="az-quote"><span class="az-sub">{t('Просят ускорить', 'Tezlashtirish so‘raldi')}</span>{t(`Обещано ${dmy(prior)}, ${weekday(prior)}. Срок в силе, пока менеджер не назовёт другой`, `Va’da: ${dmy(prior)}, ${weekday(prior)}. Menejer boshqa sana aytguncha muddat kuchda`)}</p>{/if}
  {#if r.status === 'answered'}
    {#if bare && r.moved}<div><span class="az-pill bad">{t(`Срок переносили: ${r.moved}`, `Muddat ${r.moved} marta surildi`)}</span></div>{/if}
    <div class="az-due" class:late={r.open && days < 0} class:today={r.open && days === 0} class:done={!r.open}><span>{t('Срок', 'Muddat')}</span><b>{days === 0 ? t('Сегодня', 'Bugun') : days === 1 ? t('Завтра', 'Ertaga') : days > 1 ? t(`Через ${days} дн.`, `${days} kundan keyin`) : t(`Прошло ${-days} дн.`, `${-days} kun o‘tdi`)}</b><small>{dmy(r.promisedDate)}, {weekday(r.promisedDate)}</small></div>
    {#if late}<p class="az-late"><b>{brokenText(r)}</b></p>{/if}
    {#if r.replyNote}<p class="az-quote"><span class="az-sub">{t('Комментарий менеджера', 'Menejer izohi')}</span>{r.replyNote}</p>{/if}
  {/if}

  {#if answer}
    <div class="stack az-answer">
      <p><b>{t('Выберите срок:', 'Muddatni tanlang:')}</b> {t(`как можно короче (не более ${MAX_AHEAD} дней)`, `imkon qadar qisqa (ko‘pi bilan ${MAX_AHEAD} kun)`)}</p>
      {#if prior}<div><button type="button" class="btn grad" disabled={busy} onclick={() => save(prior)}>{t(`Срок в силе: ${dmy(prior)}`, `Muddat kuchda: ${dmy(prior)}`)}</button></div>{/if}
      <div class="row wrap">{#each [[0, t('Сегодня', 'Bugun')], [1, t('Завтра', 'Ertaga')], [2, t('2 дня', '2 kun')], [3, t('3 дня', '3 kun')]].filter(([n]) => !prior || addDays(today, Number(n)) < prior) as [n, label] (n)}<button type="button" class="btn" disabled={busy} onclick={() => save(addDays(today, Number(n)))}>{label}</button>{/each}</div>
      <div class="az-line"><label class="row az-nowrap">{t('Другая дата', 'Boshqa sana')}&nbsp;<input class="az-date" type="date" min={today} max={addDays(today, MAX_AHEAD)} bind:value={date} /></label><input bind:value={note} maxlength="200" placeholder={redo ? t('Причина новой даты (обязательно)', 'Yangi sananing sababi (majburiy)') : prior ? t('Комментарий (если позже обещанного, причина обязательна)', 'Izoh (va’dadan kechroq bo‘lsa sababi majburiy)') : t('Комментарий (если дольше 3 дней, причина обязательна)', 'Izoh (3 kundan uzoq bo‘lsa sababi majburiy)')} aria-label={t('Комментарий менеджера', 'Menejer izohi')} /><button class="btn grad" disabled={busy} onclick={() => save(date)}>{t('Сохранить', 'Saqlash')}</button></div>
    </div>
  {/if}
  {#each r.comments as c (c.at + c.author)}<p class="az-quote" class:new={c.new}><span class="az-sub"><b><Who id={c.userId} name={c.author} {onuser} {known} /></b>{#if c.role}{' · '}{roleShort(c.role)}{/if} · {when(c.at)}{#if c.new}&nbsp;<span class="az-pill new">{t('Новое', 'Yangi')}</span>{/if}</span>{c.text}</p>{/each}
  {#if turn}<div class="az-turn"><span><b>{last.author} {t('пишет:', 'yozdi:')}</b> {last.text}</span><button class="btn sm" disabled={busy} onclick={() => run(() => api.post(`/api/ariza/eta/${r.id}/no-reply`))}>{t('Ответ не нужен', 'Javob shart emas')}</button></div>{/if}
  {#if r.canComment && !answer}<div class="az-line"><input bind:value={text} maxlength="200" placeholder={t('Напишите комментарий', 'Izoh yozing')} aria-label={t('Новый комментарий', 'Yangi izoh')} onkeydown={(e) => e.key === 'Enter' && text.trim() && !busy && send()} /><button class="btn" disabled={busy || !text.trim()} onclick={send}>{t('Отправить', 'Yuborish')}</button></div>{/if}
  {#if msg}<p class="alert" role="alert">{msg}</p>{/if}
  {#if r.unread && onread}<div><button class="btn grad" onclick={onread}>{t('Открыть и прочитать', 'Ochib o‘qish')}</button></div>{/if}
</article>
