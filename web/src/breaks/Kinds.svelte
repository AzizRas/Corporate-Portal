<script lang="ts">
  // Кнопки причин. «Другое» сначала спрашивает, что именно: без пояснения выйти нельзя (сервер проверяет то же).
  import Icon from '../components/Icon.svelte';
  import { bt } from './b18n';
  import { PICK_KINDS, type Kind } from './core';
  import { KI } from './icons';
  /** big — крупные плитки на телефоне («Мои перерывы»). */
  let { busy, off = () => false, big = false, one = 0, each = 0, onpick }: { busy: boolean; /** «Другое» дольше стольких минут — обед: предупреждаем до выхода */ one?: number; /** минут на один выход, кроме обеда */ each?: number; off?: (k: Kind) => boolean; big?: boolean; onpick: (kind: Kind, note?: string) => void } = $props();
  let asking = $state(false), note = $state('');
  const ready = $derived(note.trim().length > 2);
  const focus = (n: HTMLElement) => n.focus();
</script>

{#if asking}
  <form class="why" onsubmit={(e) => { e.preventDefault(); if (ready && !busy) onpick('other', note.trim()); }}>
    <label>{bt('noteAsk')}<textarea use:focus rows="2" maxlength="200" required placeholder={bt('notePh')} bind:value={note}></textarea></label>
    {#if one}<p class="muted small">{bt('oneHint').replace('{n}', String(one))}</p>{/if}
    <div><button type="button" class="btn" onclick={() => (asking = false)}>{bt('noteBack')}</button><button class="btn grad" disabled={busy || !ready || off('other')}>{bt('noteGo')}</button></div>
  </form>
{:else}
  <div class="ks" class:big>{#each PICK_KINDS as k}<button class="btn" disabled={busy || off(k)} onclick={() => { if (k === 'other') asking = true; else onpick(k); }}><Icon d={KI[k]} />{bt(k)}</button>{/each}</div>
  {#if each}<p class="muted small each">{bt('eachHint').replace('{n}', String(each))}</p>{/if}
{/if}

<style>
  .ks { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; }
  .ks .btn { justify-content: flex-start; min-height: 46px; padding: 0 12px; line-height: 1.2; text-align: left; } .ks .btn:last-child:nth-child(odd) { grid-column: 1 / -1; }
  .ks :global(svg) { flex: none; width: 20px; height: 20px; fill: none; stroke: var(--accent); stroke-width: 1.8; stroke-linecap: round; stroke-linejoin: round; }
  .each { margin: 10px 0 0; }
  .why, .why label { display: grid; gap: 8px; } .why label { font-weight: 700; } .why textarea { width: 100%; resize: vertical; font-weight: 400; }
  .why div { display: grid; grid-template-columns: auto 1fr; gap: 8px; } .why .btn { justify-content: center; min-height: 46px; }
  @media (max-width: 880px) {
    .ks .btn { min-height: 56px; font-size: 15px; } .why textarea { font-size: 16px; }
    .big { gap: 10px; } .big .btn { flex-direction: column; justify-content: center; gap: 8px; min-height: 88px; padding: 10px; text-align: center; white-space: normal; } .big :global(svg) { width: 26px; height: 26px; }
  }
</style>
