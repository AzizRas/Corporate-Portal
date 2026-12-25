<script lang="ts">
  // Запчасти заявки. Менеджер региона вводит и правит, остальные смотрят. Принятые администратором строки закрыты для правки.
  import { onDestroy } from 'svelte';
  import { api } from '../lib/api';
  import { fmtDay } from '../lib/format';
  import { confirmBox } from '../lib/dialog.svelte';
  import Modal from '../components/Modal.svelte';
  import Panel from './Panel.svelte';
  import Skeleton from '../components/Skeleton.svelte';
  import Copy from './Copy.svelte';
  import { CHOICES, aktStatus, dmy, errText, isManager, partStatus, partTitle, photoUrl, regionName, st, t, toJpeg } from './core.svelte';

  interface Shot { id: number | null; url: string; blob?: Blob }
  interface Item { key: number; id?: number; kind: 'part' | 'firmware'; name: string; qty: number; note: string; url: string; status: string; reason: string; aktStatus: string; aktReason: string; createdBy?: string; createdAt?: string; day?: string; next: string; why: string; photos: Shot[]; gone: number[] }
  let { request, onclose }: { request: any; onclose: (saved: boolean) => void } = $props();

  const MAX = 6;
  const edit = $derived(isManager() && !st.cur!.readOnly);
  let items: Item[] | null = $state(null), names: string[] = $state([]), msg = $state(''), busy = $state(false), saved = false, was = '', seq = 0;
  const locked = (i: Item) => !!i.id && (!['asked', ...CHOICES].includes(i.status) || ['accepted', 'ready'].includes(i.aktStatus));
  // строка со старым статусом (заказана, пришла…): её не правят, но можно перевести в «Не найдена» или «Отмена»
  const legacy = (i: Item) => edit && !!i.id && i.kind === 'part' && !['asked', ...CHOICES].includes(i.status) && !['accepted', 'ready'].includes(i.aktStatus);
  // запчасть не найдена — заявка в АКТе: новые строки добавлять нельзя (то же правило на сервере)
  const inAkt = $derived(!!items?.some((i) => (i.status === 'notfound' && i.kind === 'part') || i.next === 'notfound'));
  const sends = $derived(!!items?.some((i) => i.next === 'notfound' || (i.kind === 'part' && i.status === 'notfound' && before.get(i.id ?? 0) !== 'notfound')));
  const before = new Map<number, string>();
  const snap = () => JSON.stringify(items?.map((i) => [i.id, i.kind, i.name, i.qty, i.note, i.url, i.status, i.reason, i.next, i.why, i.gone, i.photos.map((p) => p.url)]));
  const blobs = new Set<string>();
  onDestroy(() => blobs.forEach((u) => URL.revokeObjectURL(u)));

  async function load() {
    try {
      // супервайзеру и бренд-менеджеру хватает того, что пришло со списком
      const rows = ['admin', 'senior', 'manager'].includes(st.cur!.role) ? (await api.get(`/api/ariza/requests/${request.id}/parts`)).rows : request.items.map((i: any) => ({ ...i, photos: i.photos.map((file: string) => ({ id: null, file })) }));
      items = rows.map((r: any) => ({ ...r, key: ++seq, aktStatus: r.aktStatus ?? '', aktReason: r.aktReason ?? '', next: '', why: '', gone: [], photos: r.photos.map((p: any) => ({ id: p.id, url: photoUrl(p.file) })) }));
      for (const r of rows) if (r.id) before.set(r.id, r.status);
      if (edit && !items!.length) add('part');
      was = snap()!;
    } catch (e) { msg = errText(e); }
  }
  load();
  if (isManager()) api.get('/api/ariza/part-names').then((r) => (names = r.names)).catch(() => {});

  function add(kind: 'part' | 'firmware') { items!.push({ key: ++seq, kind, name: '', qty: 1, note: '', url: '', status: '', reason: '', aktStatus: '', aktReason: '', next: '', why: '', photos: [], gone: [] }); }
  // вставка из буфера: строка, где стоит курсор, иначе последняя, которую можно править
  function paste(e: ClipboardEvent) {
    const files = [...(e.clipboardData?.files ?? [])].filter((f) => f.type.startsWith('image/'));
    if (!edit || !items || !files.length) return;
    e.preventDefault();
    const free = items.filter((i) => i.kind === 'part' && !locked(i)), key = (document.activeElement?.closest('[data-item]') as HTMLElement | null)?.dataset.item, to = free.find((i) => String(i.key) === key) ?? free[free.length - 1];
    if (to) void addPhotos(to, files); else msg = t('Нет запчасти, к которой можно добавить фото', 'Rasm qo‘shish mumkin bo‘lgan zapchast yo‘q');
  }
  let over = $state(0);
  function drop(e: DragEvent, i: Item) { e.preventDefault(); over = 0; const files = [...(e.dataTransfer?.files ?? [])].filter((f) => f.type.startsWith('image/')); if (files.length) void addPhotos(i, files); else msg = t('Это не фото', 'Rasm fayli emas'); }
  async function addPhotos(i: Item, files: FileList | File[]) {
    msg = '';
    for (const f of [...files]) {
      if (i.photos.length >= MAX) { msg = t(`Не больше ${MAX} фото на запчасть`, `Bitta zapchastga ${MAX} tagacha rasm`); return; }
      try { const blob = await toJpeg(f), url = URL.createObjectURL(blob); blobs.add(url); i.photos.push({ id: null, url, blob }); } catch (e) { msg = (e as Error).message; }
    }
  }
  function dropPhoto(i: Item, p: Shot) { if (p.id) i.gone.push(p.id); i.photos = i.photos.filter((x) => x !== p); }

  async function save() {
    msg = '';
    if (items!.some((i) => i.next && !i.why.trim())) { msg = t('Укажите причину', 'Sababini yozing'); return; }
    busy = true;
    // пустая новая строка — не ошибка: её просто не отправляем
    const list = items!.filter((i) => i.id || i.kind === 'firmware' || i.name.trim() || i.note.trim() || i.status || i.photos.length);
    try {
      const { ids } = await api.put(`/api/ariza/requests/${request.id}/parts`, { items: list.map((i) => ({ ...(i.id ? { id: i.id } : {}), kind: i.kind, name: i.name || (i.kind === 'firmware' ? 'Прошивка' : ''), qty: Number(i.qty), note: i.note, url: i.url, status: i.status, reason: i.reason })) });
      saved = true;
      list.forEach((i, n) => { i.id = ids[n]; });   // повтор после сбоя фото не создаст строки второй раз
      for (const i of list) {
        for (const id of [...i.gone]) { await api.del(`/api/ariza/photos/${id}`); i.gone = i.gone.filter((x) => x !== id); }
        for (const p of i.photos.filter((x) => x.blob)) { const fd = new FormData(); fd.append('file', p.blob!, 'photo.jpg'); p.id = (await api.upload(`/api/ariza/parts/${i.id}/photos`, fd)).id; p.blob = undefined; }
      }
      for (const i of list) if (i.next) { await api.put(`/api/ariza/parts/${i.id}`, { status: i.next, reason: i.why }); i.status = i.next; i.next = ''; }
      onclose(true);
    } catch (e) { msg = (saved ? t('Запчасти сохранены, но не всё готово. ', 'Zapchastlar saqlandi, lekin hammasi emas. ') : '') + errText(e); } finally { busy = false; }
  }
  /** Можно ли уйти с этой заявки: несохранённые правки — только после подтверждения. */
  export async function leave(): Promise<boolean> {
    if (busy) return false;
    return !(edit && items && snap() !== was) || !!(await confirmBox(t('Закрыть без сохранения?', 'Saqlamasdan yopilsinmi?'), { ok: t('Закрыть', 'Yopish') }));
  }
  async function close() { if (await leave()) onclose(saved); }
