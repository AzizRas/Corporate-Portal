<script lang="ts">
  // Окно «Уйти до конца смены». ask — просьба заранее, со временем; иначе уход сейчас, причина обязательна.
  import Modal from './Modal.svelte';
  import { REASONS, beforeEnd, mins, mt, nowMin, type DayState } from './mark18n';
  let { d, now, ask = false, onclose, onsend }: { d: DayState; now: number; ask?: boolean; onclose: () => void; onsend: (v: { reason: string; note: string; time?: string }) => Promise<string | void> } = $props();
  const hhmm = (m: number) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
  const left = $derived(beforeEnd(d, now));
  // по умолчанию — через час, ровные полчаса
  const first = () => { const end = nowMin(now) + beforeEnd(d, now); return hhmm(Math.min(end - 1, Math.ceil((nowMin(now) + 60) / 30) * 30)); };
  let reason = $state(''), note = $state(''), time = $state(first()), busy = $state(false), err = $state('');
  const ready = $derived(!!reason && (reason !== 'other' || !!note.trim()) && (!ask || !!time));
  async function send(e: Event) {
    e.preventDefault();
    if (busy || !ready) return;
    busy = true; err = '';
    err = (await onsend({ reason, note, ...(ask ? { time } : {}) })) || '';
    busy = false;
  }
</script>

<Modal {onclose}>
  <form onsubmit={send}>
    <h2>{mt(ask ? 'askTitle' : 'earlyTitle')}</h2>
    <p class="muted">{ask ? mt('askHint') : mt('earlyText', { end: d.shift?.end ?? '', left: mins(left) })}</p>
    {#if ask}<label class="f">{mt('askTime')}<input type="time" required bind:value={time} max={d.shift?.end} /></label>{/if}
    <div class="rs" role="radiogroup" aria-label={mt('noteNeed')}>
      {#each REASONS.filter((r) => !ask || r !== 'boss') as r}<button type="button" role="radio" aria-checked={reason === r} onclick={() => (reason = r)}>{mt(r)}</button>{/each}
    </div>
    {#if reason === 'boss'}<p class="muted small">{mt('bossHint')}</p>{/if}
    {#if reason}<label class="f">{mt(reason === 'other' ? 'noteNeed' : 'note')}<textarea rows="2" maxlength="300" placeholder={mt('notePh')} required={reason === 'other'} bind:value={note}></textarea></label>{/if}
    {#if err}<div class="alert" role="alert">{err}</div>{/if}
    <div class="ft"><button type="button" class="btn" onclick={onclose}>{mt('cancel')}</button><button class="btn grad" disabled={busy || !ready}>{mt(ask ? 'askSend' : 'earlySend')}</button></div>
  </form>
</Modal>

<style>
  form { display: grid; gap: 14px; } h2, p { margin: 0; } .f { margin: 0; } textarea { min-height: 64px; }
  .rs { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; }
  .rs button { min-height: 48px; padding: 8px 14px; border: 1px solid var(--border); border-radius: 12px; background: var(--card-2); color: var(--text); font: inherit; font-weight: 600; line-height: 1.25; text-align: left; cursor: pointer; }
  .rs button:hover { border-color: var(--accent); } .rs button[aria-checked='true'] { border-color: var(--accent); background: var(--nav-on); color: var(--accent-ink); box-shadow: inset 0 0 0 1px var(--accent); }
  .ft { display: flex; justify-content: flex-end; gap: 10px; } .ft .btn { min-height: 46px; }
  @media (max-width: 880px) { .ft { display: grid; grid-template-columns: auto 1fr; } form { padding-bottom: env(safe-area-inset-bottom); } }
</style>
