<script lang="ts">
  // «Медиа, файлы и ссылки» чата — вкладки как в Telegram. Фото открываются в просмотрщике, остальное — переход к сообщению.
  import { esc } from '../lib/esc';
  import { untrack } from 'svelte';
  import { api } from '../lib/api';
  import { wt } from '../lib/w18n';
  import { fmtDate } from '../lib/format';
  import { hid, picSrc, reveal } from './spoil.svelte';
  import { sand } from './spoiler-fx';
  import Icon from '../components/Icon.svelte';
  import { personName } from '../lib/deleted';
  import VoicePlayer from './VoicePlayer.svelte';
  import MusicPlayer from './MusicPlayer.svelte';
  import { trackOf } from './music';

  let { channel, start = 'photo', onclose, onjump, onphotos }: {
    channel: string; start?: string; onclose: () => void; onjump: (messageId: number) => void;
    onphotos: (items: { url: string; name: string; message_id: number }[], index: number) => void;
  } = $props();
  const TABS = ['photo', 'video', 'file', 'voice', 'audio', 'link'] as const;
  const COUNT: Record<string, string> = { photo: 'photos', video: 'videos', file: 'files', voice: 'voice', audio: 'audio', link: 'links' };
  let tab = $state<string>(untrack(() => start)), counts: Record<string, number> | null = $state(null);
  // элементы привязаны к вкладке, с которой загружены: при переключении старый список не рисуется в новой вкладке
  let got: { tab: string; items: any[] } = $state({ tab: '', items: [] }), next: number | null = $state(null), busy = $state(true), err = $state('');
  const items = $derived(got.tab === tab ? got.items : []);
  // вкладки — только те, где в чате что-то есть, как в Telegram
  const tabs = $derived(counts ? TABS.filter((t) => Number(counts![COUNT[t]] ?? 0) > 0) : []);
  async function load(more = false) {
    busy = true; err = '';
    const t = tab, before = more && got.tab === t ? next : null;
    try {
      const r = await api.get(`/api/chat/${encodeURIComponent(channel)}/media?type=${t}${before ? `&before=${before}` : ''}`);
      if (t !== tab) return;
      got = { tab: t, items: before ? [...got.items, ...r.items] : r.items }; next = r.next;
    } catch { if (t === tab) err = wt('ch_err'); }
    finally { if (t === tab) busy = false; }
  }
  void api.get(`/api/chat/${encodeURIComponent(untrack(() => channel))}/media-counts`).then((r) => {
    counts = r.media;
    const ok = TABS.filter((t) => Number(r.media[COUNT[t]] ?? 0) > 0);
    if (ok.length && !ok.includes(tab as any)) tab = ok[0];
  }).catch(() => { counts = Object.fromEntries(TABS.map((t) => [COUNT[t], 1])); });
  $effect(() => { const t = tab; if (counts && tabs.includes(t as any)) untrack(() => { next = null; void load(); }); else if (counts) busy = false; });
  const sizeL = (n: number) => (n > 1048576 ? `${(n / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);
  const photos = $derived(items.filter((x) => x.file && !hid(x.file)).map((x) => ({ url: `/api/chat/file/${x.file?.id}`, name: x.file?.name ?? '', message_id: x.message_id })));
  const host = (u: string) => { try { return new URL(u).hostname.replace(/^www\./, ''); } catch { return u; } };
  const vItem = (x: any) => ({ id: x.file.id, msgId: x.message_id ?? x.id, channel, author: personName(x.author), at: x.created_at, duration_ms: x.file.duration_ms, waveform: x.file.waveform });
  const sItem = (x: any) => ({ id: x.file.id, msgId: x.message_id ?? x.id, channel, author: personName(x.author), at: x.created_at, duration_ms: x.file.duration_ms, music: trackOf(x.file.name) });
</script>

<div class="md-wrap" role="presentation" onclick={(e) => { if (e.target === e.currentTarget) onclose(); }}>
  <div class="md-box" use:esc={onclose} role="dialog" aria-modal="true" aria-label={wt('ch_media_title')}>
    <div class="md-head"><b>{wt('ch_media_title')}</b><button type="button" class="md-x" aria-label={wt('ch_close')} onclick={onclose}><Icon name="close" inline /></button></div>
    <div class="md-tabs" role="tablist">
      {#each tabs as t (t)}<button type="button" role="tab" aria-selected={tab === t} class:on={tab === t} onclick={() => (tab = t)}>{wt(`ch_mt_${t}`)}</button>{/each}
    </div>
    <div class="md-body">
      {#if err}<p class="md-empty">{err}</p>
      {:else if counts && !tabs.length}<p class="md-empty">{wt('ch_media_none')}</p>
      {:else if !items.length && !busy}<p class="md-empty">{wt('ch_media_none')}</p>
      {:else if tab === 'photo'}
        <div class="md-grid">{#each items as x (x.file.id)}<button type="button" class:spoil={hid(x.file)} use:sand={hid(x.file)} aria-label={hid(x.file) ? wt('ch_spoil_open') : x.file.name} onclick={() => { if (hid(x.file)) reveal([x.file]); else onphotos(photos, photos.findIndex((p) => p.url === `/api/chat/file/${x.file.id}`)); }}><img src={picSrc(x.file, 's')} alt={x.file.name} loading="lazy" /></button>{/each}</div>
      {:else if tab === 'video'}
        <div class="md-grid">{#each items as x (x.file.id)}{#if hid(x.file)}<button type="button" class="spoil" use:sand={true} aria-label={wt('ch_spoil_open')} onclick={() => reveal([x.file])}><Icon name="video" /></button>{:else}<video src="/api/chat/file/{x.file.id}" preload="metadata" controls><track kind="captions" /></video>{/if}{/each}</div>
      {:else if tab === 'voice'}
        {#each items.filter((x) => x.file) as x (x.file.id)}<div class="md-row"><VoicePlayer file={x.file} item={vItem(x)} queue={() => items.map(vItem)} /><span class="md-sub">{personName(x.author)} · {fmtDate(x.created_at)}</span></div>{/each}
      {:else if tab === 'audio'}
        {#each items as x (x.file.id)}<div class="md-row"><MusicPlayer file={x.file} item={sItem(x)} queue={() => items.map(sItem)} size={sizeL(x.file.size)} /></div>{/each}
      {:else if tab === 'link'}
        {#each items as x, i (i)}<div class="md-row"><a class="md-link" href={x.url} target="_blank" rel="noopener noreferrer"><b>{host(x.url)}</b><span>{x.url}</span></a><button type="button" class="md-go" onclick={() => onjump(x.message_id)}>{wt('ch_to_msg')}</button></div>{/each}
      {:else}
        {#each items as x (x.file.id)}<div class="md-row"><a class="md-file" href="/api/chat/file/{x.file.id}" download={x.file.name}><Icon name="file" inline /><span><b>{x.file.name}</b><small>{sizeL(x.file.size)} · {personName(x.author)} · {fmtDate(x.created_at)}</small></span></a><button type="button" class="md-go" onclick={() => onjump(x.message_id)}>{wt('ch_to_msg')}</button></div>{/each}
      {/if}
      {#if next && !busy}<button type="button" class="btn sm md-more" onclick={() => load(true)}>{wt('ch_older')}</button>{/if}
      {#if busy}<p class="md-empty">{wt('ch_loading')}</p>{/if}
    </div>
  </div>
</div>

<style>
  .md-wrap { position: fixed; inset: 0; z-index: 200; background: rgba(0,0,0,.5); display: grid; place-items: center; padding: 16px; }
  .md-box { width: min(560px, 100%); height: min(640px, 88vh); display: flex; flex-direction: column; background: var(--card); color: var(--text); border: 1px solid var(--border); border-radius: 18px; box-shadow: 0 20px 50px rgba(0,0,0,.4); overflow: hidden; }
  .md-head { display: flex; align-items: center; justify-content: space-between; padding: 14px 16px 6px; font-size: 16px; }
  .md-x { border: 0; background: none; color: var(--muted); cursor: pointer; font-size: 18px; display: grid; place-items: center; }
  .md-tabs { display: flex; gap: 2px; padding: 0 10px; border-bottom: 1px solid var(--border); overflow-x: auto; }
  .md-tabs button { border: 0; background: none; color: var(--muted); font: inherit; font-weight: 600; font-size: 13.5px; padding: 10px 10px; border-bottom: 2px solid transparent; cursor: pointer; white-space: nowrap; }
  .md-tabs button.on { color: var(--accent-ink, var(--accent)); border-bottom-color: var(--accent); }
  .md-body { flex: 1; overflow-y: auto; padding: 10px 12px; display: flex; flex-direction: column; gap: 4px; }
  .md-grid { display: grid; grid-template-columns: repeat(3, 1fr); gap: 3px; }
  .md-grid button { padding: 0; border: 0; background: var(--card-2); aspect-ratio: 1; cursor: zoom-in; overflow: hidden; }
  .md-grid img, .md-grid video { width: 100%; height: 100%; object-fit: cover; display: block; aspect-ratio: 1; background: #000; }
  .md-row { display: flex; align-items: center; gap: 10px; padding: 8px 4px; border-bottom: 1px solid var(--border); }
  .md-row.col { flex-direction: column; align-items: stretch; }
  .md-sub { color: var(--muted); font-size: 12px; margin-left: auto; white-space: nowrap; }
  .md-link, .md-file { flex: 1; min-width: 0; display: flex; gap: 10px; align-items: center; color: inherit; text-decoration: none; }
  .md-link { flex-direction: column; align-items: flex-start; gap: 2px; }
  .md-link span, .md-file small { color: var(--muted); font-size: 12.5px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; max-width: 100%; }
  .md-file span { display: flex; flex-direction: column; min-width: 0; }
  .md-file b, .md-link b { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; max-width: 100%; }
  .md-file { font-size: 22px; }
  .md-file span { font-size: 14px; }
  .md-go { border: 0; background: none; color: var(--accent-ink, var(--accent)); font: inherit; font-size: 12.5px; cursor: pointer; white-space: nowrap; }
  .md-empty { color: var(--muted); text-align: center; margin: 30px 0; font-size: 13px; }
  .md-more { align-self: center; margin-top: 8px; }
  @media (max-width: 600px) { .md-box { height: 92vh; } }
</style>
