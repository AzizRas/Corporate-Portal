<script lang="ts">
  // Запрос срока карточкой в чате региона: менеджер отвечает кнопкой, не выходя из переписки. Полная карточка — EtaCard в разделе «Заявки».
  import { untrack } from 'svelte';
  import { api } from '../lib/api';
  import Icon from '../components/Icon.svelte';
  import Ask from './Ask.svelte';
  import Brand from './Brand.svelte';
  import Copy from './Copy.svelte';
  import { addDays, asksText, brokenText, canAsk, catName, isBroken, dmy, errText, isManager, isPromised, regionName, reminded, roleShort, st, standing, t, toast, viewOnly, waited, weekday, when } from './core.svelte';
  let { r, changed, onopen, onuser, known = () => true, hit = false, compact = false }: { r: any; changed: () => void; /** карточка сотрудника по нажатию на имя */ onuser?: (id: number) => void; /** у бывших сотрудников карточки нет */ known?: (id: number) => boolean; /** окно «Подробнее» */ onopen?: (id: string) => void; /** к карточке привела полоса «Ждут ответа» */ hit?: boolean; /** в ленте карточка свёрнута в две строки и раскрывается нажатием */ compact?: boolean } = $props();

  const MAX_AHEAD = 7, REASON_AFTER = 3;   // те же пределы проверяет сервер
  let all = $state(false), more = $state(false), asking = $state(false), talk = $state(false), date = $state(''), note = $state(''), text = $state(''), msg = $state(''), busy = $state(false);
  const today = $derived(st.cur!.today);
  const late = $derived(isBroken(r));
  const answer = $derived(isManager() && r.canComment && r.open && (r.status === 'pending' || late));
  /** Обещание уже нарушали: новая дата — только с причиной. */
  const prior = $derived(standing(r));
  const redo = $derived(!prior && r.broken > 0);
  const said = $derived(r.lastAsk ?? { by: r.requestedBy, userId: r.requesterId, note: r.note, at: r.requestedAt });
  const isFar = (d: string) => d > (prior ?? addDays(today, REASON_AFTER));
  const far = $derived(!!date && isFar(date));
  const turn = $derived(r.turn === 'reply' && r.canComment && !answer);
  async function run(f: () => Promise<unknown>) { if (viewOnly()) return false; busy = true; msg = ''; try { await f(); changed(); return true; } catch (e) { msg = errText(e); return false; } finally { busy = false; } }
  async function save(d: string) {
    if (redo && !note.trim()) { msg = t('Укажите причину новой даты', 'Yangi sananing sababini yozing'); return; }
    if (isFar(d) && !note.trim()) { msg = prior ? t('Позже обещанного: укажите причину', 'Va’dadan kechroq: sababini yozing') : t('Дольше 3 дней: укажите причину', '3 kundan uzoq: sababini yozing'); return; }
    if (await run(() => api.put(`/api/ariza/eta/${r.id}`, { date: d, note }))) { more = false; date = note = ''; toast(t('Ответ отправлен', 'Javob yuborildi')); }
  }
  const send = async () => { if (await run(() => api.post(`/api/ariza/eta/${r.id}/comments`, { text }))) { text = ''; talk = false; } };
  /** Нажатие по карточке открывает «Подробнее»; кнопки, поля и выделение текста работают как обычно. */
  // сразу раскрыты карточки с вопросом или новым комментарием и найденная поиском; запрос срока ждёт свёрнутым
  const fresh = $derived(r.comments.some((c: any) => c.new));
  const talking = $derived(fresh || (r.turn === 'reply' && r.status === 'answered' && !late));
  let full = $state(untrack(() => !compact || talking));
  $effect(() => { if (hit || talking) full = true; });
  const open = (e: MouseEvent) => { if (!full) { if (!(e.target as Element).closest('.az-copy, .who.link')) full = true; return; } if (!(e.target as Element).closest('button, a, input, .days') && !getSelection()?.toString()) onopen?.(r.request); };
  // карточка на экране — значит прочитана
  let told = '';
  $effect(() => { const key = r.unread && (full || !fresh) ? `${r.answeredAt}|${r.comments.length}` : ''; if (key && key !== told && !st.cur!.readOnly && !document.hidden) { told = key; api.post(`/api/ariza/eta/${r.id}/seen`).then(changed).catch(() => {}); } });
</script>

