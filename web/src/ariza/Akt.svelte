<script lang="ts">
  // АКТ: запчасти со статусом «Не найдена» по открытым заявкам. Статус ставит администратор заявок, менеджер правит отменённые.
  import { api } from '../lib/api';
  import { promptBox } from '../lib/dialog.svelte';
  import { useLive } from '../lib/live.svelte';
  import { refreshAriza } from '../lib/notify.svelte';
  import ErrorState from '../components/ErrorState.svelte';
  import EmptyState from '../components/EmptyState.svelte';
  import Skeleton from '../components/Skeleton.svelte';
  import Copy from './Copy.svelte';
  import Parts from './Parts.svelte';
  import { CHOICES, aktStatus, dmy, errText, isManager, partStatus, partTitle, photoUrl, regionName, role, st, t } from './core.svelte';

  let rows: any[] | null = $state(null), error: unknown = $state(null), msg = $state(''), busy = $state(false);
  let q = $state(''), region = $state(''), brand = $state(''), mark = $state(''), view = $state('akt'), from = $state(''), to = $state(''), product = $state(''), kind = $state(''), picked: number[] = $state([]), open: any = $state(null), shown = $state(100);
  const params = () => ({ view, from, to, kind: view === 'rest' ? kind : '' });
  let seq = 0;
  const load = () => { const n = ++seq; return api.get('/api/ariza/akt?' + new URLSearchParams(params())).then((r) => { if (n !== seq) return; rows = r.rows; error = null; const ids = new Set(r.rows.map((x: any) => x.id)); picked = picked.filter((id) => ids.has(id)); }).catch((e) => { if (n !== seq) return; if (!rows) error = e; else msg = errText(e); }); };
  const show = (v: string) => { if (view === v) return; view = v; mark = product = kind = ''; picked = []; rows = null; void load(); };
  // подсветка новых отмен остаётся до следующего открытия страницы, а счётчик в меню гаснет сразу
  load().then(() => { if (isManager() && rows?.some((r) => r.aktNew)) api.post('/api/ariza/akt/seen').then(refreshAriza).catch(() => {}); });
  useLive('ariza', (ev) => { if (ev.type !== 'eta') void load(); });

  const admin = $derived(role() === 'admin' && !st.cur!.readOnly && view === 'akt'), chief = $derived(['admin', 'senior'].includes(role()));
  /** АКТ фильтруется по отметке администратора, отчёт — по статусу запчасти. */
  const marked = (r: any, k: string) => (view === 'rest' ? r.kind === 'part' && r.status === k : k === 'none' ? !r.aktStatus : r.aktStatus === k);
  const todo = (r: any) => Number(isManager() && r.aktStatus === 'cancelled');
  const list = $derived((rows ?? []).filter((r) => (!region || String(r.region_id) === region) && (!brand || String(r.brand_id) === brand) && (!product || r.product === product) && (!mark || marked(r, mark))
    && (!q.trim() || [r.request, r.name, r.model].some((x) => x.toLowerCase().includes(q.trim().toLowerCase())))).sort((a, b) => todo(b) - todo(a)));
  const units = $derived(list.filter((r) => r.kind === 'part' && r.status !== 'cancelled').reduce((n, r) => n + r.qty, 0));
  const since = (r: any) => `${dmy(r.statusDay)}${['given', 'cancelled'].includes(r.status) ? '' : ` · ${r.statusDays ? t(`${r.statusDays} дн.`, `${r.statusDays} kundan beri`) : t('сегодня', 'bugundan')}`}`;
  const names = (key: string, label: (r: any) => string) => [...new Map((rows ?? []).map((r) => [String(r[key]), label(r)]))].sort((a, b) => a[1].localeCompare(b[1]));
  const MARKS = $derived(view === 'rest' ? ['asked', 'ordered', 'arrived', 'given', 'cancelled'].filter((s) => CHOICES.includes(s) || (rows ?? []).some((r) => marked(r, s))).map((s) => [s, partStatus(s)]) : [['none', t('Без статуса', 'Belgilanmagan')], ...['accepted', 'ready', 'cancelled'].map((s) => [s, aktStatus(s)])]);
  // отмечать и менять можно только то, что сейчас видно на экране
  const chosen = $derived(list.filter((r) => picked.includes(r.id)));
  const excel = $derived('/api/ariza/akt.xlsx?' + new URLSearchParams({ ...params(), region, brand, product, ...(view === 'rest' ? { status: mark } : { mark }) }));
  const flip = (id: number) => (picked = picked.includes(id) ? picked.filter((x) => x !== id) : [...picked, id]);
  async function set(status: string, ids = chosen.map((r) => r.id)) {
    const reason = status === 'cancelled' ? await promptBox(t(`Причина отмены (запчастей: ${ids.length})`, `Bekor qilish sababi (${ids.length} ta zapchast)`), { ok: t('Отменить запчасти', 'Bekor qilish') }) : '';
    if (reason === null) return;
    busy = true; msg = '';
    try { await api.put('/api/ariza/akt', { ids, status, reason }); picked = []; await load(); } catch (e) { msg = errText(e); } finally { busy = false; }
  }
  // отказались от причины или сервер не принял — список возвращается к прежнему значению
  async function setOne(e: Event, r: any) { const el = e.currentTarget as HTMLSelectElement; await set(el.value, [r.id]); el.value = (rows ?? []).find((x) => x.id === r.id)?.aktStatus ?? ''; }
  const openRow = (r: any) => (open = { id: r.request, status: r.request_status, brand: r.brand, product: r.product, model: r.model, filial: r.filial, region: r.region, region_id: r.region_id });
