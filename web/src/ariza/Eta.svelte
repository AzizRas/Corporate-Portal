<script lang="ts">
  import WideScroll from '../components/WideScroll.svelte';
  // Запросы срока: оператор спрашивает, менеджер региона отвечает датой. Списки приходят одним запросом и обновляются по событиям.
  import { tick, untrack, type Snippet } from 'svelte';
  import { api } from '../lib/api';
  import Icon from '../components/Icon.svelte';
  import Cat from './Cat.svelte';
  import { useLive } from '../lib/live.svelte';
  import { refreshAriza } from '../lib/notify.svelte';
  import ErrorState from '../components/ErrorState.svelte';
  import Skeleton from '../components/Skeleton.svelte';
  import Modal from '../components/Modal.svelte';
  import EtaCard from './EtaCard.svelte';
  import Copy from './Copy.svelte';
  import { enter, pin } from './motion';
  import { LATE_HOURS, onlyRows, type Only } from './map-core';
  import { canAsk, dmy, errText, isManager, longWait, many, regionName, reminded, st, t, viewOnly, waited, when } from './core.svelte';

  /** Открыто из карты: запросы одного региона (0 — все) и бренда, only — по числу контроля. */
  let { preset, focus = '', lead }: { focus?: string; lead?: Snippet; preset?: { region: number; brand: number; only: Only | null } } = $props();
  let only = $state(untrack(() => preset?.only ?? null));
  let data: Record<string, any[]> | null = $state(null), error: unknown = $state(null), tab = $state(''), q = $state(''), region = $state(''), filial = $state(''), brand = $state(''), status = $state(''), urgent = $state(false), sort = $state('cat'), dir = $state(1), reading = $state(0), msg = $state(''), shown = $state(untrack(() => (preset ? 100 : 50)));
  const load = () => api.get('/api/ariza/eta').then((r) => { data = preset ? Object.fromEntries(Object.entries(r as Record<string, any[]>).map(([k, v]) => [k, v.filter((x) => (!preset.region || x.regionId === preset.region) && (!preset.brand || x.brandId === preset.brand))])) : r; tab ||= TABS.filter(([k]) => !['done', 'closed'].includes(k)).find(([k]) => rowsOf(k).length)?.[0] ?? 'done'; error = null; }).catch((e) => { if (!data) error = e; });
  load();
  useLive('ariza', (ev) => { if (ev.type !== 'akt') void load(); });
  let row = $state(0);
  /** Открыто из уведомления: #/ariza/eta/<id запроса>. */
  const wanted = $derived(reading || (/^\d+$/.test(focus) ? Number(focus) : 0));
  const target = $derived(wanted && data ? [...data.pending, ...data.answered, ...data.closed].find((r) => r.id === wanted) : null);
  const leave = () => { if (reading) reading = 0; else location.hash = '#/ariza/eta'; };
  const changed = () => { void load(); void refreshAriza(); };
  // вкладки — по тому, чей сейчас ход (turn считает сервер). При открытии — первая непустая, дальше сама не переключается
  const TABS = $derived([['reply', t('Ждут вас', 'Sizdan javob')], ['new', t('Новые ответы', 'Yangi javoblar')], ['wait', t('Ждём менеджера', 'Menejerdan kutilmoqda')], ['done', t('Отвеченные', 'Javob berilgan')], ['closed', t('Закрытые заявки', 'Yopilgan arizalar')]].filter(([k]) => k !== 'wait' || !isManager()));
  const rowsOf = (k: string): any[] => (!data ? [] : k === 'new' ? data.fresh : k === 'closed' ? data.closed : [...data.pending, ...data.answered].filter((r) => r.turn === k));
  const all = $derived(only && data ? onlyRows(only, data.pending, data.answered, st.cur!.today) : rowsOf(tab));
  /** Выбор с числом: на странице — по вкладке, в панели карты — сколько ждут ответа. */
  const values = (key: string) => {
    const m = new Map<string, number>(chosen[key] ? [[chosen[key], 0]] : []);
    if (preset) { for (const r of [...data!.pending, ...data!.answered]) m.set(r[key], (m.get(r[key]) ?? 0) + (r.status === 'pending' ? 1 : 0)); }
    else for (const r of all) m.set(r[key], (m.get(r[key]) ?? 0) + 1);
    return [...m].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  };
  const chosen = $derived<Record<string, string>>({ filial, brand, requestStatus: status });
  const active = $derived(!!(q || region || filial || brand || status || urgent));
  const clear = () => { q = region = filial = brand = status = ''; urgent = false; };
  const regions = $derived([...new Map(all.map((r) => [String(r.regionId ?? 0), regionName(r)]))].sort((a, b) => a[1].localeCompare(b[1])));
  const list = $derived(all.filter((r) => (!filial || r.filial === filial) && (!brand || r.brand === brand) && (!status || r.requestStatus === status) && (!urgent || r.category === 'urgent') && (!region || String(r.regionId ?? 0) === region) && (!q.trim() || [r.request, r.model, r.product, r.description].some((x) => String(x ?? '').toLowerCase().includes(q.trim().toLowerCase())))).sort((a, b) => (sort === 'wait' ? dir * (Date.parse(a.requestedAt) - Date.parse(b.requestedAt)) : sort === 'age' ? b.age - a.age : 0)))
  const NONE: Record<string, () => string> = { reply: () => t('Нет запросов, ждущих вашего ответа.', 'Sizdan javob kutayotgan so‘rov yo‘q.'), new: () => t('Непрочитанных ответов нет.', 'O‘qilmagan javob yo‘q.'), wait: () => t('Нет запросов, по которым ждём менеджера.', 'Menejerdan kutilayotgan so‘rov yo‘q.'), done: () => t('Ответов пока нет.', 'Javoblar hali yo‘q.'), closed: () => t('По закрытым заявкам запросов нет.', 'Yopilgan arizalarning so‘rovi yo‘q.') };
  const ONLY: Record<Only, () => string> = { all: () => t('Ждут ответа', 'Javob kutmoqda'), late: () => t(`Дольше ${LATE_HOURS} ч`, `${LATE_HOURS} soatdan oshgan`), broken: () => t('Обещание нарушено', 'Va‘da buzilgan'), urgent: () => t('Очень срочно', 'Juda zarur') };
  const title = $derived(only ? ONLY[only]() : TABS.find(([k]) => k === tab)?.[1] ?? '');
  const badge = (k: string) => (k === 'done' || k === 'closed' ? 0 : rowsOf(k).length);
  const urgents = $derived((preset ? data?.pending ?? [] : all).filter((r) => r.category === 'urgent').length);
  // панель: ждущие вас — сверху; открытая строка остаётся на месте, даже если после ответа ушла из вкладки
  const table = $derived.by(() => {
    const rows = [...list.filter((r) => r.turn === 'reply'), ...list.filter((r) => r.turn !== 'reply')], part = rows.slice(0, shown);
    const cur = row && data ? [...data.pending, ...data.answered, ...data.fresh, ...data.closed].find((r) => r.id === row) : null;
    return cur && !part.some((r) => r.id === row) ? (rows.some((r) => r.id === row) ? [...part, cur] : [cur, ...part]) : part;
  });
  const flip = (id: number) => (row = row === id ? 0 : id);
  const write = async (id: number) => { row = id; await tick(); document.querySelector<HTMLInputElement>('.az-opened .az-line:last-of-type input')?.focus(); };
  const overdue = (r: any) => (r.open ? Math.round((Date.parse(st.cur!.today) - Date.parse(r.promisedDate)) / 864e5) : 0);
  const remind = async (r: any) => { if (viewOnly()) return; msg = ''; try { await api.post(`/api/ariza/eta/${r.id}/remind`); changed(); } catch (e) { msg = errText(e); } };
  const sortWait = () => { if (sort !== 'wait') { sort = 'wait'; dir = 1; } else if (dir > 0) dir = -1; else { sort = 'cat'; dir = 1; } };
