<script lang="ts">
  // Окно «Обнулить время»: из какого лимита, сколько минут и почему. Сразу видно, сколько станет после. Открывают руководитель сотрудника и администратор.
  import { api } from '../lib/api';
  import Modal from '../components/Modal.svelte';
  import Segmented from '../components/Segmented.svelte';
  import { bt, btErr } from './b18n';
  import type { Clear } from './core';
  let { id, name, used, clears, max, onclose, ondone }: { id: number; name: string; used: { lunch: number; rest: number }; clears: Clear[]; /** сколько минут в день можно списать одному сотруднику; null — без предела */ max: number | null; onclose: () => void; ondone: () => void } = $props();
  type Pot = 'lunch' | 'rest';
  const start = () => (used.rest ? 'rest' : 'lunch') as Pot;
  let pot: Pot = $state(start()), n: number | null = $state(null), reason = $state(''), busy = $state(false), msg = $state('');
  const up = (sec: number) => Math.ceil(sec / 60);
  const room = $derived(max === null ? Infinity : Math.max(0, Math.floor(max - clears.reduce((s, c) => s + c.sec, 0) / 60)));
  const have = $derived(up(used[pot])), top = $derived(Math.min(have, room)), after = $derived(Math.max(0, have - (n ?? 0)));
  const chips = $derived([5, 10, 15, 30].filter((x) => x < top));
  const pick = (p: string) => { pot = p as Pot; n = null; msg = ''; };
  async function save(e: Event) {
    e.preventDefault();
    if (busy || !n) return;
    busy = true; msg = '';
    try { await api.post(`/api/breaks/person/${id}/clear`, { pot, minutes: n, reason }); ondone(); onclose(); } catch (x) { msg = btErr(x); ondone(); }
    busy = false;
  }
</script>

<Modal {onclose}>
  <form onsubmit={save}>
    <h2>{bt('clear')}</h2>
    <p class="muted">{name}</p>
    <Segmented label={bt('clearPot')} value={pot} onchange={pick} options={(['lunch', 'rest'] as const).map((k) => ({ id: k, label: bt(k) }))} />
    {#if !have}<p>{bt('e_nothing')}</p>
    {:else if !top}<p class="bad">{bt('e_clear_cap')}</p>
    {:else}
      <div class="lb">{bt('clearHow')}</div>
      <div class="chips">{#each chips as x}<button type="button" class="chip" class:on={n === x} aria-pressed={n === x} onclick={() => (n = x)}>{x} {bt('min')}</button>{/each}<button type="button" class="chip" class:on={n === top} aria-pressed={n === top} onclick={() => (n = top)}>{bt(top === have ? 'clearAll' : 'clearMax')} · {top} {bt('min')}</button></div>
      <label>{bt('clearOwn')}<input type="number" min="1" max={top} step="1" required bind:value={n} /></label>
      {#if max !== null}<p class="muted small">{bt('clearRoom')}: {room} {bt('min')}</p>{/if}
      <div class="res" aria-live="polite"><span>{bt(pot)}</span><b>{have} {bt('min')}</b><span aria-hidden="true">→</span><b class="ok">{after} {bt('min')}</b></div>
      <label class="col">{bt('reason')}<input type="text" minlength="3" maxlength="200" required placeholder={bt('clearWhy')} bind:value={reason} /></label>
      <p class="muted small">{bt('clearNote')}</p>
    {/if}
    {#if msg}<p class="bad" role="alert">{msg}</p>{/if}
    <div class="end"><button type="button" class="btn" onclick={onclose}>{bt('cancel')}</button>{#if top}<button class="btn grad" disabled={busy || !n || n > top || reason.trim().length < 3}>{bt('clearOk')}</button>{/if}</div>
  </form>
</Modal>

<style>
  form { display: grid; gap: 14px; justify-items: start; } h2, p { margin: 0; } h2 { font-size: 20px; } h2 + p { margin-top: -10px; } .lb { font-weight: 700; margin-bottom: -6px; }
  .chips { display: flex; flex-wrap: wrap; gap: 8px; } .chip { min-height: 40px; padding: 0 14px; border: 1px solid var(--border); border-radius: 10px; background: var(--card-2); color: var(--text); font: inherit; font-weight: 700; cursor: pointer; } .chip.on { border-color: var(--accent); background: color-mix(in srgb, var(--accent) 18%, var(--card)); color: var(--accent-ink); }
  label { display: flex; align-items: center; gap: 12px; font-weight: 600; } label input[type='number'] { width: 100px; } .col { display: grid; gap: 6px; width: 100%; } .col input { width: 100%; }
  .res { display: flex; align-items: center; gap: 12px; width: 100%; padding: 12px 14px; border-radius: 12px; background: var(--card-2); font-variant-numeric: tabular-nums; } .res span:first-child { flex: 1; } .ok { color: var(--good); } .bad { color: var(--bad); }
  .end { display: flex; justify-content: flex-end; gap: 10px; width: 100%; }
</style>
