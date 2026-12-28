<script lang="ts">
  // Поиск одной заявки по номеру или телефону клиента: статус, срок и вопрос менеджеру. Телефон уходит в теле запроса и нигде не сохраняется.
  import type { Snippet } from 'svelte';
  import { api } from '../lib/api';
  import { app } from '../lib/state.svelte';
  import Brand from './Brand.svelte';
  import Cat from './Cat.svelte';
  import Icon from '../components/Icon.svelte';
  import Ask from './Ask.svelte';
  import Copy from './Copy.svelte';
  import EtaCard from './EtaCard.svelte';
  import Opinion from './Opinion.svelte';
  import OpinionCard from './OpinionCard.svelte';
  import { useLive } from '../lib/live.svelte';
  import { enter } from './motion';
  import { asksText, dmy, errText, etaFromRow, place, st, standing, t, viewOnly, weekday } from './core.svelte';
  /** lead — кнопки слева в той же строке (показатели карты). */
  let { changed, onopen, center = false, lead, action, recent = false }: { changed: () => void; /** окно «Подробнее» */ onopen?: (id: string) => void; /** показывать последние найденные номера */ recent?: boolean; center?: boolean; lead?: Snippet; /** надпись кнопки поиска */ action?: string } = $props();
  let v = $state(''), rows: any[] | null = $state(null), total = $state(0), byPhone = $state(false), msg = $state(''), busy = $state(false), input: HTMLInputElement | undefined = $state(), seq = 0;
  const digits = $derived(v.replace(/\D/g, ''));
  /** quiet — перечитать показанное по событию: без мигания, и при сбое связи результат остаётся. */
  async function find(quiet = false) {
    if (!digits) return;
    const mine = ++seq, value = v.trim(), id = digits;
    const byId = async () => ({ rows: [await api.get(`/api/ariza/requests/${id}`)], total: 1, phone: false });
    if (!quiet) { busy = true; msg = ''; }
    try {
      let r: { rows: any[]; total: number; phone: boolean };
      // 9 цифр (или 12 с 998) — телефон клиента, иначе номер заявки
      if (id.length !== 9 && !(id.length === 12 && id.startsWith('998'))) {
        if (id !== value) throw new Error(t('Введите ID заявки или номер телефона полностью', 'Ariza ID sini yoki telefon raqamini to‘liq yozing'));
        r = await byId();
      } else try { r = { ...(await api.post('/api/ariza/by-phone', { phone: value })), phone: true }; } catch (e) { if (id !== value) throw e; r = await byId().catch(() => { throw e; }); }   // номер заявки может быть такой же длины
      if (mine === seq) { sought = id; rows = r.rows; total = r.total; byPhone = r.phone; if (recent && !quiet) remember(r.rows.map((x) => String(x.id))); }
    } catch (e) { if (mine === seq && !quiet) { rows = null; msg = errText(e); } } finally { if (mine === seq) busy = false; }
  }
  // менеджер ответил — открытый результат обновляется сам; если номер в поле уже меняют, не трогаем
  let sought = '';
  useLive('ariza', (ev) => { if (ev.type !== 'akt' && ev.type !== 'calls' && rows && !busy && digits === sought) void find(true); });
  // последние заявки — только номера: телефон клиента в браузере не остаётся
  const KEY = `ariza-recent-${app.user?.id ?? 0}`;
  let seen: string[] = $state((() => { try { const x = JSON.parse(localStorage.getItem(KEY) ?? '[]'); return Array.isArray(x) ? x.filter((v) => typeof v === 'string') : []; } catch { return []; } })());
  function remember(ids: string[]) { seen = [...new Set([...ids, ...seen])].slice(0, 5); try { localStorage.setItem(KEY, JSON.stringify(seen)); } catch { /* приватный режим */ } }
  const again = () => { void find(); changed(); };
  /** Закрыть результат: курсор остаётся в поле, чтобы сразу набрать следующий номер. */
  const clear = () => { seq++; v = ''; rows = null; msg = ''; busy = false; input?.focus({ preventScroll: true }); };
  /** Esc закрывает результат, где бы ни был курсор. Сначала — открытые поверх окна, потом результат, следующим нажатием — регион на карте. */
  function key(e: KeyboardEvent) {
    if (e.key !== 'Escape' || e.defaultPrevented || !(rows || msg)) return;
    if (document.querySelector('dialog[open], [role="dialog"], [role="menu"]')) return;
    const el = e.target as HTMLInputElement;
    if (el !== input && el.matches?.('input, textarea, select') && el.value) return;   // набранный комментарий не теряем
    e.preventDefault(); clear();
  }
  /** Спросить некого: сообщаем администратору заявок. */
  let told: Record<string, boolean> = $state({});
  async function tellAdmin(id: string) { if (viewOnly()) return; msg = ''; try { await api.post(`/api/ariza/requests/${id}/no-manager`); told[id] = true; } catch (e) { msg = errText(e); } }
  const age = (r: any) => Math.round((Date.parse(st.cur!.today) - Date.parse(r.received)) / 864e5);
  const asking = () => t('Уточняем срок у регионального менеджера и сообщим, как только получим ответ.', 'Region menejerdan muddatni aniqlayapmiz, javob kelishi bilan xabar beramiz.');
  /** Просят ускорить: клиенту называют прежний срок, он в силе. */
  const toClient = (r: any) => { const d = standing(r.eta); return d ? t(`Обещанный срок — ${dmy(d)}. Мы попросили менеджера ускорить и сообщим, если получится раньше.`, `Va’da qilingan muddat — ${dmy(d)}. Menejerdan tezlashtirishni so‘radik, ertaroq bo‘lsa xabar beramiz.`) : asking(); };
  const broken = (r: any) => r.eta?.status === 'answered' && r.eta.promisedDate < st.cur!.today;