</script>

{#snippet search()}<input type="search" bind:value={q} placeholder={t('По ID, модели или описанию', 'ID, model yoki tavsif bo‘yicha')} aria-label={t('Поиск', 'Qidirish')} />{/snippet}
{#snippet selFilial()}<select bind:value={filial} aria-label={t('Филиал', 'Filial')}><option value="">{t('Все филиалы', 'Barcha filiallar')}</option>{#each values('filial') as [v, n] (v)}<option value={v}>{v} ({n})</option>{/each}</select>{/snippet}
{#snippet selBrand()}<select bind:value={brand} aria-label={t('Бренд', 'Brend')}><option value="">{t('Все бренды', 'Barcha brendlar')}</option>{#each values('brand') as [v, n] (v)}<option value={v}>{v} ({n})</option>{/each}</select>{/snippet}
{#snippet onlyUrgent()}<button class="btn" class:grad={urgent} aria-pressed={urgent} onclick={() => (urgent = !urgent)}><i class="az-dot c-urgent"></i>{t('Только срочные', 'Faqat zarur')} ({urgents})</button>{/snippet}
{#snippet more()}{#if list.length > shown}<div><button class="btn" onclick={() => (shown += preset ? 100 : 50)}>{t('Показать ещё', 'Yana ko‘rsatish')} ({list.length - shown})</button></div>{/if}{/snippet}

{#snippet tabbar()}<div class="tabs az-tabs">{#each TABS as [k, n] (k)}<button class:on={!only && tab === k} aria-pressed={!only && tab === k} onclick={() => { only = null; tab = k; row = 0; shown = preset ? 100 : 50; }}>{n}{#if badge(k)}&nbsp;<em class="az-badge">{badge(k)}</em>{/if}</button>{/each}</div>{/snippet}

{#if error}<ErrorState {error} retry={load} />
{:else if !data}<Skeleton card rows={6} />
{:else}
  {#if target}<Modal wide onclose={leave}><div class="row wrap mb-4"><h2 class="az-h">{t('Карточка запроса', 'So‘rov kartasi')}</h2><button class="btn sm az-end" onclick={leave}>{t('Закрыть', 'Yopish')}</button></div>{#key target.id}<EtaCard r={target} {changed} />{/key}</Modal>{:else if wanted && !reading}<p class="alert info" role="status">{t('Этого запроса в ваших списках уже нет.', 'Bu so‘rov ro‘yxatlaringizda endi yo‘q.')}</p>{/if}
  {#if preset}
    <div class="stack">
      <div class="az-stick" use:pin={'--azg'}>{@render lead?.()}{@render tabbar()}<div class="az-bar">{@render search()}{@render selFilial()}{@render selBrand()}{@render onlyUrgent()}{#key list.length}<Copy text={list.map((r) => r.request).join('\n')} label={t('Копировать ID', 'ID larni nusxalash')} title={t('Номера всех заявок в списке', 'Ro‘yxatdagi hamma ariza raqamlari')} />{/key}</div></div>
      <h3>{title} <small class="muted">{many(list.length, 'запрос', 'запроса', 'запросов', 'ta so‘rov')}</small></h3>
      {#if msg}<p class="alert" role="alert">{msg}</p>{/if}
      {#if table.length}<WideScroll><table class="table az-table az-etas"><thead><tr><th>ID</th><th>{t('Причина', 'Sabab')}</th><th>{t('Заявка', 'Ariza')}</th><th>{t('Филиал', 'Filial')}</th><th>{t('Запрос оператора', 'Operator so‘rovi')}</th><th>{t('Ответ рег. менеджера', 'Region menejer javobi')} <button type="button" class="az-link" aria-pressed={sort === 'wait'} onclick={sortWait}>{t('порядок', 'tartib')}{sort === 'wait' ? (dir > 0 ? ' ↓' : ' ↑') : ''}</button></th><th></th></tr></thead>
        <tbody>{#each table as r (r.id)}
          <tr class="az-open" class:az-cur={row === r.id} tabindex="0" aria-expanded={row === r.id} onclick={(e) => { if (!(e.target as Element).closest('button, a') && !getSelection()?.toString()) flip(r.id); }} onkeydown={(e) => { if (e.key === 'Enter' && e.target === e.currentTarget) flip(r.id); }}>
            <td><div><Copy text={r.request} />{#if r.turn === 'reply'}<span class="az-pill turn bad"><i class="az-dot c-urgent"></i>{t('Ждут вашего ответа', 'Sizdan javob kutilyapti')}</span>{:else if r.turn === 'wait'}<span class="az-pill turn warn"><i class="az-dot c-overdue"></i>{t('Должен ответить менеджер', 'Menejer javob berishi kerak')}</span>{/if}{#if r.unread}<span class="az-pill new">{t('Новое', 'Yangi')}</span>{/if}</div></td>
            <td><span class="az-pill" class:bad={r.category === 'urgent'} class:warn={r.category === 'repeat' || r.category === 'overdue'}><Cat c={r.category} /></span></td>
            <td><div>{#if r.description}<div>{r.description}</div>{/if}<span class="az-sub">{[r.brand, r.product, r.model].filter(Boolean).join(' · ')} · {t(`открыта ${r.age} дн. · принята ${dmy(r.received)}`, `${r.age} kun ochiq · qabul ${dmy(r.received)}`)}</span></div></td><td>{r.filial}</td>
            <td><div>{#if r.note}{r.note}{:else}<span class="muted">—</span>{/if}<span class="az-sub">{r.requestedBy}, {when(r.requestedAt)}</span></div></td>
            <td><div>{#if r.status === 'answered'}<b class:az-late={overdue(r) > 0}>{dmy(r.promisedDate)}</b>{#if overdue(r) > 0}&nbsp;<small class="az-late">{t(`просрочка ${overdue(r)} дн.`, `${overdue(r)} kun kechikdi`)}</small>{/if}{#if r.replyNote}<div>{r.replyNote}</div>{/if}<span class="az-sub">{[r.manager, when(r.answeredAt)].filter(Boolean).join(', ')}</span>{:else}<span class:az-late={longWait(r.requestedAt)}><Icon name="hourglass" inline /> {t(`ждёт ${waited(r.requestedAt)}`, `${waited(r.requestedAt)} kutmoqda`)}</span>{/if}{#if r.moved}<span class="az-sub az-late">{t(`Срок переносили: ${r.moved}`, `Muddat ${r.moved} marta surildi`)}</span>{/if}{#if r.comments.length}<span class="az-sub"><Icon name="chat" inline /> {many(r.comments.length, 'комментарий', 'комментария', 'комментариев', 'ta izoh')}</span>{/if}</div></td>
            <td><div class="az-acts">{#if r.turn === 'reply' && r.canComment}<button class="btn sm grad" onclick={() => write(r.id)}>{t('Ответить', 'Javob yozish')}</button>{:else}{#if r.status === 'pending' && canAsk()}<button class="btn sm" disabled={reminded(r.remindedAt)} onclick={() => remind(r)}><Icon name="bell" inline /> {reminded(r.remindedAt) ? t(`Напомнили · ${waited(r.remindedAt)}`, `Eslatildi · ${waited(r.remindedAt)}`) : t('Напомнить', 'Eslatish')}</button>{/if}{#if r.canComment}<button class="btn sm" onclick={() => write(r.id)}>{t('+ Комментарий', '+ Izoh')}</button>{/if}{/if}</div></td></tr>
          {#if row === r.id}<tr class="az-opened"><td colspan="7"><EtaCard {r} {changed} /></td></tr>{/if}
        {/each}</tbody></table></WideScroll>{@render more()}
      {:else}<p class="muted">{only ? t('Запросов нет.', 'So‘rov yo‘q.') : NONE[tab]()}</p>{/if}
    </div>
  {:else}
    {@render tabbar()}
    <div class="az-bar mb-4">{@render search()}
      {#if regions.length > 1 || region}<select bind:value={region} aria-label={t('Регион', 'Hudud')}><option value="">{t('Все регионы', 'Barcha hududlar')}</option>{#each regions as [id, n] (id)}<option value={id}>{n} ({all.filter((r) => String(r.regionId ?? 0) === id).length})</option>{/each}</select>{/if}
      {@render selFilial()}{@render selBrand()}
      <select bind:value={status} aria-label={t('Статус заявки', 'Ariza holati')}><option value="">{t('Все статусы', 'Barcha holatlar')}</option>{#each values('requestStatus') as [v, n] (v)}<option value={v}>{v} ({n})</option>{/each}</select>
      {@render onlyUrgent()}
      <select bind:value={sort} aria-label={t('Порядок', 'Tartib')}><option value="cat">{t('По важности', 'Muhimlik bo‘yicha')}</option><option value="wait">{t('Дольше всех ждут', 'Eng uzoq kutayotgan')}</option><option value="age">{t('Самые старые заявки', 'Eng eski ariza')}</option></select>
      {#if active}<button class="btn" onclick={clear}>{t('Очистить', 'Tozalash')}</button>{/if}</div>
    <div class="stack" use:enter>
      <h2>{title} <small class="muted">{list.length === all.length ? all.length : `${list.length} / ${all.length}`}</small></h2>
      {#each list.slice(0, shown) as r (r.id)}<EtaCard {r} {changed} onread={() => (reading = r.id)} />
      {:else}<p class="muted">{all.length ? t('Нет запросов по фильтру.', 'Filtrga mos so‘rov yo‘q.') : NONE[tab]()}</p>{/each}
      {@render more()}
    </div>
  {/if}
{/if}