{#snippet person(id: number | null, name: string)}{#if onuser && id && known(id)}<button type="button" class="who link" onclick={() => onuser(id)}>{name}</button>{:else}<b class="who">{name}</b>{/if}{/snippet}

<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_noninteractive_element_interactions -->
<article class="eb" class:tap={!!onopen || !full} class:min={!full} onclick={open} class:wait={r.open && r.status === 'pending'} class:broken={late} class:hit data-eta={r.id} aria-label={t(`Заявка ${r.request}`, `Ariza ${r.request}`)}>
  <header><b class="no">{t('Заявка', 'Ariza')} <Copy text={r.request} /></b><span class="cat c-{r.category}">{#if r.open}<small>{t(`${r.age} дн.`, `${r.age} kun`)}</small>{/if}<i aria-hidden="true"></i>{catName(r.category)}</span>{#if full && onopen}<button type="button" class="rest" onclick={() => onopen(r.request)}>{t('Подробнее', 'Batafsil')}</button>{/if}{#if compact}<button type="button" class="tgl" class:up={full} aria-expanded={full} aria-label={full ? t('Свернуть', 'Yig‘ish') : t('Развернуть', 'Ochish')} onclick={(e) => { e.stopPropagation(); full = !full; }}><Icon name="chev" /></button>{/if}</header>
  {#if !full}
    <p class="item mini"><Brand name={r.brand} />{#if r.product}<span>{r.product}</span>{/if}{#if r.open && r.asks > 1}<span class="n"><Icon name="users" inline /> {r.asks}</span>{/if}
      <span class="state" class:bad={late} class:ok={r.status === 'answered' && !late}><Icon name={!r.open ? 'lock' : r.status === 'answered' && !late ? 'check' : 'hourglass'} inline />{!r.open ? t('Закрыта', 'Yopilgan') : late ? brokenText(r) : r.status === 'answered' ? `${t('Срок', 'Muddat')}: ${dmy(r.promisedDate)}` : t(`Ждём ${waited(r.requestedAt)}`, `${waited(r.requestedAt)} kutmoqda`)}</span></p>
  {:else}
  <p class="item"><Brand name={r.brand} />{#if r.product}<span class="bar" aria-hidden="true"></span>{r.product}{/if}</p>
  <p class="sub">{[r.filial, r.received && t(`принята ${dmy(r.received)}`, `qabul qilingan ${dmy(r.received)}`)].filter(Boolean).join(' · ')}</p>
  <p>{@render person(said.userId, said.by)}: {said.note || t('когда закроем?', 'qachon yopiladi?')} <time>{when(said.at)}</time></p>
  {#if r.open && r.asks > 1}<p class="asks"><Icon name="users" inline /> {asksText(r.asks)}</p>{/if}
  {#if !r.open}<p class="due done"><Icon name="lock" inline />{t('Заявка закрыта', 'Ariza yopildi')}</p>
  {:else if r.status === 'answered'}<div class="due" class:late><Icon name={late ? 'hourglass' : 'check'} inline /><span><b>{late ? brokenText(r) : `${t('Срок', 'Muddat')}: ${dmy(r.promisedDate)}, ${weekday(r.promisedDate)}`}</b>{#if late}<br />{t(`Обещали ${dmy(r.promisedDate)}, заявка открыта`, `${dmy(r.promisedDate)} va’da qilingan, ariza ochiq`)}{/if}{#if r.replyNote}<br />{r.replyNote}{/if}<small>{@render person(r.managerId, r.manager)}, {when(r.answeredAt)}</small></span></div>
  {:else if !answer}<p class="due wait"><Icon name="hourglass" inline />{t(`Ждём менеджера: ${regionName(r)}, ${waited(r.requestedAt)}`, `Menejer javobi kutilmoqda: ${regionName(r)}, ${waited(r.requestedAt)}`)}</p>{/if}
  {#if r.open && prior}<p class="asks"><Icon name="rocket" inline /> {t(`Просят ускорить. Обещано ${dmy(prior)}, срок в силе`, `Tezlashtirish so‘raldi. Va’da ${dmy(prior)}, muddat kuchda`)}</p>{/if}
  {#if r.open && r.status === 'pending' && r.broken}<p class="asks bad">{t(`Обещание по заявке уже нарушали: ${r.broken}`, `Bu ariza bo‘yicha va’da ${r.broken} marta buzilgan`)}</p>{/if}
  {#if r.comments.length > 1 && !all}<button type="button" class="rest" onclick={() => (all = true)}>{t(`Ещё комментариев: ${r.comments.length - 1}`, `Yana ${r.comments.length - 1} ta izoh`)}</button>{/if}
  {#each all ? r.comments : r.comments.slice(-1) as c (c.at + c.author)}<p class="talk" class:new={c.new}>{@render person(c.userId, c.author)}{#if c.role}<small>{roleShort(c.role)}</small>{/if} {c.text} <time>{when(c.at)}</time></p>{/each}

  {#if answer}
    <div class="ask">
      <span class="sub">{redo ? t('Назовите новую дату и причину', 'Yangi sana va sababini ko‘rsating') : prior ? t('Получится раньше?', 'Ertaroq bo‘ladimi?') : t('Когда закроете?', 'Qachon yopiladi?')}</span>
      <div class="btns">
        {#if prior}<button type="button" class="btn grad" disabled={busy} onclick={() => save(prior)}>{t(`Срок в силе: ${dmy(prior).slice(0, 5)}`, `Muddat kuchda: ${dmy(prior).slice(0, 5)}`)}</button>{/if}
        {#if !redo && (!prior || today < prior)}<button type="button" class="btn" class:grad={!prior} disabled={busy} onclick={() => save(today)}>{t('Сегодня', 'Bugun')}</button>{/if}
        {#if !redo && (!prior || addDays(today, 1) < prior)}<button type="button" class="btn" disabled={busy} onclick={() => save(addDays(today, 1))}>{t('Завтра', 'Ertaga')}</button>{/if}
        <button type="button" class="btn" class:grad={redo && !more} aria-expanded={more} onclick={() => { more = !more; talk = false; }}>{redo ? t('Новая дата', 'Yangi sana') : t('Другая дата', 'Boshqa sana')}</button>
        {#if r.canComment}<button type="button" class="btn" aria-expanded={talk} onclick={() => { talk = !talk; more = false; }}><Icon name="chat" inline /> {t('Комментарий', 'Izoh')}</button>{/if}
      </div>
      {#if more}
        <div class="days" role="radiogroup" aria-label={t('Дата', 'Sana')}>{#each Array.from({ length: redo || prior ? MAX_AHEAD + 1 : MAX_AHEAD - 1 }, (_, i) => addDays(today, redo || prior ? i : i + 2)) as d (d)}<button type="button" role="radio" aria-checked={date === d} class:on={date === d} onclick={() => { date = d; msg = ''; }}>{dmy(d).slice(0, 5)}<small>{weekday(d)}</small></button>{/each}</div>
        <div class="line"><input bind:value={note} maxlength="200" placeholder={redo ? t('Причина (обязательно)', 'Sababi (majburiy)') : far ? (prior ? t('Причина: позже обещанного', 'Sababi: va’dadan kechroq') : t('Причина: дольше 3 дней', 'Sababi: 3 kundan uzoq')) : t('Комментарий, если нужен', 'Izoh, kerak bo‘lsa')} aria-label={redo || far ? t('Причина', 'Sabab') : t('Комментарий', 'Izoh')} /><button type="button" class="btn grad" disabled={busy || !date || ((redo || far) && !note.trim())} onclick={() => save(date)}>{t('Отправить', 'Yuborish')}</button></div>
      {/if}
    </div>
  {:else if r.open && (r.canComment || canAsk())}
    <div class="btns">
      {#if r.canComment}<button type="button" class="btn sm" aria-expanded={talk} onclick={() => (talk = !talk)}><Icon name="chat" inline /> {turn ? t('Ответить', 'Javob yozish') : t('Комментарий', 'Izoh')}</button>{/if}
      {#if turn}<button type="button" class="btn sm" disabled={busy} onclick={() => run(() => api.post(`/api/ariza/eta/${r.id}/no-reply`))}>{t('Ответ не нужен', 'Javob shart emas')}</button>{/if}
      {#if canAsk() && (late || r.status === 'pending')}<button type="button" class="btn sm" aria-expanded={asking} onclick={() => (asking = !asking)}><Icon name="users" inline /> {t('Клиент спросил снова', 'Mijoz yana so‘radi')}</button>{/if}
      {#if canAsk() && r.status === 'pending'}<button type="button" class="btn sm" disabled={busy || reminded(r.remindedAt)} onclick={() => run(() => api.post(`/api/ariza/eta/${r.id}/remind`))}><Icon name="bell" inline /> {reminded(r.remindedAt) ? t('Напомнили', 'Eslatildi') : t('Напомнить', 'Eslatish')}</button>{/if}
    </div>
  {/if}
  {#if asking && canAsk() && r.open && (late || r.status === 'pending')}<Ask id={r.request} repeat done={() => { asking = false; changed(); }} />{/if}
  {#if canAsk() && isPromised(r)}<Ask id={r.request} speed={r.answeredAt} done={changed} />{/if}
  {#if talk}<div class="line"><input bind:value={text} maxlength="200" placeholder={t('Комментарий без номера телефона', 'Izoh, telefon raqamsiz')} aria-label={t('Новый комментарий', 'Yangi izoh')} onkeydown={(e) => e.key === 'Enter' && text.trim() && !busy && send()} /><button type="button" class="btn grad" disabled={busy || !text.trim()} onclick={send}>{t('Отправить', 'Yuborish')}</button></div>{/if}
  {#if msg}<p class="alert" role="alert">{msg}</p>{/if}
  {/if}
</article>

<style>
  .eb { align-self: flex-start; width: min(520px, 100%); margin-top: 8px; padding: 12px 14px; display: flex; flex-direction: column; gap: 8px; border: 1px solid var(--border); border-radius: 6px 16px 16px 16px; background: var(--card-2); font-size: 14px; }
  .eb.tap { cursor: pointer; } .eb.tap:hover { border-color: var(--accent); }
  .eb.min { gap: 6px; padding: 9px 12px; }
  .eb.min header { flex-wrap: nowrap; } .eb.min .no { flex: none; } .eb.min .cat { min-width: 0; overflow: hidden; white-space: nowrap; } .eb.min .cat i, .tgl { flex: none; }
  @media (max-width: 480px) { .eb.min .cat small { display: none; } }
  .mini { font-size: 13.5px; } .mini .n { display: flex; align-items: center; gap: 4px; font-weight: 700; color: var(--warning); }
  .state { margin-left: auto; display: flex; align-items: center; gap: 5px; font-weight: 700; font-size: 13px; color: var(--warning); } .state.bad { color: var(--danger); } .state.ok { color: var(--success); }
  .tgl { display: grid; place-items: center; width: 32px; height: 28px; margin: -4px -6px -4px 0; padding: 0; border: 0; border-radius: 8px; background: none; color: var(--muted); cursor: pointer; } .tgl:hover { color: var(--accent); }
  .tgl :global(svg) { width: 16px; height: 16px; fill: none; stroke: currentColor; stroke-width: 2; stroke-linecap: round; stroke-linejoin: round; transform: rotate(90deg); } .tgl.up :global(svg) { transform: rotate(-90deg); }
  .eb.wait { border-color: color-mix(in srgb, var(--warning) 45%, var(--border)); }
  .eb.broken { border-color: color-mix(in srgb, var(--danger) 60%, var(--border)); }
  .eb.hit { outline: 2px solid var(--accent); outline-offset: 2px; }
  .eb p { margin: 0; overflow-wrap: anywhere; }
  header { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 4px 12px; }
  .no { display: flex; align-items: center; gap: 6px; font-size: 15px; }
  .item { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; } .bar { width: 1px; height: 16px; background: var(--border); }
  .rest { align-self: flex-start; min-height: 28px; padding: 0; border: 0; background: none; color: var(--accent-ink, var(--accent)); font: inherit; font-size: 13px; cursor: pointer; }
  .cat { display: flex; align-items: center; gap: 6px; font-size: 13px; font-weight: 700; }
  .cat i { width: 9px; height: 9px; border-radius: 50%; background: var(--muted); }
  .c-urgent { color: var(--danger); } .c-urgent i { background: var(--danger); }
  .c-repeat i, .c-overdue i { background: var(--warning); } .c-info i { background: var(--info); }
  .sub, time, small { color: var(--muted); font-size: 12.5px; }
  .who { color: var(--accent-ink, var(--accent)); }
  .who.link { display: inline; padding: 0; border: 0; background: none; font: inherit; font-weight: 700; text-align: left; cursor: pointer; } .who.link:hover { text-decoration: underline; }
  .asks { display: flex; align-items: center; gap: 6px; font-weight: 700; font-size: 13px; color: var(--warning); } .asks.bad { color: var(--danger); }
  .due { display: flex; align-items: flex-start; gap: 8px; padding: 9px 12px; border-radius: 10px; background: color-mix(in srgb, var(--success) 14%, var(--card)); }
  .due :global(svg) { flex: none; margin-top: 2px; color: var(--success); }
  .due small { display: block; }
  .due.late { background: color-mix(in srgb, var(--danger) 12%, var(--card)); } .due.late :global(svg) { color: var(--danger); }
  .due.wait { background: color-mix(in srgb, var(--warning) 12%, var(--card)); } .due.wait :global(svg) { color: var(--warning); }
  .due.done { background: var(--card); } .due.done :global(svg) { color: var(--muted); }
  .talk { padding-left: 10px; border-left: 2px solid var(--border); } .talk.new { border-color: var(--accent); } .talk small { margin-left: 5px; }
  .ask { display: flex; flex-direction: column; gap: 8px; padding-top: 9px; border-top: 1px solid var(--border); }
  .btns { display: flex; flex-wrap: wrap; gap: 8px; }
  .days { display: grid; grid-template-columns: repeat(auto-fit, minmax(92px, 1fr)); gap: 6px; }
  .days button { min-height: 48px; padding: 4px; border: 1px solid var(--border); border-radius: 10px; background: var(--card); color: inherit; font: inherit; font-weight: 700; cursor: pointer; }
  .days small { display: block; font-weight: 500; }
  .days button.on { background: var(--accent); border-color: var(--accent); color: var(--grad-ink); } .days button.on small { color: inherit; }
  .line { display: flex; flex-wrap: wrap; gap: 8px; } .line input { flex: 1 1 200px; min-width: 0; }
</style>
