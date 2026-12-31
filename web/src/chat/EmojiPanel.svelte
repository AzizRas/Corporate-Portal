<script lang="ts">
  // Панель «смайлик» у поля ввода, как в Telegram: вкладки «Эмодзи» и «Стикеры»; недавние эмодзи — первыми.
  import { esc } from '../lib/esc';
  import { api } from '../lib/api';
  import { fitMenu } from '../lib/fit';
  import { wt } from '../lib/w18n';
  import { EMOJI_GROUPS } from './stickers';
  let { onemoji, onsticker, onclose, onhover }: { onemoji: (e: string) => void; onsticker?: (s: any) => void; onclose: () => void; onhover?: (on: boolean, e: PointerEvent) => void } = $props();
  let tab = $state<'emoji' | 'stickers'>('emoji'), packs: any[] = $state([]), packIdx = $state(0), tgUrl = $state(''), tgBusy = $state(false), root: HTMLElement | undefined = $state();
  const RECENT_KEY = 'chat-recent-emoji';
  let recent: string[] = $state((() => { try { return JSON.parse(localStorage.getItem(RECENT_KEY) ?? '[]'); } catch { return []; } })());
  function pick(e: string) {
    recent = [e, ...recent.filter((x) => x !== e)].slice(0, 24);
    try { localStorage.setItem(RECENT_KEY, JSON.stringify(recent)); } catch { /* приватный режим */ }
    onemoji(e);
  }
  $effect(() => { if (tab === 'stickers' && !packs.length) void api.get('/api/chat/stickers/packs').then((r) => (packs = r.packs || [])).catch(() => {}); });
  async function importTg() {
    if (!tgUrl.trim() || tgBusy) return;
    tgBusy = true;
    try { await api.post('/api/chat/stickers/import-tg', { url: tgUrl.trim() }); tgUrl = ''; packs = (await api.get('/api/chat/stickers/packs')).packs || []; }
    catch { /* пак не найден */ } finally { tgBusy = false; }
  }
</script>

<svelte:window onmousedown={(e) => { if (root && !root.contains(e.target as Node) && !(e.target as HTMLElement)?.closest('.ch-emoji-btn')) onclose(); }} />
<div class="ep" role="group" aria-label={wt('ch_emoji')} bind:this={root} use:esc={onclose} use:fitMenu onpointerenter={(e) => onhover?.(true, e)} onpointerleave={(e) => onhover?.(false, e)}>
  <div class="ep-tabs" role="tablist">
    <button type="button" role="tab" aria-selected={tab === 'emoji'} class:on={tab === 'emoji'} onclick={() => (tab = 'emoji')}>{wt('ch_emoji')}</button>
    {#if onsticker}<button type="button" role="tab" aria-selected={tab === 'stickers'} class:on={tab === 'stickers'} onclick={() => (tab = 'stickers')}>{wt('ch_stickers_t')}</button>{/if}
  </div>
  {#if tab === 'emoji'}
    <div class="ep-body">
      {#if recent.length}<h5>{wt('ch_emoji_recent')}</h5><div class="ep-grid">{#each recent as e}<button type="button" onmousedown={(ev) => ev.preventDefault()} onclick={() => pick(e)}>{e}</button>{/each}</div>{/if}
      {#each EMOJI_GROUPS as g}<h5>{wt(`ch_eg_${g.key}`)}</h5><div class="ep-grid">{#each g.list as e}<button type="button" onmousedown={(ev) => ev.preventDefault()} onclick={() => pick(e)}>{e}</button>{/each}</div>{/each}
    </div>
  {:else}
    <div class="ep-packs">{#each packs as p, i}<button type="button" class:on={packIdx === i} onclick={() => (packIdx = i)}>{p.title}</button>{/each}</div>
    <div class="ep-body"><div class="ep-stk">{#each packs[packIdx]?.stickers ?? [] as s}<button type="button" title={s.emoji} onclick={() => onsticker?.(s)}><img src={s.file_path} alt={s.emoji} loading="lazy" /></button>{/each}</div></div>
    <div class="ep-import"><input bind:value={tgUrl} placeholder="t.me/addstickers/…" onkeydown={(e) => { if (e.key === 'Enter') importTg(); }} /><button class="btn sm" disabled={tgBusy || !tgUrl.trim()} onclick={importTg}>{tgBusy ? '…' : wt('ch_add_pack')}</button></div>
  {/if}
</div>

<style>
  .ep { position: absolute; right: 12px; bottom: calc(100% + 6px); z-index: 20; width: min(360px, calc(100% - 24px)); height: 380px; display: flex; flex-direction: column; background: var(--card); border: 1px solid var(--border); border-radius: 14px; box-shadow: 0 -10px 34px rgba(0,0,0,.3); overflow: hidden; }
  .ep-tabs, .ep-packs { display: flex; gap: 2px; padding: 6px; border-bottom: 1px solid var(--border); overflow-x: auto; flex: none; }
  .ep-tabs button, .ep-packs button { border: 0; background: none; color: var(--muted); font: inherit; font-weight: 600; font-size: 13px; padding: 6px 12px; border-radius: 99px; cursor: pointer; white-space: nowrap; }
  .ep-tabs button.on, .ep-packs button.on { background: var(--nav-on); color: var(--text); }
  .ep-body { flex: 1; overflow-y: auto; padding: 4px 8px 8px; }
  h5 { margin: 8px 4px 4px; font-size: 11.5px; font-weight: 600; color: var(--muted); }
  .ep-grid { display: grid; grid-template-columns: repeat(8, 1fr); }
  .ep-grid button { border: 0; background: none; font-size: 22px; padding: 4px 0; border-radius: 8px; cursor: pointer; line-height: 1.2; }
  .ep-grid button:hover { background: var(--card-2); }
  .ep-stk { display: grid; grid-template-columns: repeat(4, 1fr); gap: 6px; padding-top: 6px; }
  .ep-stk button { border: 0; background: none; padding: 4px; border-radius: 10px; cursor: pointer; }
  .ep-stk button:hover { background: var(--card-2); }
  .ep-stk img { width: 100%; aspect-ratio: 1; object-fit: contain; display: block; }
  .ep-import { display: flex; gap: 6px; padding: 6px; border-top: 1px solid var(--border); flex: none; }
  .ep-import input { flex: 1; min-width: 0; font-size: 12px; }
</style>
