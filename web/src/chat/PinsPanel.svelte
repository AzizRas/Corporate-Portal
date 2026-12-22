<script lang="ts">
  // Все закреплённые сообщения чата (как «N pinned messages» в Telegram): переход к сообщению, открепить одно или все.
  import { wt } from '../lib/w18n';
  import { fmtDate, fmtTime } from '../lib/format';
  import Icon from '../components/Icon.svelte';
  import { personName } from '../lib/deleted';
  import { plainText } from './rich';
  let { pins, canAll, onclose, onjump, onunpin, onclear }: {
    pins: any[]; canAll: boolean; onclose: () => void; onjump: (id: number) => void; onunpin: (m: any) => void; onclear: () => void;
  } = $props();
  const canUnpin = (m: any) => m.scope === 'me' || canAll;
  const preview = (m: any) => plainText(m.body) || (m.file?.voice ? wt('ch_pv_voice') : m.file ? m.file.name : m.sticker ? wt('ch_pv_sticker') : '');
</script>

<div class="pp" role="dialog" aria-label={wt('ch_pins')}>
  <div class="pp-head">
    <button type="button" class="ch-ib" aria-label={wt('ch_back')} onclick={onclose}><Icon name="back" /></button>
    <b>{wt('ch_pins_n', { n: pins.length })}</b>
  </div>
  <div class="pp-list">
    {#each pins as m (m.id)}
      <div class="pp-row">
        <button type="button" class="pp-msg" onclick={() => onjump(m.id)}>
          <span class="pp-top"><b>{personName(m.author)}</b>{#if m.scope === 'me'}<em>{wt('ch_pin_mine')}</em>{/if}<time>{fmtDate(m.created_at)} {fmtTime(m.created_at)}</time></span>
          <span class="pp-text">{preview(m)}</span>
        </button>
        {#if canUnpin(m)}<button type="button" class="pp-x" title={wt('ch_unpin')} aria-label={wt('ch_unpin')} onclick={() => onunpin(m)}><Icon name="close" /></button>{/if}
      </div>
    {:else}<p class="pp-empty">{wt('ch_media_none')}</p>{/each}
  </div>
  {#if pins.some(canUnpin)}<button type="button" class="pp-all" onclick={onclear}>{wt('ch_unpin_all', { n: pins.filter(canUnpin).length })}</button>{/if}
</div>

<style>
  .pp { position: absolute; inset: 0; z-index: 25; display: flex; flex-direction: column; background: var(--card); }
  .pp-head { display: flex; align-items: center; gap: 10px; padding: 10px 14px; border-bottom: 1px solid var(--border); font-size: 16px; }
  .pp-list { flex: 1; overflow-y: auto; padding: 8px 14px; display: flex; flex-direction: column; gap: 6px; }
  .pp-row { display: flex; align-items: center; gap: 8px; }
  .pp-msg { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 3px; padding: 10px 12px; border: 1px solid var(--border); border-radius: 12px; background: var(--card-2); color: inherit; font: inherit; text-align: left; cursor: pointer; }
  .pp-msg:hover { border-color: var(--accent); }
  .pp-top { display: flex; gap: 8px; align-items: baseline; font-size: 13px; }
  .pp-top b { color: var(--accent-ink, var(--accent)); }
  .pp-top em { font-style: normal; font-size: 11px; color: var(--muted); border: 1px solid var(--border); border-radius: 6px; padding: 0 5px; }
  .pp-top time { margin-left: auto; color: var(--muted); font-size: 11.5px; }
  .pp-text { font-size: 14px; overflow: hidden; display: -webkit-box; -webkit-line-clamp: 3; line-clamp: 3; -webkit-box-orient: vertical; white-space: pre-wrap; }
  .pp-x { flex: none; width: 34px; height: 34px; border: 0; border-radius: 50%; background: none; color: var(--muted); display: grid; place-items: center; cursor: pointer; }
  .pp-x:hover { background: var(--card-2); color: var(--text); }
  .pp-x :global(svg) { width: 18px; height: 18px; stroke: currentColor; fill: none; stroke-width: 2; }
  .pp-all { border: 0; border-top: 1px solid var(--border); background: none; color: var(--accent-ink, var(--accent)); font: inherit; font-weight: 600; padding: 14px; cursor: pointer; text-transform: uppercase; letter-spacing: .03em; font-size: 13px; }
  .pp-all:hover { background: var(--card-2); }
  .pp-empty { color: var(--muted); text-align: center; margin: 30px 0; }
</style>