</script>

{#if error}<ErrorState {error} retry={load} />
{:else if !rows}<Skeleton card rows={8} />
{:else}
  {#if chief}<div class="tabs">{#each [['akt', t('АКТ: не найдены', 'AKT: topilmaganlar')], ['rest', t('Отчёт: остальные запчасти', 'Hisobot: qolgan zapchastlar')]] as [k, n] (k)}<button class:on={view === k} onclick={() => show(k)}>{n}</button>{/each}</div>{/if}
  <section class="card stack">
    <div class="az-bar"><span class="az-count">{list.length}</span><span class="muted">{t('заявок', 'ariza')}: {new Set(list.map((r) => r.request)).size} · {t('штук', 'dona')}: {units}</span>
      {#each MARKS as [k, n] (k)}<button class="chip" class:on={mark === k} aria-pressed={mark === k} onclick={() => (mark = mark === k ? '' : k)}>{n}&nbsp;· {rows.filter((r) => marked(r, k)).length}</button>{/each}
      <span class="row wrap az-end"><Copy text={[...new Set(list.map((r) => r.request))].join('\n')} label={t('Скопировать ID', 'ID larni nusxalash')} title={t('Номера всех заявок в списке', 'Ro‘yxatdagi hamma ariza raqamlari')} />{#if !q.trim()}<a class="btn sm" href={excel} download>Excel</a>{/if}</span></div>
    {#if rows.length >= 5000}<p class="alert">{t('Показаны последние 5000 строк. Сузьте даты.', 'Oxirgi 5000 qator ko‘rsatildi. Sanani toraytiring.')}</p>{/if}
    <div class="az-bar">
      <input type="search" bind:value={q} placeholder={t('Заявка, запчасть или модель', 'Ariza, zapchast yoki model')} aria-label={t('Поиск', 'Qidiruv')} />
      <select bind:value={region} aria-label={t('Регион', 'Hudud')}><option value="">{t('Все регионы', 'Barcha hududlar')}</option>{#each names('region_id', regionName) as [id, n] (id)}<option value={id}>{n}</option>{/each}</select>
      <select bind:value={brand} aria-label={t('Бренд', 'Brend')}><option value="">{t('Все бренды', 'Barcha brendlar')}</option>{#each names('brand_id', (r) => r.brand) as [id, n] (id)}<option value={id}>{n}</option>{/each}</select>
      <select bind:value={product} aria-label={t('Техника', 'Texnika')}><option value="">{t('Вся техника', 'Barcha texnikalar')}</option>{#each names('product', (r) => r.product) as [id, n] (id)}<option value={id}>{n}</option>{/each}</select>
      {#if view === 'rest'}<select bind:value={kind} onchange={load} aria-label={t('Тип', 'Turi')}><option value="">{t('Запчасти и прошивки', 'Zapchast va proshivka')}</option><option value="part">{t('Только запчасти', 'Faqat zapchast')}</option><option value="firmware">{t('Только прошивки', 'Faqat proshivka')}</option></select>{/if}
      {#if !isManager()}<label class="row">{t('С', 'Dan')}&nbsp;<input class="az-date" type="date" bind:value={from} max={to || undefined} onchange={load} /></label><label class="row">{t('По', 'Gacha')}&nbsp;<input class="az-date" type="date" bind:value={to} min={from || undefined} onchange={load} /></label>{/if}
    </div>
    {#if admin && chosen.length}<div class="az-bar" role="toolbar" aria-label={t('Действия с выбранными', 'Tanlanganlar bilan amallar')}><b>{t('Выбрано', 'Tanlandi')}: {chosen.length}</b>
      <button class="btn sm" disabled={busy} onclick={() => set('accepted')}>{aktStatus('accepted')}</button><button class="btn sm" disabled={busy} onclick={() => set('ready')}>{aktStatus('ready')}</button>
      <button class="btn sm danger" disabled={busy} onclick={() => set('cancelled')}>{t('Отменить…', 'Bekor qilish…')}</button><button class="btn sm" disabled={busy} onclick={() => set('')}>{t('Снять статус', 'Belgini olish')}</button></div>{/if}
    {#if msg}<p class="alert" role="alert">{msg}</p>{/if}
    {#if !list.length}<EmptyState title={view === 'rest' ? t('Записей нет', 'Yozuv yo‘q') : t('В АКТе пусто', 'AKT bo‘sh')} hint={view === 'rest' ? t('Измените фильтры или даты.', 'Filtr yoki sanani o‘zgartiring.') : t('Сюда попадают запчасти со статусом «Не найдена» по открытым заявкам.', 'Bu yerga ochiq arizalardagi «Topilmadi» holatidagi zapchastlar tushadi.')} />
    {:else}
      <div class="scroll-x"><table class="table az-table">
        <thead><tr>{#if admin}<th><input type="checkbox" aria-label={t('Выбрать все', 'Hammasini tanlash')} checked={chosen.length === list.length} onchange={(e) => (picked = e.currentTarget.checked ? list.map((r) => r.id) : [])} /></th>{/if}<th>{t('Заявка', 'Ariza')}</th><th>{t('Запчасть', 'Zapchast')}</th><th>{t('Техника', 'Texnika')}</th><th>{t('Филиал', 'Filial')}</th><th>{t('Фото', 'Rasm')}</th><th>{t('Статус', 'Holat')}</th></tr></thead>
        <tbody>{#each list.slice(0, shown) as r (r.id)}<tr>
          {#if admin}<td><input type="checkbox" aria-label={`${r.request} ${r.name}`} checked={picked.includes(r.id)} onchange={() => flip(r.id)} /></td>{/if}
          <td><div><Copy text={r.request} /><span class="az-sub">{dmy(r.day)}</span></div></td>
          <td><div><b>{partTitle(r)}</b><span class="az-sub">{[r.reason, r.note].filter(Boolean).join(' · ')}</span>{#if r.kind === 'part'}<span class="az-sub">{since(r)}</span>{/if}{#if /^https?:\/\//.test(r.url)}<span class="row wrap"><a class="btn sm" href={r.url} target="_blank" rel="noopener noreferrer">{t('Открыть ссылку', 'Havolani ochish')}</a><Copy text={r.url} label={t('Скопировать', 'Nusxalash')} title={r.url} /></span>{/if}</div></td>
          <td><div>{r.product}<span class="az-sub">{[r.brand, r.model].filter(Boolean).join(' · ')}</span></div></td>
          <td><div>{r.filial}<span class="az-sub">{regionName(r)}{#if !isManager()}{' · '}{r.manager}{/if}</span></div></td>
          <td>{#if r.photos.length}<span class="az-shots">{#each r.photos as f (f)}<a class="az-shot" href={photoUrl(f)} target="_blank" rel="noopener"><img src={photoUrl(f)} alt={t('Фото запчасти', 'Zapchast rasmi')} loading="lazy" /></a>{/each}</span>{:else}—{/if}</td>
          <td><div>{#if view === 'rest'}{#if r.kind === 'part'}<span class="az-pill">{partStatus(r.status)}</span>{:else}<span class="muted">—</span>{/if}
            {:else}{#if admin}<select value={r.aktStatus} disabled={busy} aria-label={`${t('Статус, заявка', 'Status, ariza')} ${r.request}`} onchange={(e) => setOne(e, r)}><option value="">—</option>{#each ['accepted', 'ready', 'cancelled'] as s (s)}<option value={s}>{aktStatus(s)}</option>{/each}</select>{:else if r.aktStatus}<span class="az-pill" class:good={r.aktStatus !== 'cancelled'} class:bad={r.aktStatus === 'cancelled'}>{aktStatus(r.aktStatus)}</span>{:else if r.aktReason}<span class="az-pill warn">{t('Исправлено', 'Tuzatildi')}</span>{:else}<span class="muted">{isManager() ? t('Ждём решения', 'Kutilmoqda') : '—'}</span>{/if}
            {#if admin && !r.aktStatus && r.aktReason}<span class="az-pill warn">{t('Исправлено', 'Tuzatildi')}</span>{/if}
            {#if r.aktStatus && r.aktBy}<span class="az-sub">{r.aktBy} · {dmy(r.aktDay)}</span>{/if}
            {#if r.aktReason}<span class="az-sub">{r.aktStatus ? '' : t('Раньше отменено: ', 'Oldin bekor qilingan: ')}{r.aktReason}</span>{/if}
            {#if isManager() && r.aktNew}<span class="az-pill bad">{t('Новое', 'Yangi')}</span>{/if}
            {#if isManager() && !['accepted', 'ready'].includes(r.aktStatus)}<button class="btn sm mt-2" onclick={() => openRow(r)}>{st.cur!.readOnly ? t('Открыть', 'Ochish') : t('Исправить', 'Tuzatish')}</button>{/if}{/if}</div></td>
        </tr>{/each}</tbody>
      </table></div>
      {#if list.length > shown}<div><button class="btn" onclick={() => (shown += 100)}>{t('Показать ещё', 'Yana ko‘rsatish')} · {list.length - shown}</button></div>{/if}
    {/if}
  </section>
{/if}

{#if open}{#key open.id}<Parts request={open} onclose={(saved) => { open = null; if (saved) load(); }} />{/key}{/if}
