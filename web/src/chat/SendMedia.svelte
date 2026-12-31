<script lang="ts">
  // Отправка вложений, как в Telegram: превью, «Группировать», «Отправить как файлы», подпись, «Добавить» / «Отмена» / «Отправить»;
  // сверху — на какое сообщение отвечаем; фото стоят так же, как встанут в ленте (album.ts);
  // у каждого вложения меню ⋮ — заменить, редактировать фото, скрыть под спойлер
  import { esc } from '../lib/esc';
  import { sand } from './spoiler-fx';
  import { tick } from 'svelte';
  import { wt } from '../lib/w18n';
  import { fitMenu } from '../lib/fit';
  import { menuLock } from '../lib/menu-lock';
  import { MI } from './media-icons';
  import Icon from '../components/Icon.svelte';
  import { albumRows } from './album';
  import ReplyBar from './ReplyBar.svelte';
  import EmojiPanel from './EmojiPanel.svelte';
  import ImageEditor from './ImageEditor.svelte';
  import { canEdit, isMedia, MAX_FILES, type Pending as P, type SendOpts } from './send-media';

  let { items, caption = '', busy = false, pct = 0, error = '', reply = null, onunreply, onremove, onpatch, onpaste, onadd, oncancel, onsend }: {
    items: P[]; caption?: string; busy?: boolean; pct?: number; error?: string;
    /** сообщение, на которое отвечаем */ reply?: any; onunreply?: () => void;
    onremove: (i: number) => void; onpatch: (i: number, p: Partial<P>) => void; onpaste?: (e: ClipboardEvent) => void; onadd: () => void; oncancel: () => void;
    onsend: (o: SendOpts) => void;
  } = $props();
  const isVid = (x: P) => /^video\//.test(x.file.type);
  let group = $state(true), asDoc = $state(false), cap = $state(''), capEl: HTMLTextAreaElement | undefined = $state();
  $effect.pre(() => { cap = caption; });
  $effect(() => { capEl?.focus(); });
  const media = $derived(items.filter(isMedia));
  const allMedia = $derived(media.length === items.length);
  const allImg = $derived(items.every((x) => /^image\//.test(x.file.type)));
  const title = $derived(allMedia && !asDoc
    ? (allImg ? wt(items.length === 1 ? 'ch_sm_photo_one' : 'ch_sm_photos', { n: items.length }) : wt('ch_sm_media', { n: items.length }))
    : wt('ch_sm_files', { n: items.length }));
  // видео — превью из первого кадра; у картинок уже есть адрес
  const vUrl = new Map<File, string>();
  const urlOf = (x: P) => x.url ?? (isVid(x) ? (vUrl.get(x.file) ?? (vUrl.set(x.file, URL.createObjectURL(x.file)), vUrl.get(x.file)!)) : null);
  $effect(() => () => { for (const u of vUrl.values()) URL.revokeObjectURL(u); });
  // размеры снимков узнаём при загрузке превью: по ним строится сетка
  let dims: Map<File, { w: number; h: number }> = $state.raw(new Map());
  const measure = (x: P, w: number, h: number) => { if (w && h) dims = new Map(dims).set(x.file, { w, h }); };
  const tiles = $derived(items.flatMap((x, i) => (isMedia(x) ? [{ x, i }] : [])));
  const rows = $derived(group ? albumRows(tiles.map((p) => dims.get(p.x.file) ?? {})) : tiles.flatMap((p, k) => albumRows([dims.get(p.x.file) ?? {}]).map((r) => ({ ...r, from: k }))));
  function unreply() { onunreply?.(); capEl?.focus(); }
  const size = (n: number) => (n < 1024 * 1024 ? `${Math.max(1, Math.round(n / 1024))} KB` : `${(n / 1024 / 1024).toFixed(1)} MB`);
  /* меню ⋮: i — вложение, -1 — всё окно */
  let menu: { i: number; x: number; y: number } | null = $state(null), editing: number | null = $state(null), emoji = $state(false);
  let swapIn: HTMLInputElement | undefined = $state(), swapAt = -1;
  const allSpoiled = $derived(media.length > 0 && media.every((x) => x.spoiler));
  function openMenu(e: MouseEvent, i: number) {
    const b = (e.currentTarget as HTMLElement).getBoundingClientRect();
    menu = { i, x: b.left, y: b.bottom + 4 };
  }
  // номер берём до закрытия: @const в разметке пересчитывается, как только menu стало null
  function act(fn: (i: number) => void) { const i = menu?.i ?? -1; menu = null; fn(i); }
  // ждём, пока меню уйдёт: menuLock гасит любые щелчки мимо открытого меню, и окно выбора файла не открылось бы
  function pickSwap(i: number) { swapAt = i; void tick().then(() => swapIn?.click()); }
  function swap() {
    const f = swapIn?.files?.[0];
    if (swapIn) swapIn.value = '';
    if (f && items[swapAt]) onpatch(swapAt, { file: f, src: undefined, edit: undefined });
  }
  function spoilAll() { const on = !allSpoiled; menu = null; items.forEach((x, i) => { if (isMedia(x)) onpatch(i, { spoiler: on }); }); }
  function applyEdit(file: File, edit: P['edit'] | null) {
    const i = editing, x = i === null ? undefined : items[i];
    endEdit();
    if (i !== null && x) onpatch(i, { file, src: edit ? x.src ?? x.file : undefined, edit: edit ?? undefined });
  }
  function endEdit() { editing = null; queueMicrotask(() => capEl?.focus()); }
  function addEmoji(e: string) {
    const a = capEl?.selectionStart ?? cap.length, b = capEl?.selectionEnd ?? cap.length;
    cap = cap.slice(0, a) + e + cap.slice(b);
    queueMicrotask(() => { capEl?.focus(); capEl?.setSelectionRange(a + e.length, a + e.length); });
  }
  const send = () => { if (!busy && items.length) onsend({ caption: cap.trim(), group, asDoc }); };
</script>

{#snippet acts(x: P, i: number, flat: boolean)}
  <span class="sm-acts" class:flat>
    <button type="button" aria-label={wt('ch_sm_more')} title={wt('ch_sm_more')} aria-haspopup="menu" disabled={busy} onclick={(e) => openMenu(e, i)}><Icon name="dots-v" inline /></button>
    <button type="button" aria-label={wt('ch_remove_file')} title={wt('ch_remove_file')} disabled={busy} onclick={() => onremove(i)}><Icon name="close" inline /></button>
  </span>
{/snippet}

<div class="sm-wrap" role="presentation" onclick={(e) => { if (e.target === e.currentTarget && !busy) oncancel(); }}>
  <div class="sm-box" use:esc={() => { if (!busy) oncancel(); }} role="dialog" aria-modal="true" aria-label={title}>
    <div class="sm-head"><h3>{title}</h3>
      {#if media.length && !asDoc}<button type="button" class="sm-dots" aria-label={wt('ch_more')} aria-haspopup="menu" disabled={busy} onclick={(e) => openMenu(e, -1)}><Icon name="dots-v" inline /></button>{/if}
    </div>
    {#if reply}<div class="sm-reply"><ReplyBar msg={reply} disabled={busy} onclose={unreply} /></div>{/if}
    <div class="sm-list">
      {#if !asDoc && media.length}
        <div class="sm-grid" class:one={media.length === 1} class:sep={!group}>
          {#each rows as row (row.from)}<div class="sm-row" style:aspect-ratio={media.length > 1 ? row.ratio : undefined}>
            {#each tiles.slice(row.from, row.from + row.ratios.length) as { x, i }, k (x)}
              <div class="sm-tile" style:flex="{row.ratios[k]} 1 0">
                <div class="sm-pic" class:spoil={x.spoiler} use:sand={!!x.spoiler}>{#if isVid(x)}<video src={urlOf(x)} muted preload="metadata" onloadedmetadata={(e) => measure(x, e.currentTarget.videoWidth, e.currentTarget.videoHeight)}></video>{:else}<img src={urlOf(x)} alt={x.file.name} onload={(e) => { const im = e.currentTarget as HTMLImageElement; measure(x, im.naturalWidth, im.naturalHeight); }} />{/if}</div>
                {#if isVid(x)}<span class="sm-play">▶</span>{/if}
                {#if canEdit(x)}<button type="button" class="sm-open" title={wt('ch_sm_edit')} aria-label={wt('ch_sm_edit')} disabled={busy} onclick={() => (editing = i)}></button>{/if}
                {@render acts(x, i, false)}
              </div>
            {/each}
          </div>{/each}
        </div>
      {/if}
      {#each items as x, i (x)}
        {#if asDoc || !isMedia(x)}
          <div class="sm-file">
            {#if x.url}<img src={x.url} alt="" />{:else}<span class="sm-fic"><Icon name="file" /></span>{/if}
            <span class="sm-fn"><b>{x.file.name}</b><small>{size(x.file.size)}</small></span>
            {@render acts(x, i, true)}
          </div>
        {/if}
      {/each}
    </div>
    <div class="sm-opts">
      {#if items.length > 1}<label><input type="checkbox" bind:checked={group} disabled={busy} />{wt('ch_sm_group')}</label>{/if}
      {#if media.length}<label><input type="checkbox" bind:checked={asDoc} disabled={busy} />{wt('ch_sm_as_doc')}</label>{/if}
    </div>
    <div class="sm-caprow">
    <label class="sm-cap"><span>{wt('ch_sm_caption')}</span>
      <textarea bind:this={capEl} bind:value={cap} rows="1" maxlength="4096" disabled={busy} {onpaste} onkeydown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send(); } }}></textarea>
    </label>
      <button type="button" class="sm-dots ch-emoji-btn" title={wt('ch_emoji')} aria-label={wt('ch_emoji')} aria-expanded={emoji} disabled={busy} onclick={() => (emoji = !emoji)}><Icon name="smile" inline /></button>
      {#if emoji}<EmojiPanel onemoji={addEmoji} onclose={() => (emoji = false)} />{/if}
    </div>
    {#if error}<p class="sm-err" role="alert">{error}</p>{/if}
    {#if busy}<div class="sm-prog" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100}><i style:width="{pct}%"></i></div>{/if}
    <div class="sm-foot">
      <button type="button" class="sm-b" disabled={busy || items.length >= MAX_FILES} onclick={onadd}>{wt('ch_sm_add')}</button>
      <span></span>
      <button type="button" class="sm-b" disabled={busy} onclick={oncancel}>{wt('ch_cancel')}</button>
      <button type="button" class="sm-b" disabled={busy || !items.length} onclick={send}>{wt('ch_send')}</button>
    </div>
  </div>
  <input bind:this={swapIn} type="file" hidden onchange={swap} />
  {#if menu}
    {@const x = items[menu.i]}
    <div class="sm-menu" role="menu" use:esc={() => (menu = null)} style:left="{menu.x}px" style:top="{menu.y}px" use:fitMenu use:menuLock={() => (menu = null)}>
      {#if x}
        <button type="button" role="menuitem" onclick={() => act(pickSwap)}><Icon d={MI.replace} inline />{wt('ch_sm_replace')}</button>
        {#if canEdit(x)}<button type="button" role="menuitem" onclick={() => act((k) => (editing = k))}><Icon d={MI.brush} inline />{wt('ch_sm_edit')}</button>{/if}
        {#if isMedia(x) && !asDoc}<button type="button" role="menuitem" onclick={() => act((k) => onpatch(k, { spoiler: !items[k].spoiler }))}><Icon d={MI.spoiler} inline />{wt(x.spoiler ? 'ch_sm_unspoil' : 'ch_sm_spoil')}</button>{/if}
      {:else}
        <button type="button" role="menuitem" onclick={spoilAll}><Icon d={MI.spoiler} inline />{wt(allSpoiled ? 'ch_sm_unspoil_all' : 'ch_sm_spoil_all')}</button>
      {/if}
    </div>
  {/if}
  {#if editing !== null && items[editing]}
    <ImageEditor src={items[editing].src ?? items[editing].file} edit={items[editing].edit} onclose={endEdit} ondone={applyEdit} />
  {/if}
</div>

<style>
  .sm-wrap { position: fixed; inset: 0; z-index: 205; background: rgba(0,0,0,.5); display: grid; grid-template-columns: minmax(0, 1fr); place-items: center; padding: 16px; }
  .sm-box { width: min(440px, 100%); max-height: 92vh; display: flex; flex-direction: column; background: var(--card); color: var(--text); border: 1px solid var(--border); border-radius: 14px; box-shadow: 0 20px 50px rgba(0,0,0,.45); }
  .sm-head { display: flex; align-items: center; justify-content: space-between; padding: 12px 10px 8px 18px; }
  h3 { margin: 0; font-size: 16px; line-height: 34px; }
  .sm-dots { flex: none; width: 34px; height: 34px; display: grid; place-items: center; border: 0; border-radius: 50%; background: none; color: var(--muted); font-size: 18px; cursor: pointer; }
  .sm-dots:hover:not(:disabled) { background: var(--card-2); color: var(--text); }
  .sm-pic { width: 100%; height: 100%; }
  /* нажатие на само фото открывает редактор, как в Telegram */
  .sm-open { position: absolute; inset: 0; padding: 0; border: 0; background: none; cursor: pointer; }
  .sm-open:focus-visible { outline: 2px solid var(--accent); outline-offset: -3px; }
  .sm-acts { position: absolute; top: 6px; right: 6px; display: flex; border-radius: 99px; background: rgba(0,0,0,.55); color: #fff; }
  .sm-acts button { width: 30px; height: 28px; display: grid; place-items: center; padding: 0; border: 0; border-radius: 99px; background: none; color: inherit; cursor: pointer; }
  .sm-acts button:hover:not(:disabled) { background: rgba(255,255,255,.18); }
  .sm-acts.flat { position: static; background: none; color: var(--muted); }
  .sm-acts.flat button:hover:not(:disabled) { background: var(--card-2); }
  .sm-dots:not(.ch-emoji-btn) :global(svg), .sm-acts button:first-child :global(svg) { stroke-width: 2.6; }
  .sm-menu { position: fixed; z-index: 206; min-width: 210px; padding: 6px; display: flex; flex-direction: column; border-radius: 12px; background: var(--card); border: 1px solid var(--border); box-shadow: 0 12px 30px rgba(0,0,0,.35); }
  .sm-menu button { display: flex; align-items: center; gap: 12px; padding: 9px 12px; border: 0; border-radius: 8px; background: none; color: var(--text); font: inherit; font-size: 14px; text-align: left; cursor: pointer; }
  .sm-menu button:hover, .sm-menu button:focus-visible { background: var(--card-2); }
  .sm-caprow { position: relative; display: flex; align-items: flex-end; gap: 4px; padding-right: 10px; }
  .sm-caprow .sm-cap { flex: 1; min-width: 0; }
  .sm-err { margin: 8px 18px 0; color: var(--bad); font-size: 13px; }
  .sm-list { overflow-y: auto; padding: 0 16px; display: flex; flex-direction: column; gap: 8px; min-height: 0; }
  .sm-reply { margin: 0 16px 8px; border-radius: 10px; background: var(--card-2); }
  .sm-grid { flex: none; display: flex; flex-direction: column; gap: 3px; border-radius: 10px; overflow: hidden; }
  .sm-row { display: flex; gap: 3px; width: 100%; }
  .sm-grid.sep { gap: 8px; border-radius: 0; }
  .sm-grid.sep .sm-tile { border-radius: 10px; }
  .sm-tile { position: relative; min-width: 0; height: 100%; background: #000; overflow: hidden; }
  .sm-grid.one .sm-tile { height: auto; max-height: 360px; display: grid; place-items: center; }
  .sm-tile img, .sm-tile video { width: 100%; height: 100%; object-fit: cover; display: block; }
  .sm-grid.one .sm-tile img, .sm-grid.one .sm-tile video { object-fit: contain; max-height: 360px; }
  .sm-play { position: absolute; inset: 0; margin: auto; width: 40px; height: 40px; border-radius: 50%; background: rgba(0,0,0,.5); color: #fff; display: grid; place-items: center; font-size: 15px; pointer-events: none; }
  .sm-file { display: flex; align-items: center; gap: 12px; padding: 4px 0; }
  .sm-file img, .sm-fic { width: 48px; height: 48px; border-radius: 10px; object-fit: cover; flex: none; }
  .sm-fic { display: grid; place-items: center; background: var(--accent); color: var(--grad-ink); font-size: 20px; }
  .sm-fn { flex: 1; min-width: 0; display: flex; flex-direction: column; }
  .sm-fn b { font-weight: 600; font-size: 14px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .sm-fn small { color: var(--muted); font-size: 12.5px; }
  .sm-opts { display: flex; flex-direction: column; gap: 10px; padding: 14px 18px 4px; }
  .sm-opts label { display: flex; align-items: center; gap: 12px; font-size: 14px; cursor: pointer; }
  .sm-opts input { width: 18px; height: 18px; accent-color: var(--accent); }
  .sm-cap { display: flex; flex-direction: column; gap: 2px; padding: 10px 18px 0; }
  .sm-cap span { color: var(--accent); font-size: 12.5px; }
  .sm-cap textarea { min-height: 0; height: 34px; border: 0; border-bottom: 2px solid var(--accent); border-radius: 0; background: none; padding: 6px 0; resize: none; font: inherit; font-size: 14px; color: var(--text); outline: none; box-shadow: none; max-height: 120px; }
  .sm-prog { height: 3px; margin: 10px 18px 0; background: var(--card-2); border-radius: 2px; overflow: hidden; }
  .sm-prog i { display: block; height: 100%; background: var(--accent); transition: width .15s; }
  .sm-foot { display: flex; align-items: center; gap: 4px; padding: 12px 10px 10px; }
  .sm-foot span { flex: 1; }
  .sm-b { border: 0; background: none; color: var(--accent); font: inherit; font-weight: 600; font-size: 14.5px; padding: 8px 12px; border-radius: 8px; cursor: pointer; }
  .sm-b:hover:not(:disabled) { background: color-mix(in srgb, var(--accent) 12%, transparent); }
  .sm-b:disabled { opacity: .5; cursor: default; }
</style>
