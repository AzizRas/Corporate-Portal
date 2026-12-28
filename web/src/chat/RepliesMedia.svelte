<script lang="ts">
  // «Общие медиа» в «Ответах», как в Telegram: щелчок по шапке — окно со счётчиками (ссылки, фото, файлы…) и списком выбранного.
  import { picSrc } from './spoil.svelte';
  import { sand } from './spoiler-fx';
  import { api } from '../lib/api';
  import { wt } from '../lib/w18n';
  import { fmtDate } from '../lib/format';
  import Icon from '../components/Icon.svelte';
  import { personName } from '../lib/deleted';
  let { onclose, onopen }: { onclose: () => void; onopen: (ch: string, thread: number, comment: number) => void } = $props();
  type T = 'photo' | 'video' | 'file' | 'audio' | 'voice' | 'link';
  const ROWS: [T, string, string][] = [['photo', 'photos', 'image'], ['video', 'videos', 'video'], ['file', 'files', 'file'], ['audio', 'audios', 'audio'], ['link', 'links', 'link'], ['voice', 'voice', 'mic']];
  const KEY: Record<string, string> = { photos: 'photos', videos: 'videos', files: 'files', audios: 'audio', links: 'links', voice: 'voice' };
  let counts: Record<string, number> | null = $state(null), type = $state<T>('photo'), got: { type: T; items: any[] } | null = $state(null), err = $state('');
  async function load(t: T) {
    err = '';
    try { const r = await api.get(`/api/chat/replies/media?type=${t}`); counts = r.media; if (t === type) got = { type: t, items: r.items }; }
    catch { err = wt('ch_err'); }
  }
  $effect(() => { void load(type); });
  const items = $derived(got?.type === type ? got.items : []);
  const plural = new Intl.PluralRules('ru');
  const cnt = (k: T, n: number) => { const f = plural.select(n); return wt(`ch_n_${k}_${f === 'one' ? 'one' : f === 'few' ? 'few' : 'many'}`, { n }); };
  const rows = $derived(counts ? ROWS.filter(([, k]) => Number(counts![KEY[k]] ?? 0) > 0) : []);
  const url = (b: string) => (b.match(/(https?:\/\/|www\.)[^\s<>"']+/i)?.[0] ?? '');
  const host = (u: string) => { try { return new URL(u.startsWith('www.') ? `https://${u}` : u).hostname.replace(/^www\./, ''); } catch { return u; } };
  const sizeL = (n: number) => (n > 1048576 ? `${(n / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);
  const go = (x: any) => { onclose(); onopen(x.channel, x.thread_id, x.message_id); };
  const EMPTY: Record<T, string> = { photo: 'ch_rm_no_photo', video: 'ch_rm_no_video', file: 'ch_rm_no_file', audio: 'ch_rm_no_audio', voice: 'ch_rm_no_voice', link: 'ch_rm_no_link' };
</script>

<svelte:window onkeydown={(e) => { if (e.key === 'Escape') { e.stopPropagation(); onclose(); } }} />
<div class="rm-wrap" role="presentation" onclick={(e) => { if (e.target === e.currentTarget) onclose(); }}>
  <div class="rm-box" role="dialog" aria-modal="true" aria-label={wt('ch_shared_media')}>
    <div class="rm-head"><b>{wt('ch_shared_media')}</b><button type="button" class="rm-x" aria-label={wt('ch_close')} onclick={onclose}><Icon name="close" inline /></button></div>
    {#if rows.length}
      <div class="rm-rows">
        {#each rows as [t, k, ic] (t)}
          <button type="button" class="rm-row" class:on={type === t} onclick={() => (type = t)}><Icon name={ic} inline /><span>{cnt(t, Number(counts![KEY[k]]))}</span></button>
        {/each}
      </div>
    {/if}
    <div class="rm-body">
      {#if err}<p class="rm-empty">{err}</p>
      {:else if got && !items.length}
        <div class="rm-empty"><span class="rm-eic"><Icon name={ROWS.find((r) => r[0] === type)?.[2] ?? 'image'} /></span><p>{wt(EMPTY[type])}</p></div>
      {:else if type === 'photo'}
        <div class="rm-grid">{#each items as x (x.id)}<button type="button" class:spoil={x.spoiler} use:sand={!!x.spoiler} onclick={() => go(x)} title={personName(x.author)}><img src={picSrc(x, 's', !!x.spoiler)} alt={x.name} loading="lazy" /></button>{/each}</div>
      {:else if type === 'video'}
        <div class="rm-grid">{#each items as x (x.id)}<video src="/api/chat/file/{x.id}" preload="metadata" controls><track kind="captions" /></video>{/each}</div>
      {:else if type === 'link'}
        {#each items as x (x.message_id)}<button type="button" class="rm-item" onclick={() => go(x)}><span class="rm-lic"><Icon name="link" inline /></span><span class="rm-t"><b>{host(url(x.body))}</b><small>{url(x.body)}</small></span></button>{/each}
      {:else}
        {#each items as x (x.id)}<button type="button" class="rm-item" onclick={() => go(x)}><span class="rm-lic"><Icon name={type === 'voice' ? 'mic' : type === 'audio' ? 'audio' : 'file'} inline /></span><span class="rm-t"><b>{type === 'voice' ? personName(x.author) : x.name}</b><small>{sizeL(x.size)} · {personName(x.author)} · {fmtDate(x.created_at)}</small></span></button>{/each}
      {/if}
    </div>
  </div>
</div>

<style>
  .rm-wrap { position: fixed; inset: 0; z-index: 200; background: rgba(0,0,0,.5); display: grid; place-items: center; padding: 16px; }
  .rm-box { width: min(500px, 100%); max-height: min(640px, 88vh); display: flex; flex-direction: column; background: var(--card); color: var(--text); border: 1px solid var(--border); border-radius: 16px; box-shadow: 0 20px 50px rgba(0,0,0,.4); overflow: hidden; }
  .rm-head { display: flex; align-items: center; justify-content: space-between; padding: 18px 20px 10px; font-size: 17px; }
  .rm-x { border: 0; background: none; color: var(--muted); cursor: pointer; font-size: 20px; display: grid; place-items: center; }
  .rm-x:hover { color: var(--text); }
  .rm-rows { display: flex; flex-direction: column; padding: 0 8px 8px; border-bottom: 8px solid var(--card-2); }
  .rm-row { display: flex; align-items: center; gap: 22px; padding: 11px 14px; border: 0; border-radius: 10px; background: none; color: inherit; font: inherit; font-size: 14.5px; cursor: pointer; text-align: left; }
  .rm-row :global(.ico) { font-size: 20px; color: var(--muted); }
  .rm-row:hover, .rm-row.on { background: var(--card-2); }
  .rm-body { flex: 1; min-height: 180px; overflow-y: auto; padding: 8px 10px 12px; display: flex; flex-direction: column; gap: 2px; }
  .rm-grid { display: grid; grid-template-columns: repeat(3, 1fr); gap: 3px; }
  .rm-grid button { padding: 0; border: 0; background: var(--card-2); aspect-ratio: 1; cursor: pointer; overflow: hidden; }
  .rm-grid img, .rm-grid video { width: 100%; height: 100%; object-fit: cover; display: block; aspect-ratio: 1; background: #000; }
  .rm-item { display: flex; align-items: center; gap: 12px; padding: 8px 6px; border: 0; border-radius: 10px; background: none; color: inherit; font: inherit; text-align: left; cursor: pointer; min-width: 0; }
  .rm-item:hover { background: var(--card-2); }
  .rm-lic { width: 40px; height: 40px; flex: none; border-radius: 10px; background: var(--accent); color: var(--grad-ink); display: grid; place-items: center; font-size: 18px; }
  .rm-t { display: flex; flex-direction: column; min-width: 0; }
  .rm-t b, .rm-t small { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .rm-t b { font-size: 14px; } .rm-t small { font-size: 12.5px; color: var(--muted); }
  .rm-empty { margin: auto; display: flex; flex-direction: column; align-items: center; gap: 10px; color: var(--muted); font-size: 13.5px; text-align: center; padding: 24px 0; }
  .rm-eic { font-size: 44px; opacity: .6; }
  .rm-empty p { margin: 0; }
</style>
