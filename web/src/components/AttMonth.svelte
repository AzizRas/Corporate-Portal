<script lang="ts">
  import { dtf } from '../lib/dtf';
  import { api } from '../lib/api';
  import { fmtTime } from '../lib/format';
  import { st } from '../lib/s18n';
  import Skeleton from './Skeleton.svelte';
  import ErrorState from './ErrorState.svelte';
  import { at, hm } from '../team/att18n';
  import '../team/att.css';

  // Календарь месяца: свой (без user) или сотрудника, которого видит руководитель.
  let { user = null }: { user?: number | null } = $props();
  const iso = (d: Date) => d.toISOString().slice(0, 10);
  let month = $state(iso(new Date()).slice(0, 7)), data: any = $state(null), err: unknown = $state(null);
  const load = () => {
    err = null;
    return api.get(`/api/attendance/month?month=${month}${user ? `&user=${user}` : ''}`).then((r) => (data = r)).catch((e) => (err = e));
  };
  $effect(() => { month; user; load(); });
  const shift = (n: number) => { const d = new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)) - 1 + n, 1)); month = iso(d).slice(0, 7); };
  const title = $derived(dtf(st('d1') === 'Du' ? 'uz' : 'ru', { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${month}-01T00:00:00Z`)));
  const lead = $derived(data ? ((new Date(`${data.days[0].day}T00:00:00Z`).getUTCDay() || 7) - 1) : 0);
  const today = iso(new Date());
  const label = (d: any) => d.kind === 'present' && d.first && d.last ? `${fmtTime(d.first)}–${fmtTime(d.last)}` : d.kind === 'present' && d.first ? fmtTime(d.first) : d.kind === 'working' ? `${fmtTime(d.first)} →` : d.kind === 'none' ? '' : at(d.kind === 'pending' ? 'pendingCell' : d.kind);
</script>

<section class="card am">
  <div class="card-head">
    <h3>{title}</h3>
    <div class="am-nav"><button class="btn sm" aria-label={at('prev')} onclick={() => shift(-1)}>‹</button><button class="btn sm" aria-label={at('next')} onclick={() => shift(1)}>›</button></div>
  </div>
  {#if err}<ErrorState error={err} retry={load} />
  {:else if !data}<Skeleton rows={5} />
  {:else}
    <div class="am-sum">
      <div><span class="muted xs">{at('worked')}</span><b>{hm(data.totals.minutes)}</b><span class="muted xs">{at('norm')} {hm(data.totals.planned)}</span></div>
      <div><span class="muted xs">{at('days')}</span><b>{data.totals.present}</b></div>
      <div><span class="muted xs">{at('noExit')}</span><b class:am-warn={data.totals.incomplete}>{data.totals.incomplete}</b></div>
      <div><span class="muted xs">{at('absentDays')}</span><b class:am-bad={data.totals.absent}>{data.totals.absent}</b></div>
    </div>
    <div class="am-grid">
      {#each [1, 2, 3, 4, 5, 6, 7] as n}<span class="am-wd">{st('d' + n)}</span>{/each}
      {#each Array(lead) as _}<span></span>{/each}
      {#each data.days as d (d.day)}
        <div class="am-day att-cell att-{d.kind}" class:att-today={d.day === today}>
          <span class="am-n">{Number(d.day.slice(8))}</span>
          <span class="am-l">{label(d)}</span>
          {#if d.minutes}<span class="am-h">{hm(d.minutes)}</span>{/if}
        </div>
      {/each}
    </div>
    <p class="muted xs">{at('hint')}</p>
  {/if}
</section>

<style>
  .am-nav { display: flex; gap: 6px; }
  .am-sum { display: grid; grid-template-columns: repeat(auto-fit, minmax(130px, 1fr)); gap: 10px; margin-bottom: 14px; }
  .am-sum > div { display: flex; flex-direction: column; gap: 2px; padding: 10px 12px; border: 1px solid var(--border); border-radius: 14px; }
  .am-sum b { font-size: 22px; line-height: 1.15; }
  .am-warn { color: var(--warn); } .am-bad { color: var(--bad); }
  .am-grid { display: grid; grid-template-columns: repeat(7, minmax(0, 1fr)); gap: 6px; }
  .am-wd { text-align: center; font-size: 12px; color: var(--muted); padding: 2px 0; }
  .am-day { flex-direction: column; align-items: flex-start; justify-content: flex-start; gap: 1px; min-height: 66px; padding: 6px 8px; text-align: left; }
  .am-n { font-size: 12px; opacity: .75; }
  .am-l { font-size: 11px; font-weight: 600; }
  .am-h { font-size: 11px; opacity: .85; }
</style>
