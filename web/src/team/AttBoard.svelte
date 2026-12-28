<script lang="ts">
  import WideScroll from '../components/WideScroll.svelte';
  import { alertBox } from '../lib/dialog.svelte';
  import { api } from '../lib/api';
  import { fmtTime } from '../lib/format';
  import { st } from '../lib/s18n';
  import Skeleton from '../components/Skeleton.svelte';
  import ErrorState from '../components/ErrorState.svelte';
  import EmptyState from '../components/EmptyState.svelte';
  import { at } from './att18n';
  import './att.css';

  const iso = (d: Date) => d.toISOString().slice(0, 10);
  const add = (s: string, n: number) => iso(new Date(Date.parse(`${s}T00:00:00Z`) + n * 864e5));
  const mondayOf = (s: string) => { const d = new Date(`${s}T00:00:00Z`).getUTCDay() || 7; return add(s, 1 - d); };
  const nowDay = iso(new Date());

  let from = $state(mondayOf(nowDay)), data: any = $state(null), err: unknown = $state(null), busy = $state(true);
  const load = () => {
    busy = true; err = null;
    return api.get(`/api/attendance/board?from=${from}&to=${add(from, 6)}`).then((r) => (data = r)).catch((e) => (err = e)).finally(() => (busy = false));
  };
  $effect(() => { from; load(); });
  // исправления отметок, которые ждут решения этого руководителя
  let fixes: any[] = $state([]);
  const loadFixes = () => api.get('/api/attendance/corrections/team').then((r) => (fixes = r.items)).catch(() => (fixes = []));
  loadFixes();
  async function decideFix(id: number, approve: boolean) { try { await api.post(`/api/attendance/corrections/${id}/decide`, { approve }); } catch (e: any) { await alertBox(at(e?.code === 'month_closed' ? 'e_month_closed' : 'e_generic')); } await Promise.all([loadFixes(), load()]); }
  const fixDay = (d: string) => `${d.slice(8)}.${d.slice(5, 7)}`;
  const move = (n: number) => (from = add(from, n * 7));

  const c = (k: string) => data?.counts?.[k] ?? 0;
  const label = (d: any) => {
    if (d.kind === 'present') return d.first && d.last ? `${fmtTime(d.first)}–${fmtTime(d.last)}` : d.first ? fmtTime(d.first) : at('present');
    if (d.kind === 'working') return `${fmtTime(d.first)} →`;
    if (d.kind === 'pending') return at('pendingCell');
    return d.kind === 'none' ? '·' : at(d.kind);
  };
  const dayHead = (day: string) => `${st('d' + (new Date(`${day}T00:00:00Z`).getUTCDay() || 7))} ${Number(day.slice(8))}`;
  const cols = $derived(data ? Array.from({ length: 7 }, (_, i) => add(data.from, i)) : []);
</script>

<section class="card ab">
  <div class="card-head">
    <h3>{at('title')}</h3>
    <div class="ab-nav">
      <button class="btn sm" aria-label={at('prev')} onclick={() => move(-1)}>‹</button>
      <button class="btn sm" onclick={() => (from = mondayOf(nowDay))}>{at('thisWeek')}</button>
      <button class="btn sm" aria-label={at('next')} onclick={() => move(1)}>›</button>
    </div>
  </div>
  {#if err}<ErrorState error={err} retry={load} />
  {:else if !data}<Skeleton rows={5} />
  {:else if !data.people.length}<EmptyState title={at('empty')} />
  {:else}
    <div class="ab-kpi">
      <div><span class="muted xs">{at('came')}</span><b class="ab-ok">{c('present') + c('working')}<small> {at('of')} {data.total}</small></b></div>
      <div><span class="muted xs">{at('notYet')}</span><b class="ab-bad">{c('not_yet') + c('absent')}</b></div>
      <div><span class="muted xs">{at('away')}</span><b>{c('vacation') + c('sick')}</b></div>
      <div><span class="muted xs">{at('pending')}</span><b class="ab-warn">{c('pending')}</b></div>
    </div>
    {#if fixes.length}
      <div class="ab-fix">
        <b>{at('fixQueue')} · {fixes.length}</b>
        {#each fixes as f (f.id)}
          <div class="ab-fix-row">
            <span><b>{f.name}</b> · {fixDay(f.work_date)} · {f.kind === 'in' ? at('fixIn') : at('fixOut')} {fmtTime(f.at)}<br /><span class="muted xs">«{f.reason}»</span></span>
            <span class="row"><button class="btn sm grad" onclick={() => decideFix(f.id, true)}>{at('approve')}</button><button class="btn sm" onclick={() => decideFix(f.id, false)}>{at('reject')}</button></span>
          </div>
        {/each}
      </div>
    {/if}
    <WideScroll class={busy ? 'ab-scroll ab-busy' : 'ab-scroll'} head=".ab-head">
      <div class="ab-grid ab-head"><span>{at('person')}</span>{#each cols as d}<span class="ab-day" class:att-today={d === data.today}>{dayHead(d)}</span>{/each}</div>
      {#each data.people as p (p.id)}
        <div class="ab-grid">
          <a class="ab-name" href="#/team/{p.id}"><b>{p.name}</b><span class="muted xs">{p.position}</span></a>
          {#each p.days as d (d.day)}<span class="att-cell att-{d.kind}" class:att-today={d.day === data.today}>{label(d)}</span>{/each}
        </div>
      {/each}
    </WideScroll>
    <p class="muted xs">{at('hint')}</p>
  {/if}
</section>

<style>
  .ab { margin-bottom: 18px; }
  .ab-nav { display: flex; flex-wrap: wrap; gap: 6px; }
  .ab-kpi { display: grid; grid-template-columns: repeat(auto-fit, minmax(130px, 1fr)); gap: 10px; margin-bottom: 14px; }
  .ab-kpi > div { display: flex; flex-direction: column; gap: 2px; padding: 10px 12px; border: 1px solid var(--border); border-radius: 14px; }
  .ab-kpi b { font-size: 26px; line-height: 1.1; }
  .ab-kpi small { font-size: 13px; font-weight: 500; color: var(--muted); }
  .ab-ok { color: var(--good); } .ab-bad { color: var(--bad); } .ab-warn { color: var(--warn); }
  .ab-fix { display: flex; flex-direction: column; gap: 8px; margin-bottom: 14px; padding: 12px 14px; border: 1px solid color-mix(in srgb, var(--warn) 45%, var(--border)); border-radius: 14px; background: color-mix(in srgb, var(--warn) 8%, transparent); }
  .ab-fix-row { display: flex; justify-content: space-between; align-items: center; gap: 10px; flex-wrap: wrap; font-size: 14px; }
  .ab :global(.ab-scroll) { display: flex; flex-direction: column; gap: 6px; }
  .ab :global(.ab-busy) { opacity: .55; }
  .ab-grid { display: grid; grid-template-columns: 180px repeat(7, minmax(78px, 1fr)); gap: 6px; align-items: stretch; min-width: 760px; }
  .ab-head { font-size: 12px; color: var(--muted); }
  .ab-day { text-align: center; padding: 4px 0; border-radius: 8px; }
  .ab-name { display: flex; flex-direction: column; min-width: 0; color: inherit; text-decoration: none; justify-content: center; }
  .ab-name b, .ab-name span { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
</style>