</script>

<svelte:window onpaste={paste} />
{#snippet title()}{t('Заявка', 'Ariza')} <Copy text={request.id} />{#if request.p0}&nbsp;<span class="az-pill bad">P0</span>{/if}&nbsp;<span class="az-pill">{request.status}</span>{/snippet}
{#snippet body()}
  <div class="stack">
    <p class="muted">{[request.brand, request.product, request.model].filter(Boolean).join(' · ')} — {request.filial}, {regionName(request)}</p>
    {#if request.description}<p class="az-quote">{request.description}</p>{/if}

    {#if !items && !msg}<Skeleton rows={3} />{/if}
    {#each items ?? [] as i (i.key)}
      {@const ro = !edit || locked(i)}
      {@const drops = !ro && i.kind === 'part'}
      <div class="az-part" class:locked={ro} class:drop={over === i.key} data-item={i.key} role="group" ondragover={(e) => { if (drops) { e.preventDefault(); over = i.key; } }} ondragleave={() => (over = 0)} ondrop={(e) => { if (drops) drop(e, i); }}>
        <div class="row wrap"><b>{ro ? partTitle(i) : i.kind === 'firmware' ? t('Прошивка', 'Proshivka') : t('Запчасть', 'Zapchast')}</b>
          {#if i.aktStatus}<span class="az-pill" class:good={i.aktStatus !== 'cancelled'} class:bad={i.aktStatus === 'cancelled'}>{t('АКТ', 'AKT')}: {aktStatus(i.aktStatus)}</span>{/if}
          {#if !ro}<button class="btn sm danger az-end" onclick={() => (items = items!.filter((x) => x !== i))}>{t('Удалить', 'O‘chirish')}</button>{/if}</div>
        {#if i.aktStatus === 'cancelled'}<p class="alert">{t('Администратор отменил', 'Admin bekor qildi')}: {i.aktReason}</p>{/if}
        {#if ro}
          {#if i.kind === 'part'}<p>{partStatus(i.status)}{#if i.reason}{' — '}{i.reason}{/if}</p>{/if}
          {#if i.note}<p class="muted">{i.note}</p>{/if}
          {#if /^https?:\/\//.test(i.url)}<p class="row wrap"><a class="btn sm" href={i.url} target="_blank" rel="noopener noreferrer">{t('Открыть ссылку', 'Havolani ochish')}</a><Copy text={i.url} label={t('Скопировать ссылку', 'Havolani nusxalash')} title={i.url} /></p>{/if}
          {#if i.createdBy}<span class="az-sub">{i.createdBy}{#if i.day}{' · '}{dmy(i.day)}{:else if i.createdAt}{' · '}{fmtDay(i.createdAt)}{/if}</span>{/if}
          {#if legacy(i)}<div class="row wrap" role="radiogroup" aria-label={t('Новый статус', 'Yangi holat')}>{#each CHOICES as c (c)}<button type="button" class="chip" class:on={i.next === c} role="radio" aria-checked={i.next === c} onclick={() => (i.next = i.next === c ? '' : c)}>{partStatus(c)}</button>{/each}</div>
            {#if i.next}<label class="f">{t('Причина', 'Sabab')}<input bind:value={i.why} maxlength="200" /></label>{/if}{/if}
        {:else}
          <div class="az-fields">
            {#if i.kind === 'part'}
              <label class="f">{t('Название', 'Nomi')}<input bind:value={i.name} maxlength="80" list="az-names" placeholder={t('Например: экран', 'Masalan: ekran oynasi')} /></label>
              <label class="f">{t('Кол-во', 'Soni')}<input type="number" min="1" max="999" bind:value={i.qty} /></label>
              <div class="wide row wrap" role="radiogroup" aria-label={t('Статус', 'Holat')}>{#each CHOICES as c (c)}<button type="button" class="chip" class:on={i.status === c} role="radio" aria-checked={i.status === c} onclick={() => (i.status = c)}>{partStatus(c)}</button>{/each}</div>
              {#if i.status}<label class="f wide">{t('Причина', 'Sabab')}<input bind:value={i.reason} maxlength="200" placeholder={i.status === 'cancelled' ? t('Почему отменили?', 'Nega bekor qilindi?') : t('Нет на складе, не выпускается…', 'Omborda yo‘q, ishlab chiqarilmaydi…')} /></label>{/if}
            {:else}<label class="f wide">{t('Ссылка на прошивку (необязательно)', 'Proshivka havolasi (ixtiyoriy)')}<input bind:value={i.url} maxlength="500" inputmode="url" /></label>{#if /^https?:\/\//.test(i.url)}<p class="wide row wrap"><Copy text={i.url} label={t('Скопировать для мастера', 'Ustaga nusxalash')} title={i.url} /><a class="btn sm" href={i.url} target="_blank" rel="noopener noreferrer">{t('Открыть ссылку', 'Havolani ochish')}</a></p>{/if}{/if}
            <label class="f wide">{t('Комментарий (необязательно)', 'Izoh (ixtiyoriy)')}<input bind:value={i.note} maxlength="200" /></label>
          </div>
        {/if}
        {#if i.photos.length}<div class="az-shots">{#each i.photos as p (p.url)}<span class="az-shot"><a href={p.url} target="_blank" rel="noopener"><img src={p.url} alt={t('Фото запчасти', 'Zapchast rasmi')} loading="lazy" /></a>{#if !ro}<button type="button" aria-label={t('Убрать фото', 'Rasmni olib tashlash')} onclick={() => dropPhoto(i, p)}>×</button>{/if}</span>{/each}</div>{/if}
        {#if !ro && i.kind === 'part'}<label class="btn sm az-pick">{t('Добавить фото', 'Rasm qo‘shish')} · {i.photos.length}/{MAX}<input type="file" accept="image/*" multiple class="sr" disabled={i.photos.length >= MAX} onchange={(e) => { const el = e.currentTarget; void addPhotos(i, el.files!).then(() => (el.value = '')); }} /></label><span class="az-sub">{t('Можно перетащить фото или вставить через Ctrl+V', 'Rasmni sudrab tashlash yoki Ctrl+V bilan qo‘yish mumkin')}</span>{/if}
      </div>
    {:else}{#if items}<p class="muted">{t('Запчасти не добавлены.', 'Zapchast kiritilmagan.')}</p>{/if}{/each}
    <datalist id="az-names">{#each names as n (n)}<option value={n}></option>{/each}</datalist>

    {#if msg}<p class="alert" role="alert">{msg}</p>{/if}
    {#if edit && items}
      <p class="muted small">{t('Фото открывается по ссылке без входа: на фото и в причине не должно быть имени и телефона клиента.', 'Rasm havolasi loginsiz ochiladi: rasmda va sababda mijoz ismi hamda telefon raqami bo‘lmasin.')}</p>
      {#if inAkt}<p class="muted small">{t('Заявка в АКТе: можно править строки, но не добавлять новые.', 'Ariza AKTda: qatorlarni tuzatish mumkin, yangisini qo‘shib bo‘lmaydi.')}</p>{/if}
      <div class="row wrap">
        {#if !inAkt}<button class="btn" onclick={() => add('part')}>{t('+ Запчасть', '+ Zapchast')}</button><button class="btn" onclick={() => add('firmware')}>{t('+ Прошивка', '+ Proshivka')}</button>{/if}
        <button class="btn grad az-end" disabled={busy} onclick={save}>{busy ? t('Сохраняем…', 'Saqlanmoqda…') : sends ? t('Сохранить и отправить в АКТ', 'Saqlash va AKTga yuborish') : t('Сохранить', 'Saqlash')}</button>
      </div>
    {/if}
  </div>
{/snippet}
{#if isManager()}<Panel dock {title} onclose={close}>{@render body()}</Panel>
{:else}<Modal wide onclose={close}><div class="row wrap mb-4"><h2 class="az-h">{@render title()}</h2><button class="btn sm az-end" onclick={close}>{t('Закрыть', 'Yopish')}</button></div>{@render body()}</Modal>{/if}

<style>
  .az-h { margin: 0; }
  .az-pick { align-self: flex-start; cursor: pointer; position: relative; }
</style>
