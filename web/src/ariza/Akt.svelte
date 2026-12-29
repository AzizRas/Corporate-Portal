<script lang="ts">
  import { untrack } from 'svelte';
  import WideScroll from '../components/WideScroll.svelte';
  // АКТ: запчасти со статусом «Не найдена» по открытым заявкам. Статус ставит администратор заявок, менеджер правит отменённые.
  import { api } from '../lib/api';
  import { promptBox } from '../lib/dialog.svelte';
  import { useLive } from '../lib/live.svelte';
  import { refreshAriza } from '../lib/notify.svelte';
  import ErrorState from '../components/ErrorState.svelte';
  import Skeleton from '../components/Skeleton.svelte';
  import Copy from './Copy.svelte';
  import Details from './Details.svelte';
  import Parts from './Parts.svelte';
  import Shots from './Shots.svelte';
  import { CHOICES, aktStatus, dmy, errText, isManager, many, partStatus, partTitle, photoUrl, regionName, requests, role, since, t, toast, viewOnly } from './core.svelte';
  import { enter } from './motion';

  let rows: any[] | null = $state(null), error: unknown = $state(null), msg = $state(''), busy = $state(false);
  let { view, focus = '' }: { view: 'akt' | 'rest'; focus?: string } = $props();
  let region = $state(''), brand = $state(''), mark = $state(''), from = $state(''), to = $state(''), product = $state(''), q = $state(''), kind = $state(''), picked: number[] = $state([]), open: any = $state(null), shown = $state(100);
  const params = () => ({ view, from, to, kind: view === 'rest' ? kind : '' });
  let seq = 0;
  const load = () => { const n = ++seq; return api.get('/api/ariza/akt?' + new URLSearchParams(params())).then((r) => { if (n !== seq) return; rows = r.rows; error = null; const ids = new Set(r.rows.map((x: any) => x.id)); picked = picked.filter((id) => ids.has(id)); }).catch((e) => { if (n !== seq) return; if (!rows) error = e; else msg = errText(e); }); };
  // подсветка новых отмен остаётся до следующего открытия страницы, а счётчик в меню гаснет сразу
  const first = load();
  first.then(() => { if (isManager() && rows?.some((r) => r.aktNew)) api.post('/api/ariza/akt/seen').then(refreshAriza).catch(() => {}); });
  useLive('ariza', (ev) => { if (ev.type !== 'eta') void load(); });

  const admin = $derived(['admin', 'akt'].includes(role()) && view === 'akt');
  /** Менеджер и бренд-менеджер видят свой АКТ: строки собраны по заявкам. */
  const own = !['admin', 'senior', 'akt'].includes(role());
  const AKT_SET = ['accepted', 'ready', 'cancelled'];
  /** АКТ фильтруется по отметке администратора, отчёт — по статусу запчасти. */
  const marked = (r: any, k: string) => !k || (view === 'rest' ? r.kind === 'part' && r.status === k : k === 'none' ? !r.aktStatus : r.aktStatus === k);
  // счётчики на кнопках считаются по тому, что осталось после остальных фильтров
  const base = $derived((rows ?? []).filter((r) => r.request.includes(q.trim()) && (!region || String(r.region_id) === region) && (!brand || String(r.brand_id) === brand) && (!product || r.product === product)));
  const list = $derived(base.filter((r) => marked(r, mark)));
  /** Отменённые администратором ждут менеджера — всегда сверху. */
  const groups = $derived.by(() => { const m = new Map<string, any[]>(); for (const r of list) m.set(r.request, [...(m.get(r.request) ?? []), r]); const todo = (g: any[]) => Number(g.some((r) => r.aktStatus === 'cancelled')); return [...m.values()].sort((x, y) => todo(y) - todo(x)); });
  const units = $derived(list.filter((r) => r.kind === 'part' && r.status !== 'cancelled').reduce((n, r) => n + r.qty, 0));
  const lost = (n: number) => t(`не найдено запчастей: ${n}`, `${n} ta zapchast topilmadi`);
  const names = (key: string, label: (r: any) => string) => [...new Map((rows ?? []).map((r) => [String(r[key]), label(r)]))].sort((a, b) => a[1].localeCompare(b[1]));
  const ALL = $derived<[string, string]>(['', t('Все', 'Hammasi')]), AKTS = $derived(AKT_SET.map((s): [string, string] => [s, aktStatus(s)]));
  const MARKS = $derived<[string, string][]>(view === 'rest' ? [ALL, ...['asked', 'ordered', 'arrived', 'given', 'cancelled'].filter((s) => CHOICES.includes(s) || s === mark || base.some((r) => marked(r, s))).map((s): [string, string] => [s, partStatus(s)])] : [ALL, ['none', t('Без отметки', 'Belgilanmagan')], ...AKTS]);
  const MINE = $derived<[string, string][]>([ALL, AKTS[2], ['none', t('Ожидается', 'Kutilmoqda')], AKTS[0], AKTS[1]]);
  // отмечать и менять можно только то, что сейчас видно на экране
  const chosen = $derived(list.filter((r) => picked.includes(r.id)));
  const excel = $derived('/api/ariza/akt.xlsx?' + new URLSearchParams({ ...params(), region, brand, product, q: q.trim(), ...(view === 'rest' ? { status: mark } : { mark }) }));
  const flip = (id: number) => (picked = picked.includes(id) ? picked.filter((x) => x !== id) : [...picked, id]);
  async function set(status: string, ids = chosen.map((r) => r.id)) {
    if (viewOnly()) return;
    const reason = status === 'cancelled' ? await promptBox(t(`Причина отмены (запчастей: ${ids.length})`, `Bekor qilish sababi (${ids.length} ta zapchast)`), { ok: t('Сохранить', 'Saqlash'), placeholder: t('Почему отменено? Это прочитает региональный менеджер', 'Nega bekor qilindi? Region menejer shuni o‘qiydi') }) : '';
    if (reason === null) return;
    busy = true; msg = '';
    try { await api.put('/api/ariza/akt', { ids, status, reason }); picked = []; toast(`${status ? aktStatus(status) : t('Отметка снята', 'Belgi olib tashlandi')}: ${t(String(ids.length), `${ids.length} ta`)}${status === 'cancelled' ? t(', региональному менеджеру отправлено уведомление', ', region menejerga xabar yuborildi') : ''}`); await load(); } catch (e) { msg = errText(e); } finally { busy = false; }
  }
  // отказались от причины или сервер не принял — список возвращается к прежнему значению
  async function setOne(e: Event, r: any) { const el = e.currentTarget as HTMLSelectElement; await set(el.value, [r.id]); el.value = (rows ?? []).find((x) => x.id === r.id)?.aktStatus ?? ''; }
  /** Менеджер меняет статус прямо в таблице; причина обязательна. */
  async function change(e: Event, r: any) {
    const el = e.currentTarget as HTMLSelectElement, status = el.value;
    el.value = r.status;
    if (viewOnly()) return;
    const reason = await promptBox(`${partStatus(status)} · ${t('Заявка', 'Ariza')} ${r.request} · ${partTitle(r)}`, { ok: status === 'notfound' ? t('Отправить в АКТ', 'AKTga yuborish') : t('Сохранить', 'Saqlash'), placeholder: status === 'notfound' ? t('Почему не найдена? Например: нет на складе, снята с производства', 'Nega topilmadi? Masalan: omborda yo‘q, ishlab chiqarilmaydi') : t('Почему отменена?', 'Nega bekor qilindi?') });
    if (!reason?.trim()) return;
    busy = true; msg = '';
    try { await api.put(`/api/ariza/parts/${r.id}`, { status, reason: reason.trim() }); await load(); toast(status === 'notfound' ? t('Добавлено в АКТ', 'AKTga tushdi') : t('Статус сохранён', 'Holat saqlandi')); } catch (err) { msg = errText(err); } finally { busy = false; }
  }
  /** Панель заявки — та же, что в «Моих заявках»: со сроком и P0. */
  async function openRow(r: any) {
    msg = '';
    try { open = (await api.get('/api/ariza/requests')).rows.find((x: any) => x.id === r.request) ?? { id: r.request, status: r.request_status, brand: r.brand, product: r.product, model: r.model, filial: r.filial, region: r.region, region_id: r.region_id }; } catch (e) { msg = errText(e); }
  }
  /** Открыто из уведомления: #/ariza/akt/<номер заявки> или /cancelled. Строки заявки — на экране, у менеджера сразу открыта панель правки; запчасти в АКТе уже нет — карточка заявки. */
  let card = $state('');
  async function reveal(f: string) {
    const one = /^\d+$/.test(f), dated = !!(from || to);
    region = brand = product = from = to = card = ''; open = null;
    mark = f === 'cancelled' ? f : ''; q = one ? f : '';
    await (dated ? load() : first);
    if (!rows) await load();
    if (!one || !rows || focus !== f) return;
    const mine = rows.filter((r) => r.request === f), fix = mine.find((r) => r.aktStatus === 'cancelled');
    if (!mine.length) card = f; else if (fix && isManager()) await openRow(fix);
  }
  $effect(() => { const f = focus; if (f) untrack(() => void reveal(f)); });
