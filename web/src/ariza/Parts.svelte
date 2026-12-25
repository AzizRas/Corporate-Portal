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
  import Icon from '../components/Icon.svelte';
  import Shots from './Shots.svelte';
  import { CHOICES, aktStatus, dmy, errText, isManager, partStatus, partTitle, photoUrl, regionName, st, t, toJpeg, toast, viewOnly } from './core.svelte';

  interface Shot { id: number | null; url: string; blob?: Blob }
  interface Item { key: number; id?: number; kind: 'part' | 'firmware'; name: string; qty: number; note: string; url: string; status: string; reason: string; aktStatus: string; aktReason: string; createdBy?: string; createdAt?: string; day?: string; next: string; why: string; photos: Shot[]; gone: number[] }
  let { request, onclose }: { request: any; onclose: (saved: boolean) => void } = $props();

  const MAX = 6;
  const edit = $derived(isManager());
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
  const WHY = (status: string) => (status === 'cancelled' ? t('Почему отменено?', 'Nega bekor qilindi?') : t('Причина: нет на складе, снято с производства…', 'Sababi: omborda yo‘q, ishlab chiqarilmaydi…'));
  const step = (i: Item, n: number) => (i.qty = Math.min(999, Math.max(1, (Number(i.qty) || 1) + n)));
  function dropPhoto(i: Item, p: Shot) { if (p.id) i.gone.push(p.id); i.photos = i.photos.filter((x) => x !== p); }

  async function save() {
    if (viewOnly()) return;
    msg = '';
    const list = items!, mine = list.filter((i) => i.kind === 'part' && !locked(i));
    if (mine.some((i) => !i.name.trim())) { msg = t('Введите название запчасти', 'Zapchast nomini yozing'); return; }
    if (mine.some((i) => !CHOICES.includes(i.status))) { msg = t('Выберите статус: «Не найдена» или «Отмена»', 'Holatni tanlang: Topilmadi yoki Bekor'); return; }
    if (mine.some((i) => !i.reason.trim()) || list.some((i) => i.next && !i.why.trim())) { msg = t('Укажите причину', 'Sababini yozing'); return; }
    const toAkt = sends, stuck = list.some((i) => i.aktStatus === 'cancelled') && snap() === was;
    busy = true;
    try {
      const { ids } = await api.put(`/api/ariza/requests/${request.id}/parts`, { items: list.map((i) => ({ ...(i.id ? { id: i.id } : {}), kind: i.kind, name: i.name || (i.kind === 'firmware' ? 'Прошивка' : ''), qty: Number(i.qty), note: i.note, url: i.url, status: i.status, reason: i.reason })) });
      saved = true;
      list.forEach((i, n) => { i.id = ids[n]; });   // повтор после сбоя фото не создаст строки второй раз
      for (const i of list) {
        for (const id of [...i.gone]) { await api.del(`/api/ariza/photos/${id}`); i.gone = i.gone.filter((x) => x !== id); }
        for (const p of i.kind === 'firmware' ? [] : i.photos.filter((x) => x.blob)) { const fd = new FormData(); fd.append('file', p.blob!, 'photo.jpg'); p.id = (await api.upload(`/api/ariza/parts/${i.id}/photos`, fd)).id; p.blob = undefined; }
      }
      for (const i of list) if (i.next) { await api.put(`/api/ariza/parts/${i.id}`, { status: i.next, reason: i.why }); i.status = i.next; i.next = ''; }
      toast(stuck ? t('Изменений нет, строка осталась отменённой', 'O‘zgarish yo‘q, qator bekor holatida qoldi') : toAkt ? t('Сохранено и отправлено в АКТ', 'Saqlandi, AKTga yuborildi') : t('Запчасть сохранена', 'Zapchast saqlandi'));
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
{#snippet title()}{t('Заявка', 'Ariza')} <Copy text={request.id} />{#if request.p0}&nbsp;<span class="az-pill p0">P0</span>{/if}{#if isManager()}{#if request.written}&nbsp;<span class="az-pill">Списание</span>{:else if request.late > 0}&nbsp;<span class="az-pill bad">{request.late} {t('дн.', 'kun')}</span>{:else}&nbsp;<span class="az-pill good">{t('В срок', 'Muddatida')}</span>{/if}{:else}&nbsp;<span class="az-pill">{request.status}</span>{/if}{/snippet}
{#snippet kv(name: string, value: string)}{#if value}<div><dt>{name}</dt><dd>{value}</dd></div>{/if}{/snippet}
{#snippet picks(value: string, set: (c: string) => void)}<div class="row wrap" role="radiogroup" aria-label={t('Статус', 'Holat')}><span class="muted">{t('Статус', 'Holat')}</span>{#each CHOICES as c (c)}<button type="button" class="chip" class:on={value === c} role="radio" aria-checked={value === c} onclick={() => set(c)}>{partStatus(c)}</button>{/each}</div>{/snippet}

{#snippet view()}
  <div class="stack">
    <p class="muted">{[request.brand, request.product, request.model].filter(Boolean).join(' · ')} — {request.filial}, {regionName(request)}</p>
    {#if request.description}<p class="az-quote">{request.description}</p>{/if}
    {#if !items && !msg}<Skeleton rows={3} />{/if}
    {#each items ?? [] as i (i.key)}
      <div class="az-part">
        <div class="row wrap"><b>{partTitle(i)}</b>{#if i.kind === 'part'}<span class="az-pill az-st s-{i.status}">{partStatus(i.status)}</span>{/if}{#if i.aktStatus}<span class="az-pill az-st s-{i.aktStatus}">{t('АКТ', 'AKT')}: {aktStatus(i.aktStatus)}</span>{/if}</div>
        {#if i.reason}<p>{i.reason}</p>{/if}
        {#if i.aktStatus === 'cancelled'}<p class="alert"><b>{t('Отменено админом:', 'Admin bekor qildi:')}</b> {i.aktReason}</p>{/if}
        {#if i.note}<p class="muted">{i.note}</p>{/if}
        {@render link(i)}
        {#if i.photos.length}<Shots urls={i.photos.map((p) => p.url)} />{/if}
        {#if i.createdBy}<span class="az-sub">{i.createdBy}{#if i.day}{' · '}{dmy(i.day)}{:else if i.createdAt}{' · '}{fmtDay(i.createdAt)}{/if}</span>{/if}
      </div>
    {:else}{#if items}<p class="muted">{t('Запчасти не добавлены.', 'Zapchast kiritilmagan.')}</p>{/if}{/each}
    {#if msg}<p class="alert" role="alert">{msg}</p>{/if}
  </div>
{/snippet}
{#snippet link(i: Item)}{#if /^https?:\/\//.test(i.url)}<p class="row wrap"><Copy text={i.url} label={t('⧉ Копировать для мастера', '⧉ Ustaga nusxalash')} title={i.url} /><a class="btn sm" href={i.url} target="_blank" rel="noopener noreferrer">{t('Открыть', 'Ochish')}</a></p>{/if}{/snippet}

{#snippet form()}
  <div class="stack">
    <dl class="az-kv">{@render kv(t('Техника', 'Texnika'), request.product)}{@render kv(t('Бренд и модель', 'Brend va model'), [request.brand, request.model].filter(Boolean).join(' · '))}{@render kv(t('Филиал', 'Filial'), request.filial)}{@render kv(t('Статус', 'Status'), request.status)}{@render kv(t('Описание', 'Tavsif'), request.description)}</dl>
    <h3>{t('Запчасти', 'Zapchast')}</h3>
    {#if !items && !msg}<Skeleton rows={3} />{/if}
    {#each items ?? [] as i, n (i.key)}
      {@const ro = !edit || locked(i)}
      <div class="az-prow" class:drop={over === i.key} data-item={i.key} role="group" aria-label={`${t('Запчасть', 'Zapchast')} ${n + 1}`} ondragover={(e) => { if (!ro) { e.preventDefault(); over = i.key; } }} ondragleave={() => (over = 0)} ondrop={(e) => { if (!ro) drop(e, i); }}>
        <div class="row wrap">{#if items!.length > 1}<span class="az-n" aria-hidden="true">{n + 1}</span>{/if}
          {#if i.id}<b>{i.kind === 'firmware' ? t('Прошивка', 'Proshivka') : t('Запчасть', 'Zapchast')}</b>
          {:else}<span class="az-kinds" role="group" aria-label={t('Тип', 'Turi')}><button type="button" class="chip" class:on={i.kind === 'part'} aria-pressed={i.kind === 'part'} onclick={() => (i.kind = 'part')}>{t('Запчасть', 'Zapchast')}</button><button type="button" class="chip" class:on={i.kind === 'firmware'} aria-pressed={i.kind === 'firmware'} onclick={() => (i.kind = 'firmware')}>{t('Прошивка', 'Proshivka')}</button></span>{/if}
          {#if i.aktStatus}<span class="az-pill az-st s-{i.aktStatus}">{t('АКТ', 'AKT')}: {aktStatus(i.aktStatus)}</span>{/if}
          {#if ro}{#if i.kind === 'part'}<span class="az-pill az-st az-end s-{i.status}">{partStatus(i.status)}</span>{/if}{:else if items!.length > 1}<button type="button" class="az-link az-late az-end" onclick={() => (items = items!.filter((x) => x !== i))}>{t('Удалить', 'O‘chirish')}</button>{/if}</div>
        {#if i.kind === 'part'}
          <label class="f">{t('Название', 'Nomi')}<input bind:value={i.name} maxlength="80" list="az-names" readonly={ro} placeholder={t('Например: стекло экрана', 'Masalan: ekran oynasi')} /></label>
          <div class="f"><span>{t('Кол-во', 'Soni')}</span><div class="az-step">{#if !ro}<button type="button" onclick={() => step(i, -1)} aria-label={t('Уменьшить', 'Kamaytirish')}>−</button>{/if}<input type="number" min="1" max="999" readonly={ro} bind:value={i.qty} aria-label={t('Кол-во', 'Soni')} />{#if !ro}<button type="button" onclick={() => step(i, 1)} aria-label={t('Увеличить', 'Ko‘paytirish')}>+</button>{/if}</div></div>
        {:else}
          <label class="f">{t('Ссылка на прошивку', 'Proshivka havolasi')}<input bind:value={i.url} maxlength="500" inputmode="url" autocomplete="off" readonly={ro} placeholder={t('Ссылка Telegram или Drive (необязательно)', 'Telegram yoki Drive havolasi (ixtiyoriy)')} /></label>
          {@render link(i)}
          <label class="f">{t('Комментарий', 'Izoh')}<input bind:value={i.note} maxlength="200" readonly={ro} placeholder={t('Необязательно: плата, код панели, проблема…', 'Ixtiyoriy: plata, panel kodi, muammo…')} /></label>
        {/if}
        {#if i.aktStatus === 'cancelled'}<p class="alert"><b>{t('Отменено админом:', 'Admin bekor qildi:')}</b> {i.aktReason}</p>{/if}
        {#if i.kind === 'part'}
          {#if !ro}{@render picks(i.status, (c) => (i.status = c))}
            {#if CHOICES.includes(i.status)}<label class="f">{t('Причина', 'Sabab')}<input bind:value={i.reason} maxlength="200" placeholder={WHY(i.status)} /></label>{/if}
          {:else}{#if i.reason}<p class="muted">{i.reason}</p>{/if}
            {#if legacy(i)}{@render picks(i.next, (c) => (i.next = i.next === c ? '' : c))}{#if i.next}<label class="f">{t('Причина', 'Sabab')}<input bind:value={i.why} maxlength="200" placeholder={WHY(i.next)} /></label>{/if}{/if}{/if}
          {#if ro}{#if i.photos.length}<Shots urls={i.photos.map((p) => p.url)} />{/if}
          {:else}<div class="az-photos">{#each i.photos as p (p.url)}<span class="az-shot"><Shots urls={[p.url]} /><button type="button" aria-label={t('Убрать фото', 'Rasmni olib tashlash')} onclick={() => dropPhoto(i, p)}>×</button></span>{/each}
            {#if !i.photos.length}<span class="muted small">{t('Фото: перетащите или Ctrl+V', 'Rasm: sudrab tashlang yoki Ctrl+V')}</span>{/if}
            <label class="btn sm az-pick" class:off={i.photos.length >= MAX}><Icon name="image" inline />{t('Выбрать фото', 'Rasm tanlash')} <small>{i.photos.length}/{MAX}</small><input type="file" accept="image/*" multiple class="sr" disabled={i.photos.length >= MAX} onchange={(e) => { const el = e.currentTarget; void addPhotos(i, el.files!).then(() => (el.value = '')); }} /></label></div>{/if}
        {/if}
      </div>
    {:else}{#if items}<p class="muted">{t('Запчасти не добавлены.', 'Zapchast kiritilmagan.')}</p>{/if}{/each}
    <datalist id="az-names">{#each names as n (n)}<option value={n}></option>{/each}</datalist>
    {#if edit && items}<p class="alert info small">{t('Ссылка на фото открывается без входа: на фото и в причине не должно быть имени и телефона клиента.', 'Rasm havolasi loginsiz ochiladi: rasmda va sababda mijoz ismi hamda telefon raqami bo‘lmasin.')}</p>{/if}
    {#if msg}<p class="alert" role="alert">{msg}</p>{/if}
    {#if edit && items}<div class="az-foot">
      {#if inAkt}<span class="muted small">{t('Не найдено: новые запчасти не добавляются', 'Topilmadi: yangi zapchast qo‘shilmaydi')}</span>{:else}<button type="button" class="btn" onclick={() => add('part')}>{t('+ Добавить ещё', '+ Yana qo‘shish')}</button>{/if}
      <button class="btn grad" disabled={busy} onclick={save}>{busy ? t('Сохраняем…', 'Saqlanmoqda…') : sends ? t('Сохранить и отправить в АКТ', 'Saqlash va AKTga yuborish') : t('Сохранить', 'Saqlash')}</button></div>{/if}
  </div>
{/snippet}
{#if isManager()}<Panel dock {title} onclose={close}>{@render form()}</Panel>
{:else}<Modal wide onclose={close}><div class="row wrap mb-4"><h2 class="az-h">{@render title()}</h2><button class="btn sm az-end" onclick={close}>{t('Закрыть', 'Yopish')}</button></div>{@render view()}</Modal>{/if}

<style>
  .az-h { margin: 0; }
</style>
