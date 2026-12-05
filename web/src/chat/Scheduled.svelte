<script lang="ts">
  // Отложенные сообщения: выбор времени и список запланированного в этом чате (отправить сейчас, перенести, удалить).
  import { app } from '../lib/state.svelte';
  import { wt } from '../lib/w18n';
  import Icon from '../components/Icon.svelte';
  import { plainText } from './rich';
  let { mode, items = [], onclose, onpick, onsendnow, ondelete }: {
    mode: 'pick' | 'list'; items?: any[]; onclose: () => void; onpick?: (at: Date, silent: boolean) => void; onsendnow?: (it: any) => void; ondelete?: (it: any) => void;
  } = $props();
  const pad = (n: number) => String(n).padStart(2, '0');
  const local = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
  const inHour = new Date(Date.now() + 3600_000); inHour.setSeconds(0, 0);
  let when = $state(local(inHour)), silent = $state(false);
  const at = $derived(new Date(when));
  const valid = $derived(!Number.isNaN(at.getTime()) && at.getTime() > Date.now() + 30_000);
  function preset(k: 'hour' | 'evening' | 'morning') {
    const d = new Date(); d.setSeconds(0, 0);
    if (k === 'hour') d.setTime(d.getTime() + 3600_000);
    else if (k === 'evening') { d.setHours(18, 0); if (d.getTime() < Date.now() + 60_000) d.setDate(d.getDate() + 1); }
    else { d.setDate(d.getDate() + 1); d.setHours(9, 0); }
    when = local(d);
  }
  const fmt = (iso: string) => new Intl.DateTimeFormat(app.lang === 'uz' ? 'uz' : 'ru', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }).format(new Date(iso));
</script>

<svelte:window onkeydown={(e) => { if (e.key === 'Escape') onclose(); }} />
<div class="sc-back" role="presentation" onclick={(e) => { if (e.target === e.currentTarget) onclose(); }}>
  <div class="sc" role="dialog" aria-modal="true" aria-label={mode === 'pick' ? wt('ch_schedule') : wt('ch_scheduled')}>
    <header><h3>{mode === 'pick' ? wt('ch_schedule') : wt('ch_scheduled')}</h3><button type="button" class="ch-ib" aria-label={wt('ch_close')} onclick={onclose}><Icon name="close" /></button></header>
    {#if mode === 'pick'}
      <div class="sc-presets">
        <button type="button" class="btn sm" onclick={() => preset('hour')}>{wt('ch_sch_hour')}</button>
        <button type="button" class="btn sm" onclick={() => preset('evening')}>{wt('ch_sch_evening')}</button>
        <button type="button" class="btn sm" onclick={() => preset('morning')}>{wt('ch_sch_morning')}</button>
      </div>
      <input type="datetime-local" bind:value={when} min={local(new Date())} aria-label={wt('ch_schedule')} />
      <label class="sc-chk"><input type="checkbox" bind:checked={silent} />{wt('ch_send_silent')}</label>
      <div class="sc-acts">
        <button type="button" class="btn sm" onclick={onclose}>{wt('ch_back')}</button>
        <button type="button" class="btn sm grad" disabled={!valid} onclick={() => onpick?.(at, silent)}>{valid ? wt('ch_sch_send_at', { t: fmt(at.toISOString()) }) : wt('ch_schedule')}</button>
      </div>
    {:else}
      {#each items as it (it.id)}
        <div class="sc-row">
          <div class="sc-txt"><time>{fmt(it.send_at)}{it.silent ? ` · ${wt('ch_silent_short')}` : ''}</time><span>{plainText(it.body)}</span></div>
          <button type="button" class="btn sm" onclick={() => onsendnow?.(it)}>{wt('ch_send_now')}</button>
          <button type="button" class="ch-ib" aria-label={wt('ch_delete')} onclick={() => ondelete?.(it)}><Icon name="close" /></button>
        </div>
      {:else}<p class="sc-empty">{wt('ch_media_none')}</p>{/each}
    {/if}
  </div>
</div>

<style>
  .sc-back { position: fixed; inset: 0; z-index: 90; background: rgba(0,0,0,.45); display: grid; place-items: center; padding: 16px; }
  .sc { width: min(420px, 100%); max-height: 90vh; overflow-y: auto; background: var(--card); color: var(--text); border: 1px solid var(--border); border-radius: 16px; padding: 14px 18px 16px; display: flex; flex-direction: column; gap: 10px; box-shadow: 0 20px 50px rgba(0,0,0,.4); }
  header { display: flex; align-items: center; }
  header h3 { flex: 1; margin: 0; font-size: 17px; }
  .sc-presets { display: flex; gap: 6px; flex-wrap: wrap; }
  .sc-chk { display: flex; align-items: center; gap: 10px; font-size: 14px; cursor: pointer; }
  .sc-chk input { width: 17px; height: 17px; accent-color: var(--accent); }
  .sc-acts { display: flex; justify-content: flex-end; gap: 8px; }
  .sc-row { display: flex; align-items: center; gap: 8px; border: 1px solid var(--border); border-radius: 12px; padding: 8px 6px 8px 12px; }
  .sc-txt { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 2px; }
  .sc-txt time { font-size: 12px; color: var(--accent-ink, var(--accent)); font-weight: 600; }
  .sc-txt span { font-size: 14px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .sc-empty { color: var(--muted); text-align: center; }
</style>