</script>

{#snippet search()}<input type="search" inputmode="numeric" maxlength="20" bind:value={q} placeholder={t('Поиск по ID заявки', 'Ariza ID bo‘yicha qidirish')} aria-label={t('Поиск по ID заявки', 'Ariza ID bo‘yicha qidirish')} />{/snippet}
{#snippet chips(list: [string, string][], all: any[])}<div class="az-bar" role="group" aria-label={t('Статус', 'Holat')}>{#each list as [k, n] (k)}<button class="chip az-st s-{k}" class:on={mark === k} aria-pressed={mark === k} onclick={() => (mark = k)}>{n}&nbsp;<b>{all.filter((r) => marked(r, k)).length}</b></button>{/each}</div>{/snippet}
{#snippet nameCells(r: any)}
  <td><div><b>{r.kind === 'firmware' ? t('Прошивка', 'Proshivka') : r.name}</b>{#if r.note}<span class="az-sub">{r.note}</span>{/if}{#if /^https?:\/\//.test(r.url)}<span class="row wrap"><a href={r.url} target="_blank" rel="noopener noreferrer">{t('Открыть ссылку', 'Havolani ochish')}</a><Copy text={r.url} label="⧉" title={t('Скопировать ссылку', 'Havolani nusxalash')} /></span>{/if}</div></td>
  <td class="n">{r.kind === 'firmware' ? '—' : r.qty}</td>
  <td>{#if r.photos.length}<Shots small urls={r.photos.map(photoUrl)} />{:else}<span class="muted">—</span>{/if}</td>
{/snippet}
{#snippet pill(s: string)}<span class="az-pill az-st s-{s}">{partStatus(s)}</span>{/snippet}
{#snippet aktWho(r: any)}
  {#if !r.aktStatus}{#if r.aktReason}<span class="az-pill new">{t('↻ Исправлено', '↻ Tuzatildi')}</span><span class="az-sub">{t('Ранее отменено', 'Oldin bekor qilingan')}: {r.aktReason}</span>{/if}
  {:else}{#if r.aktReason}<span class="az-sub az-late">{r.aktReason}</span>{/if}{#if r.aktBy}<span class="az-sub">{r.aktBy} · {dmy(r.aktDay)}</span>{/if}{/if}
{/snippet}

{#if error}<ErrorState {error} retry={load} />
{:else if !rows}<Skeleton card rows={8} />
{:else if own}
  <section class="card stack" class:az-beside={!!open} use:enter>
    <div class="az-bar"><span><b>{requests(new Set(base.map((r) => r.request)).size)}</b> · {lost(base.length)}{#if rows.some((r) => r.aktNew)}&nbsp;<span class="az-pill new">{t('отменено', 'bekor qilindi')}: {rows.filter((r) => r.aktNew).length}</span>{/if}</span><a class="btn grad az-end" href={'/api/ariza/akt.xlsx?' + new URLSearchParams({ view: 'akt', q: q.trim() })} download>{t('Экспорт в Excel', 'Excel ga eksport')}</a></div>
    {@render chips(MINE, base)}
    <div class="az-bar">{@render search()}</div>
    {#if msg}<p class="alert" role="alert">{msg}</p>{/if}
    <WideScroll><table class="table az-parts"><thead><tr><th>{t('Заявка', 'Ariza')}</th><th>{t('Бренд', 'Brend')}</th><th>{t('Техника', 'Texnika')}</th><th>{t('Модель', 'Model')}</th><th>{t('Запчасть', 'Zapchast')}</th><th class="n">{t('Кол-во', 'Soni')}</th><th>{t('Фото', 'Rasm')}</th><th>{t('Статус и причина', 'Holat va sabab')}</th><th>{t('Статус АКТа', 'Status')}</th></tr></thead>
      <tbody>{#each groups as g (g[0].request)}{#each g as r, i (r.id)}<tr class:az-fresh={r.aktNew} class:az-rep={i > 0} class:az-more={i < g.length - 1}>
        <td><div><Copy text={r.request} /><span class="az-sub">{r.filial}</span></div></td><td><div>{r.brand}</div></td><td><div>{r.product}</div></td><td><div>{r.model}</div></td>
        {@render nameCells(r)}
        <td><div>{#if !isManager() || ['accepted', 'ready'].includes(r.aktStatus)}{@render pill(r.status)}{:else}<select class="az-st s-{r.status}" value={r.status} disabled={busy} aria-label={`${t('Статус, заявка', 'Holat, ariza')} ${r.request}`} onchange={(e) => change(e, r)}>{#each CHOICES as c (c)}<option value={c}>{partStatus(c)}</option>{/each}</select>{/if}<span class="az-sub">{since(r)}</span>{#if r.reason}<span class="az-sub az-late">{r.reason}</span>{/if}</div></td>
        <td><div><span class="az-pill az-st s-{r.aktStatus}">{r.aktStatus ? aktStatus(r.aktStatus) : t('Ожидается', 'Kutilmoqda')}</span>{@render aktWho(r)}{#if isManager() && r.aktStatus === 'cancelled'}<button class="btn sm grad mt-2" onclick={() => openRow(r)}>{t('Изменить', 'Tahrirlash')}</button>{/if}</div></td>
      </tr>{/each}{:else}<tr><td colspan="9" class="muted">{rows.length && !base.length ? t('Заявка с таким номером не найдена', 'Bunday raqamli ariza topilmadi') : rows.length ? t('С таким статусом запчастей нет', 'Bu statusda zapchast yo‘q') : t('В АКТе пока пусто: сюда попадают запчасти со статусом «Не найдена»', 'AKTda hozircha hech narsa yo‘q: zapchast holati «Topilmadi» tanlansa, shu yerga tushadi')}</td></tr>{/each}</tbody></table></WideScroll>
  </section>
{:else}
  <section class="card stack" use:enter>
    <div class="az-bar">
      <label class="row">{t('С', 'Dan')}&nbsp;<input class="az-date" type="date" data-range="from" data-past bind:value={from} max={to || undefined} onchange={load} /></label><label class="row">{t('По', 'Gacha')}&nbsp;<input class="az-date" type="date" data-range="to" data-past bind:value={to} min={from || undefined} onchange={load} /></label>
      <select bind:value={region} aria-label={t('Регион', 'Hudud')}><option value="">{t('Все регионы', 'Barcha hududlar')}</option>{#each names('region_id', regionName) as [id, n] (id)}<option value={id}>{n}</option>{/each}</select>
      <select bind:value={brand} aria-label={t('Бренд', 'Brend')}><option value="">{t('Все бренды', 'Barcha brendlar')}</option>{#each names('brand_id', (r) => r.brand) as [id, n] (id)}<option value={id}>{n}</option>{/each}</select>
      <select bind:value={product} aria-label={t('Техника', 'Texnika')}><option value="">{t('Вся техника', 'Barcha texnikalar')}</option>{#each names('product', (r) => r.product) as [id, n] (id)}<option value={id}>{n}</option>{/each}</select>
      {#if view === 'rest'}<select bind:value={kind} onchange={load} aria-label={t('Тип', 'Turi')}><option value="">{t('Запчасти и прошивки', 'Zapchast va proshivka')}</option><option value="part">{t('Только запчасти', 'Faqat zapchast')}</option><option value="firmware">{t('Только прошивки', 'Faqat proshivka')}</option></select>{/if}
      <a class="btn grad" href={excel} download>{t('Экспорт в Excel', 'Excel ga eksport')}</a>
    </div>
    {@render chips(MARKS, base)}
    <div class="az-bar">{@render search()}</div>
    <p>{#if view === 'rest'}<b>{many(list.length, 'строка', 'строки', 'строк', 'ta qator')}</b>{:else}<b>{requests(new Set(list.map((r) => r.request)).size)}</b> · {lost(list.length)} · {units} {t('шт.', 'dona')}{/if}{#if rows.length >= 5000}&nbsp;· <span class="az-late">{t('показывается не более 5000', '5000 tadan ko‘pi ko‘rsatilmaydi')}</span>{/if}</p>
    {#if admin && chosen.length}<div class="az-bar az-bulk" role="toolbar" aria-label={t('Действия с выбранными', 'Tanlanganlar bilan amallar')}><b>{t(`Выбрано: ${chosen.length}`, `${chosen.length} ta belgilandi:`)}</b>
      {#each AKT_SET as s (s)}<button class="btn sm" disabled={busy} onclick={() => set(s)}>{aktStatus(s)}</button>{/each}<button class="btn sm" disabled={busy} onclick={() => set('')}>{t('Снять отметку', 'Belgini olib tashlash')}</button></div>{/if}
    {#if msg}<p class="alert" role="alert">{msg}</p>{/if}
    <WideScroll><table class="table az-parts">
      <thead><tr>{#if admin}<th><input type="checkbox" aria-label={t('Выбрать все', 'Hammasini belgilash')} checked={!!list.length && chosen.length === list.length} onchange={(e) => (picked = e.currentTarget.checked ? list.map((r) => r.id) : [])} /></th>{/if}<th>{t('Дата', 'Sana')}</th><th>{t('Заявка', 'Ariza')}</th><th>{t('Регион', 'Hudud')}</th><th class="az-wide">{t('Менеджер', 'Menejer')}</th><th>{t('Бренд', 'Brend')}</th><th>{t('Техника', 'Texnika')}</th><th class="az-wide">{t('Модель', 'Model')}</th><th>{t('Запчасть', 'Zapchast')}</th><th class="n">{t('Кол-во', 'Soni')}</th><th>{t('Фото', 'Rasm')}</th>{#if view === 'rest'}<th>{t('Статус', 'Holat')}</th>{:else}<th>{t('Причина', 'Sabab')}</th><th>{t('Статус', 'Status')}</th>{/if}</tr></thead>
      <tbody>{#each list.slice(0, shown) as r (r.id)}<tr>
        {#if admin}<td><input type="checkbox" aria-label={`${t('Выбрать', 'Belgilash')} ${r.request} ${r.name}`} checked={picked.includes(r.id)} onchange={() => flip(r.id)} /></td>{/if}
        <td class="az-nowrap">{dmy(r.day)}</td><td><Copy text={r.request} /></td><td><div>{regionName(r)}<span class="az-sub az-under">{r.manager}</span></div></td><td class="az-wide">{r.manager}</td><td>{r.brand}</td><td><div>{r.product}<span class="az-sub az-under">{r.model}</span></div></td><td class="az-wide">{r.model}</td>
        {@render nameCells(r)}
        {#if view === 'rest'}<td><div>{#if r.kind === 'firmware'}<span class="muted">—</span>{:else}{@render pill(r.status)}<span class="az-sub">{since(r)}</span>{#if r.reason}<span class="az-sub az-late">{r.reason}</span>{/if}{/if}</div></td>
        {:else}<td><div>{r.reason}<span class="az-sub">{since(r)}</span></div></td>
          <td><div>{#if admin}<select class="az-st s-{r.aktStatus}" value={r.aktStatus} disabled={busy} aria-label={`${t('Статус, заявка', 'Status, ariza')} ${r.request}`} onchange={(e) => setOne(e, r)}><option value="">—</option>{#each AKT_SET as s (s)}<option value={s}>{aktStatus(s)}</option>{/each}</select>{:else if r.aktStatus}<span class="az-pill az-st s-{r.aktStatus}">{aktStatus(r.aktStatus)}</span>{:else}<span class="muted">—</span>{/if}{@render aktWho(r)}</div></td>{/if}
      </tr>{:else}<tr><td colspan="13" class="muted">{t('Ничего не найдено', 'Hech narsa topilmadi')}</td></tr>{/each}</tbody>
    </table></WideScroll>
    {#if list.length > shown}<div><button class="btn" onclick={() => (shown += 100)}>{t('Показать ещё', 'Yana ko‘rsatish')} ({list.length - shown})</button></div>{/if}
  </section>
{/if}

{#if open}{#key open.id}<Parts request={open} onclose={(saved) => { open = null; if (saved) load(); }} />{/key}{/if}
{#if card}{#key card}<Details id={card} onclose={() => { card = ''; q = ''; }} />{/key}{/if}