</script>

<svelte:window onkeydowncapture={key} />
{#snippet askBox(r: any, repeat = false, speed: string | null = null)}{#if r.canAsk && !r.manager}<p>{t('У этой заявки нет регионального менеджера: запрос никто не получит.', 'Bu arizaga region menejer biriktirilmagan: so‘rovni hech kim olmaydi.')}</p><div><button class="btn grad" disabled={told[r.id]} onclick={() => tellAdmin(r.id)}>{told[r.id] ? t('Администратору сообщили', 'Adminga yuborildi') : t('Сообщить администратору', 'Adminga yuborish')}</button></div>{:else if r.canAsk}<Ask id={r.id} {repeat} {speed} done={again} />{:else}<p class="muted">{t('Запрос отправляет оператор.', 'So‘rovni operator yuboradi.')}</p>{/if}{/snippet}
<div class="az-findbar" class:center>
  {@render lead?.()}
  <form class="az-line" role="search" onsubmit={(e) => { e.preventDefault(); void find(); }}>
    <span class="az-search"><Icon name="search" inline /><input bind:this={input} inputmode="tel" autocomplete="off" bind:value={v} onkeydown={(e) => { if (e.key === 'Escape' && (v || rows)) { e.stopPropagation(); clear(); } }} placeholder={st.cur!.phone ? t('ID заявки или номер клиента', 'Ariza ID yoki mijoz raqami') : t('ID заявки', 'Ariza ID')} aria-label={t('Найти заявку', 'Arizani topish')} />{#if v}<button type="button" onclick={clear} aria-label={t('Очистить', 'Tozalash')}>×</button>{/if}</span>
    <button class="btn grad" disabled={busy || !digits}>{action ?? t('Дата закрытия', 'Yopilish sanasi')}</button></form>
</div>
{#if msg}<p class="alert" role="alert">{msg}</p>{/if}
{#if recent && !rows && seen.length}<div class="row wrap"><span class="muted small">{t('Недавние заявки:', 'So‘nggi arizalar:')}</span>{#each seen as id (id)}<button type="button" class="chip" disabled={busy} onclick={() => { v = id; void find(); }}>{id}</button>{/each}</div>{/if}
{#if rows}<section class="card stack az-found" class:center use:enter>
  <button type="button" class="x" onclick={clear} aria-label={t('Закрыть результат', 'Natijani yopish')} title={t('Закрыть (Esc)', 'Yopish (Esc)')}>×</button>
  {#if byPhone}<p><b>{t(`По этому номеру заявок: ${total}`, `Bu raqamda ${total} ta ariza`)}{total > rows.length ? t(`, показано: ${rows.length}`, `, ${rows.length} tasi ko‘rsatildi`) : ''}</b></p>{/if}
  {#each rows as r (r.id)}
    <div class="stack az-est">
      <div class="row wrap"><b>{t('Заявка', 'Ariza')} <Copy text={r.id} /></b><span class="az-pill">{r.status}</span>{#if r.p0}<span class="az-pill p0">P0</span>{/if}{#if r.open && age(r)}<span class="small" class:az-late={r.overdue} class:muted={!r.overdue}>{t(`открыта ${age(r)} дн.`, `${age(r)} kun ochiq`)}</span>{/if}{#if onopen}<button type="button" class="btn sm" onclick={() => onopen(r.id)}>{t('Подробнее', 'Batafsil')}</button>{/if}</div>
      <p class="row wrap"><Brand name={r.brand} />{#if r.product}<span class="muted" aria-hidden="true">|</span>{r.product}{/if}</p>
      <p class="muted">{[[r.filial, r.region && place(r.region)].filter(Boolean).join(', '), t(`принята ${dmy(r.received)}`, `qabul qilingan ${dmy(r.received)}`)].filter(Boolean).join(' · ')}</p>
      {#if r.open && r.eta}
        <div class="stack az-state" class:bad={broken(r)} class:warn={r.eta.status === 'pending'}>
          {#if r.eta.status === 'pending'}<h3><Icon name="hourglass" inline /> {t('Ожидается ответ', 'Javob kutilmoqda')}</h3><div class="row wrap"><span class="az-pill"><Cat c={r.eta.category} /></span>{#if r.eta.asks > 1}<span class="az-pill warn">{asksText(r.eta.asks)}</span>{/if}</div>
          {:else if broken(r)}<h3>{t('⚠ Обещанный срок прошёл', '⚠ Va‘da qilingan muddat o‘tdi')}</h3>{:else}<small class="muted">{t('Скажите клиенту:', 'Mijozga ayting:')}</small>{/if}
          {#key r.eta.id}<EtaCard bare r={etaFromRow(r)} changed={again} />{/key}
          {#if r.eta.status === 'pending'}<p><small class="az-sub">{t('Скажите клиенту:', 'Mijozga ayting:')}</small>«{toClient(r)}» <Copy text={toClient(r)} label={t('Скопировать', 'Nusxalash')} title={t('Текст для клиента', 'Mijoz uchun matn')} /></p>{@render askBox(r, true)}
          {:else if broken(r)}<p class="az-late">{t('Заявка ещё открыта: новую дату должен назвать менеджер.', 'Ariza hali ochiq: yangi sanani menejer aytishi kerak.')}{#if r.eta.asks > 1}{' '}{asksText(r.eta.asks)}.{/if}</p>{@render askBox(r, true)}{:else if r.canAsk && r.manager}{@render askBox(r, false, r.eta.answeredAt)}{/if}</div>
      {:else if r.open && r.overdue}
        <div class="stack az-state bad"><h3>{t('⚠ Просрочена', '⚠ Muddati o‘tgan')}</h3><p>{t('Сами назвать дату мы не можем: сначала спросим регионального менеджера.', 'Sanani o‘zimiz ayta olmaymiz: avval region menejerdan so‘raymiz.')}</p>{@render askBox(r)}</div>
      {:else if !r.open}<p class="az-big"><b>{r.status === 'Списание' ? t('Списана', 'Hisobdan chiqarilgan') : t('Закрыта', 'Yopilgan')}</b>{r.closed ? ` · ${dmy(r.closed)}` : ''}</p>
        {#if r.opinions?.length}<OpinionCard bare o={r.opinions[0]} changed={again} />{/if}
        {#if r.canRate}<Opinion id={r.id} again={r.opinions.length > 0} done={again} />{/if}
      {:else if !r.estimate}<p class="az-big"><b>{t('Дату назвать нельзя', 'Sanani aytib bo‘lmaydi')}</b></p><p>{t(`Открыта ${age(r)} дн.: таких долгих заявок мало. Уточните у регионального менеджера.`, `${age(r)} kundan beri ochiq: bunchalik uzoq davom etgan arizalar kam. Region menejerdan aniqlang.`)}</p>
      {:else}<p class="az-big">{t('Скажите клиенту:', 'Mijozga ayting:')} <b>{t('примерно', 'taxminan')} {dmy(r.estimate.date)}, {weekday(r.estimate.date)}</b></p>
        <p>{t('Медиана: половина таких заявок была закрыта до этой даты.', 'Mediana: shunday arizalarning yarmi shu sanagacha yopilgan.')}</p>
        <p class="muted">{age(r) ? t(`Открыта ${age(r)} дн. `, `${age(r)} kundan beri ochiq. `) : ''}{t(`Расчёт: филиал ${r.filial}`, `Hisob: ${r.filial} filiali`)}{r.product ? `, ${r.product}` : ''}.{r.estimate.long ? t(' Данных за 2 недели не хватило, взяты 90 дней — оценка менее точная.', ' Oxirgi 2 hafta yetmagani uchun 90 kunlik ma’lumot olindi — taxminiyroq.') : ''}</p>
        <p class="muted">{t(`Внутренняя цель (клиенту не называть): ${dmy(r.target)}`, `Ichki maqsad (mijozga aytilmaydi): ${dmy(r.target)}`)}</p>{/if}
      <p class="muted">{t('Региональный менеджер', 'Region menejer')}: {#if r.manager}{r.manager}{#if r.phone}&nbsp;<a href="tel:{r.phone.replace(/[^\d+]/g, '')}">{r.phone}</a>{/if}{:else}{t('не назначен', 'biriktirilmagan')}{/if}</p>
    </div>
  {/each}
</section>{/if}
