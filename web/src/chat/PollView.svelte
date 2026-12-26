<script lang="ts">
  // Опрос в пузыре (как в Telegram): до голоса — варианты, после — проценты и отметка своего; викторина подсвечивает верный ответ.
  import type { Snippet } from 'svelte';
  import { wt } from '../lib/w18n';
  let { poll, canClose, names, onvote, onclose, children }: {
    poll: any; canClose: boolean; names: (id: number) => string; onvote: (options: number[]) => void; onclose: () => void; children?: Snippet;
  } = $props();
  let picked: number[] = $state([]);
  const voted = $derived(poll.mine.length > 0);
  const show = $derived(voted || poll.closed);
  const total = $derived(poll.counts.reduce((a: number, b: number) => a + b, 0));
  const pct = (i: number) => (total ? Math.round((poll.counts[i] / total) * 100) : 0);
  const kind = $derived(poll.quiz ? wt('ch_poll_quiz') : poll.anonymous ? wt('ch_poll_anon') : wt('ch_poll_public'));
  function choose(i: number) {
    if (show) return;
    if (poll.multiple) { picked = picked.includes(i) ? picked.filter((x) => x !== i) : [...picked, i]; return; }
    onvote([i]);
  }
</script>

<div class="pv">
  <b class="pv-q">{poll.question}</b>
  <small class="pv-kind">{kind}{poll.multiple ? ` · ${wt('ch_poll_multi')}` : ''}{poll.closed ? ` · ${wt('ch_poll_closed')}` : ''}</small>
  <div class="pv-opts">
    {#each poll.options as o, i}
      {@const mine = poll.mine.includes(i)}
      {@const right = poll.correct === i}
      <button type="button" class="pv-o" class:show class:mine class:right={show && right} class:wrong={show && poll.quiz && mine && !right} disabled={show}
        onclick={() => choose(i)} title={show && poll.by ? poll.by[i].map(names).join(', ') : undefined}>
        {#if show}
          <span class="pv-pct">{pct(i)}%</span>
          <span class="pv-txt">{o}{#if mine}<i class="pv-tick" aria-label={wt('ch_poll_mine')}></i>{/if}</span>
          <span class="pv-bar"><i style:width="{pct(i)}%"></i></span>
        {:else}
          <span class="pv-dot" class:sq={poll.multiple} class:on={picked.includes(i)}></span><span class="pv-txt">{o}</span>
        {/if}
      </button>
    {/each}
  </div>
  <div class="pv-foot">
    <span>{wt('ch_poll_votes', { n: poll.voters })}</span>
    {#if !show && poll.multiple}<button type="button" class="pv-link" disabled={!picked.length} onclick={() => onvote(picked)}>{wt('ch_poll_vote')}</button>{/if}
    {#if voted && !poll.closed && !poll.quiz}<button type="button" class="pv-link" onclick={() => { picked = []; onvote([]); }}>{wt('ch_poll_retract')}</button>{/if}
    {#if canClose && !poll.closed}<button type="button" class="pv-link" onclick={onclose}>{wt('ch_poll_close')}</button>{/if}
    {@render children?.()}
  </div>
</div>

<style>
  .pv { display: flex; flex-direction: column; gap: 6px; min-width: 240px; max-width: 360px; }
  .pv-q { font-size: 15px; white-space: pre-wrap; }
  .pv-kind { color: var(--muted); font-size: 12px; margin-top: -3px; }
  .pv-opts { display: flex; flex-direction: column; gap: 4px; }
  .pv-o { position: relative; display: flex; align-items: center; gap: 10px; border: 0; background: none; color: inherit; font: inherit; text-align: left; padding: 6px 2px 10px; cursor: pointer; border-radius: 8px; }
  .pv-o:not(.show):hover { background: color-mix(in srgb, var(--text) 6%, transparent); }
  .pv-o.show { cursor: default; }
  .pv-dot { flex: none; width: 18px; height: 18px; border-radius: 50%; border: 2px solid var(--muted); }
  .pv-dot.sq { border-radius: 5px; }
  .pv-dot.on { background: var(--accent); border-color: var(--accent); }
  .pv-pct { flex: none; width: 38px; font-weight: 700; font-size: 13px; text-align: right; }
  .pv-txt { flex: 1; min-width: 0; font-size: 14px; display: flex; align-items: center; gap: 6px; }
  .pv-tick { width: 14px; height: 14px; border-radius: 50%; background: var(--accent); flex: none; mask: radial-gradient(circle, #000 60%, transparent 62%); }
  .pv-bar { position: absolute; left: 50px; right: 2px; bottom: 3px; height: 4px; border-radius: 2px; background: color-mix(in srgb, var(--text) 8%, transparent); }
  .pv-bar i { display: block; height: 100%; border-radius: 2px; background: var(--accent); }
  .pv-o.right .pv-bar i, .pv-o.right .pv-tick { background: var(--good); }
  .pv-o.wrong .pv-bar i, .pv-o.wrong .pv-tick { background: var(--bad); }
  .pv-foot { display: flex; align-items: center; gap: 12px; font-size: 12.5px; color: var(--muted); flex-wrap: wrap; }
  .pv-link { border: 0; background: none; padding: 0; color: var(--accent-ink, var(--accent)); font: inherit; font-weight: 600; cursor: pointer; }
  .pv-link:disabled { opacity: .5; cursor: default; }
</style>
