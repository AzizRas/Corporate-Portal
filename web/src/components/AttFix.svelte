<script lang="ts">
  import { api, ApiError } from '../lib/api';
  import { fmtTime } from '../lib/format';
  import { st } from '../lib/s18n';
  import Modal from './Modal.svelte';
  import { at } from '../team/att18n';

  // «Запросить исправление» и список своих запросов. onsent — обновить то, что показано рядом (календарь, часы).
  let { onsent = () => {}, startDate = '' }: { onsent?: () => void; startDate?: string } = $props();
  const iso = (d: Date) => d.toISOString().slice(0, 10);
  const days = Array.from({ length: 8 }, (_, i) => iso(new Date(Date.now() - i * 864e5)));
  let open = $state(false), mine: any[] = $state([]), busy = $state(false), err = $state(''), ok = $state('');
  let date = $state(startDate || days[1]), kind = $state<'in' | 'out'>('out'), time = $state('18:00'), reason = $state('');
  const load = () => api.get('/api/attendance/corrections/mine').then((r) => (mine = r.items)).catch(() => {});
  load();
  const dayLabel = (d: string) => `${Number(d.slice(8))} ${st('d' + (new Date(`${d}T00:00:00Z`).getUTCDay() || 7))}`;
  const stText = (s: string) => at({ pending: 'stPending', approved: 'stApproved', rejected: 'stRejected', cancelled: 'stCancelled' }[s as 'pending'] ?? 'stPending');

  async function send() {
    busy = true; err = '';
    try {
      await api.post('/api/attendance/corrections', { date, kind, time, reason });
      open = false; reason = ''; ok = at('fixSent'); setTimeout(() => (ok = ''), 4000);
      await load(); onsent();
    } catch (e) { const k = `e_${e instanceof ApiError ? e.code : ''}`; err = at(k) === k ? at('e_generic') : at(k); }
    finally { busy = false; }
  }
  async function cancel(id: number) { await api.post(`/api/attendance/corrections/${id}/cancel`); await load(); }
</script>

<div class="fx">
  <div class="fx-head">
    <b>{at('fixMine')}</b>
    <button class="btn sm grad" onclick={() => { open = true; err = ''; }}>{at('fix')}</button>
  </div>
  {#if ok}<div class="alert ok">{ok}</div>{/if}
  {#each mine.slice(0, 6) as c (c.id)}
    <div class="fx-row">
      <span>{dayLabel(c.work_date)} · {c.kind === 'in' ? at('fixIn') : at('fixOut')} {fmtTime(c.at)}</span>
      <span class="chip sm" class:grad={c.status === 'approved'}>{stText(c.status)}</span>
      {#if c.status === 'pending'}<button class="g-act" onclick={() => cancel(c.id)}>{at('fixCancel')}</button>{/if}
    </div>
  {:else}<p class="muted xs">{at('fixNone')}</p>{/each}
</div>

{#if open}
  <Modal onclose={() => (open = false)}>
    <h2>{at('fixTitle')}</h2>
    <div class="stack">
      <label class="f">{at('fixDate')}<select bind:value={date}>{#each days as d}<option value={d}>{dayLabel(d)} · {d.slice(8)}.{d.slice(5, 7)}</option>{/each}</select></label>
      <div class="f"><span>{at('fixKind')}</span>
        <div class="row"><button type="button" class="chip" class:on={kind === 'in'} aria-pressed={kind === 'in'} onclick={() => (kind = 'in')}>{at('fixIn')}</button><button type="button" class="chip" class:on={kind === 'out'} aria-pressed={kind === 'out'} onclick={() => (kind = 'out')}>{at('fixOut')}</button></div>
      </div>
      <label class="f">{at('fixTime')}<input type="time" bind:value={time} /></label>
      <label class="f">{at('fixReason')}<textarea rows="3" maxlength="500" placeholder={at('fixReasonPh')} bind:value={reason}></textarea></label>
      <p class="muted small">{at('fixHint')}</p>
      {#if err}<div class="alert">{err}</div>{/if}
      <div class="row"><button class="btn" onclick={() => (open = false)}>{at('cancel')}</button><button class="btn grad" disabled={busy || !reason.trim()} onclick={send}>{at('fixSend')}</button></div>
    </div>
  </Modal>
{/if}

<style>
  .fx { display: flex; flex-direction: column; gap: 8px; margin-top: 12px; padding-top: 12px; border-top: 1px solid var(--border); }
  .fx-head { display: flex; justify-content: space-between; align-items: center; gap: 8px; }
  .fx-row { display: flex; align-items: center; gap: 8px; font-size: 14px; flex-wrap: wrap; }
  .fx-row > span:first-child { flex: 1; min-width: 0; }
</style>
