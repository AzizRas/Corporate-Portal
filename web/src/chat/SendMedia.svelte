<script lang="ts">
  // Отправка вложений, как в Telegram: превью, «Группировать», «Отправить как файлы», подпись, «Добавить» / «Отмена» / «Отправить»
  import { wt } from '../lib/w18n';
  import Icon from '../components/Icon.svelte';

  type P = { file: File; url: string | null };
  let { items, caption = '', busy = false, pct = 0, onremove, onadd, oncancel, onsend }: {
    items: P[]; caption?: string; busy?: boolean; pct?: number;
    onremove: (i: number) => void; onadd: () => void; oncancel: () => void;
    onsend: (o: { caption: string; group: boolean; asDoc: boolean }) => void;
  } = $props();
  const isMedia = (x: P) => /^(image|video)\//.test(x.file.type);
  const isVid = (x: P) => /^video\//.test(x.file.type);
  let group = $state(true), asDoc = $state(false), cap = $state(''), capEl: HTMLTextAreaElement | undefined = $state();
  $effect.pre(() => { cap = caption; });
  $effect(() => { capEl?.focus(); });
  const media = $derived(items.filter(isMedia));
  const allMedia = $derived(media.length === items.length);
  const allImg = $derived(items.every((x) => /^image\//.test(x.file.type)));
  const title = $derived(allMedia && !asDoc
    ? (allImg ? wt('ch_sm_photos', { n: items.length }) : wt('ch_sm_media', { n: items.length }))
    : wt('ch_sm_files', { n: items.length }));
  // видео — превью из первого кадра; у картинок уже есть адрес
  const vUrl = new Map<File, string>();
  const urlOf = (x: P) => x.url ?? (isVid(x) ? (vUrl.get(x.file) ?? (vUrl.set(x.file, URL.createObjectURL(x.file)), vUrl.get(x.file)!)) : null);
  $effect(() => () => { for (const u of vUrl.values()) URL.revokeObjectURL(u); });
  const size = (n: number) => (n < 1024 * 1024 ? `${Math.max(1, Math.round(n / 1024))} KB` : `${(n / 1024 / 1024).toFixed(1)} MB`);
  const send = () => { if (!busy && items.length) onsend({ caption: cap.trim(), group, asDoc }); };
</script>

<svelte:window onkeydown={(e) => { if (e.key === 'Escape' && !busy) { e.stopPropagation(); oncancel(); } }} />
<div class="sm-wrap" role="presentation" onclick={(e) => { if (e.target === e.currentTarget && !busy) oncancel(); }}>
  <div class="sm-box" role="dialog" aria-modal="true" aria-label={title}>
    <h3>{title}</h3>
    <div class="sm-list">
      {#if !asDoc && media.length}
        <div class="sm-grid" class:one={media.length === 1} class:sep={!group}>
          {#each items as x, i (x)}
            {#if isMedia(x)}
              <div class="sm-tile">
                {#if isVid(x)}<video src={urlOf(x)} muted preload="metadata"></video><span class="sm-play">▶</span>{:else}<img src={urlOf(x)} alt={x.file.name} />{/if}
                <button type="button" class="sm-x" aria-label={wt('ch_remove_file')} disabled={busy} onclick={() => onremove(i)}><Icon name="close" inline /></button>
              </div>
            {/if}
          {/each}
        </div>
      {/if}
      {#each items as x, i (x)}
        {#if asDoc || !isMedia(x)}
          <div class="sm-file">
            {#if x.url}<img src={x.url} alt="" />{:else}<span class="sm-fic"><Icon name="file" /></span>{/if}
            <span class="sm-fn"><b>{x.file.name}</b><small>{size(x.file.size)}</small></span>
            <button type="button" class="sm-x flat" aria-label={wt('ch_remove_file')} disabled={busy} onclick={() => onremove(i)}><Icon name="close" inline /></button>
          </div>
        {/if}
      {/each}
    </div>
    <div class="sm-opts">
      {#if items.length > 1}<label><input type="checkbox" bind:checked={group} disabled={busy} />{wt('ch_sm_group')}</label>{/if}
      {#if media.length}<label><input type="checkbox" bind:checked={asDoc} disabled={busy} />{wt('ch_sm_as_doc')}</label>{/if}
    </div>
    <label class="sm-cap"><span>{wt('ch_sm_caption')}</span>
      <textarea bind:this={capEl} bind:value={cap} rows="1" maxlength="4096" disabled={busy} onkeydown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send(); } }}></textarea>
    </label>
    {#if busy}<div class="sm-prog" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100}><i style:width="{pct}%"></i></div>{/if}
    <div class="sm-foot">
      <button type="button" class="sm-b" disabled={busy || items.length >= 10} onclick={onadd}>{wt('ch_sm_add')}</button>
      <span></span>
      <button type="button" class="sm-b" disabled={busy} onclick={oncancel}>{wt('ch_cancel')}</button>
      <button type="button" class="sm-b" disabled={busy || !items.length} onclick={send}>{wt('ch_send')}</button>
    </div>
  </div>
</div>

<style>
  .sm-wrap { position: fixed; inset: 0; z-index: 205; background: rgba(0,0,0,.5); display: grid; place-items: center; padding: 16px; }
  .sm-box { width: min(440px, 100%); max-height: 92vh; display: flex; flex-direction: column; background: var(--card); color: var(--text); border: 1px solid var(--border); border-radius: 14px; box-shadow: 0 20px 50px rgba(0,0,0,.45); overflow: hidden; }
  h3 { margin: 0; padding: 16px 18px 10px; font-size: 16px; }
  .sm-list { overflow-y: auto; padding: 0 16px; display: flex; flex-direction: column; gap: 8px; min-height: 0; }
  .sm-grid { display: grid; grid-template-columns: repeat(2, 1fr); gap: 3px; border-radius: 10px; overflow: hidden; }
  .sm-grid > :first-child:nth-last-child(odd) { grid-column: 1 / -1; }
  .sm-grid.one { grid-template-columns: 1fr; }
  .sm-grid.sep { gap: 8px; border-radius: 0; }
  .sm-grid.sep .sm-tile { border-radius: 10px; }
  .sm-tile { position: relative; aspect-ratio: 4 / 3; background: #000; overflow: hidden; }
  .sm-grid.one .sm-tile { aspect-ratio: auto; max-height: 360px; display: grid; place-items: center; }
  .sm-tile img, .sm-tile video { width: 100%; height: 100%; object-fit: cover; display: block; }
  .sm-grid.one .sm-tile img, .sm-grid.one .sm-tile video { object-fit: contain; max-height: 360px; }
  .sm-play { position: absolute; inset: 0; margin: auto; width: 40px; height: 40px; border-radius: 50%; background: rgba(0,0,0,.5); color: #fff; display: grid; place-items: center; font-size: 15px; pointer-events: none; }
  .sm-x { position: absolute; top: 6px; right: 6px; width: 26px; height: 26px; border-radius: 50%; border: 0; background: rgba(0,0,0,.55); color: #fff; display: grid; place-items: center; cursor: pointer; }
  .sm-x.flat { position: static; background: none; color: var(--muted); }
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
