<script lang="ts">
  // Параметры пересылки, как в Telegram: превью, скрыть имя отправителя, сменить получателя, не пересылать
  import { wt } from '../lib/w18n';
  import Icon from '../components/Icon.svelte';

  type Item = { author: string; text: string };
  let { items, hide, onsave, onchange, oncancel, onclose }: {
    items: Item[]; hide: boolean; onsave: (hide: boolean) => void; onchange: () => void; oncancel: () => void; onclose: () => void;
  } = $props();
  let h = $state(false);
  $effect.pre(() => { h = hide; });
  const shown = $derived(items.slice(0, 3));
</script>

<svelte:window onkeydown={(e) => { if (e.key === 'Escape') { e.stopPropagation(); onclose(); } }} />
<div class="fo-wrap" role="presentation" onclick={(e) => { if (e.target === e.currentTarget) onclose(); }}>
  <div class="fo-box" role="dialog" aria-modal="true" aria-label={wt('ch_fwd_options')}>
    <h3>{items.length > 1 ? wt('ch_fwd_title_n', { n: items.length }) : wt('ch_fwd_title_one')}</h3>
    <div class="fo-prev">
      {#each shown as it, i (i)}
        <div class="fo-bub">
          {#if !h}<b>{wt('ch_fwd_from', { n: it.author })}</b>{/if}
          <span>{it.text}</span>
        </div>
      {/each}
      {#if items.length > shown.length}<small class="fo-more">+{items.length - shown.length}</small>{/if}
    </div>
    <div class="fo-acts">
      <button type="button" onclick={() => (h = !h)}><Icon name="user" inline /><span>{h ? wt('ch_fwd_show') : wt('ch_fwd_hide')}</span></button>
      <button type="button" onclick={onchange}><Icon name="send" inline /><span>{wt('ch_fwd_change')}</span></button>
      <button type="button" class="danger" onclick={oncancel}><Icon name="close" inline /><span>{wt('ch_fwd_cancel')}</span></button>
    </div>
    <p class="fo-note">{h ? wt('ch_fwd_note_hidden') : wt('ch_fwd_note_shown')}</p>
    <div class="fo-foot">
      <button type="button" class="fo-b" onclick={onclose}>{wt('ch_cancel')}</button>
      <button type="button" class="fo-b" onclick={() => onsave(h)}>{wt('ch_save')}</button>
    </div>
  </div>
</div>

<style>
  .fo-wrap { position: fixed; inset: 0; z-index: 210; background: rgba(0,0,0,.5); display: grid; place-items: center; padding: 16px; }
  .fo-box { width: min(460px, 100%); background: var(--card); color: var(--text); border: 1px solid var(--border); border-radius: 16px; box-shadow: 0 20px 50px rgba(0,0,0,.4); overflow: hidden; }
  h3 { margin: 0; padding: 18px 22px 12px; font-size: 17px; }
  .fo-prev { display: flex; flex-direction: column; gap: 6px; align-items: flex-start; padding: 14px 22px; background: color-mix(in srgb, var(--card-2) 60%, var(--card)); border-block: 1px solid var(--border); max-height: 220px; overflow: hidden; }
  .fo-bub { max-width: 85%; display: flex; flex-direction: column; gap: 2px; padding: 7px 12px; border-radius: 12px; background: var(--card); border: 1px solid var(--border); font-size: 14px; }
  .fo-bub b { color: var(--accent); font-size: 13px; }
  .fo-bub span { overflow: hidden; text-overflow: ellipsis; display: -webkit-box; -webkit-line-clamp: 3; line-clamp: 3; -webkit-box-orient: vertical; white-space: pre-wrap; word-break: break-word; }
  .fo-more { color: var(--muted); }
  .fo-acts { display: flex; flex-direction: column; padding: 6px 0; }
  .fo-acts button { display: flex; align-items: center; gap: 18px; padding: 11px 24px; border: 0; background: none; color: inherit; font: inherit; font-size: 15px; text-align: left; cursor: pointer; }
  .fo-acts button:hover { background: var(--card-2); }
  .fo-acts button :global(svg) { color: var(--muted); font-size: 18px; }
  .fo-acts .danger, .fo-acts .danger :global(svg) { color: var(--bad); }
  .fo-note { margin: 0; padding: 12px 22px; font-size: 13px; color: var(--muted); background: color-mix(in srgb, var(--card-2) 60%, var(--card)); }
  .fo-foot { display: flex; justify-content: flex-end; gap: 6px; padding: 10px 14px; }
  .fo-b { border: 0; background: none; color: var(--accent); font: inherit; font-weight: 600; padding: 8px 14px; border-radius: 8px; cursor: pointer; }
  .fo-b:hover { background: color-mix(in srgb, var(--accent) 12%, transparent); }
</style>
