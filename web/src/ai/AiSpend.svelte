<script lang="ts">
  // Расходы на ИИ за месяц по всей компании: руководителю отдела (#/team/ai) и администратору («Управление → ИИ → Использование»). Только просмотр.
  import WideScroll from '../components/WideScroll.svelte';
  import { api } from '../lib/api';
  import { app } from '../lib/state.svelte';
  import { at } from '../admin/a18n';

  const ROLES = ['mentor', 'analyst', 'editor', 'supervisor', 'trainer', 'search', 'recruiter'];
  let month = $state(''), d: any = $state(null), err = $state(false), seq = 0;
  async function load(m: string) {
    const my = ++seq; err = false;
    try { const r = await api.get('/api/ai/spend' + (m ? `?month=${m}` : '')); if (my === seq) { d = r; month = r.month; } }
    catch { if (my === seq) err = true; }
  }
  load('');

  const money = (n: number) => (n > 0 && n < 1 ? n.toFixed(4) : n.toFixed(2));
  const roleName = (r: string) => (ROLES.includes(r) ? at('ai_role_' + r) : r);
  const unitName = (u: any) => (u.id ? (app.lang === 'uz' && u.name_uz) || u.name_ru : at('ai_s_system'));
  const pct = $derived(d?.budget ? Math.min(100, (d.total.cost / d.budget) * 100) : 0);
  const out = $derived(!!d?.current && d.budget != null && d.total.cost >= d.budget);
  const risk = $derived(!!d?.current && !out && d.budget != null && d.forecast != null && d.forecast > d.budget);
  const hit = $derived(d?.total.calls ? Math.round((d.total.cached / d.total.calls) * 100) : 0);
  const maxDay = $derived(Math.max(0.000001, ...((d?.by_day ?? []) as any[]).map((x) => x.cost)));
</script>

{#snippet table(title: string, head: string, rows: any[], name: (r: any) => string)}
  <div class="card">
    <div class="card-head"><h3>{title}</h3></div>
    {#if !rows.length}<p class="muted">{at('ai_u_none')}</p>
    {:else}
      <WideScroll><table class="table">
        <thead><tr><th>{head}</th><th>{at('ai_u_calls')}</th><th>{at('ai_u_cached')}</th><th>{at('ai_u_cost')}</th><th>{at('ai_s_saved')}, $</th></tr></thead>
        <tbody>{#each rows as r}<tr><td>{name(r)}</td><td>{r.calls}</td><td>{r.cached}</td><td>{money(r.cost)}</td><td>{money(r.saved)}</td></tr>{/each}</tbody>
      </table></WideScroll>
    {/if}
  </div>
{/snippet}

<div class="stack">
  <label class="f sp-month">{at('ai_s_month')}<input type="month" value={month} onchange={(e) => e.currentTarget.value && load(e.currentTarget.value)} /></label>
  {#if err}<div class="alert row wrap"><span>{at('ai_s_err')}</span><button class="btn sm" onclick={() => load(month)}>{at('ai_s_retry')}</button></div>
  {:else if !d}<span class="spin"></span>
  {:else}
    {#if out}<div class="alert">{at('ai_s_out')}</div>{:else if risk}<div class="alert">{at('ai_s_over')}</div>{/if}
    <div class="sp-tiles">
      <div class="card"><span class="muted small">{at('ai_s_spent')}</span><b class="sp-num">${money(d.total.cost)}</b><span class="muted xs">{d.budget != null ? at('ai_s_limit', { x: money(d.budget) }) : at('ai_s_nolimit')}</span>
        {#if d.budget && d.current}<div class="bar" class:good={pct < 80} role="progressbar" aria-label={at('ai_s_spent')} aria-valuenow={Math.round(pct)} aria-valuemin="0" aria-valuemax="100"><i style:width={`${pct}%`}></i></div>{/if}</div>
      <div class="card"><span class="muted small">{at('ai_s_saved')}</span><b class="sp-num">${money(d.total.saved)}</b></div>
      <div class="card"><span class="muted small">{at('ai_s_hit')}</span><b class="sp-num">{hit}%</b><span class="muted xs">{at('ai_s_of', { x: d.total.cached, y: d.total.calls })}</span></div>
      <div class="card"><span class="muted small">{at('ai_s_forecast')}</span><b class="sp-num">{d.forecast != null ? '$' + money(d.forecast) : '—'}</b></div>
    </div>

    <div class="card">
      <div class="card-head"><h3>{at('ai_u_by_day')}</h3></div>
      {#if !d.by_day.length}<p class="muted">{at('ai_u_day_none')}</p>
      {:else}
        <div class="sp-chart" role="img" aria-label={at('ai_u_by_day')}>
          {#each d.by_day as x}<div class="sp-col" title="{x.day}: ${money(x.cost)} · {at('ai_u_calls_n', { n: x.calls })}"><i style:height={`${Math.max(2, (x.cost / maxDay) * 100)}%`}></i></div>{/each}
        </div>
        <div class="sp-ends muted xs"><span>{d.by_day[0].day}</span><span>{d.by_day[d.by_day.length - 1].day}</span></div>
      {/if}
    </div>

    {@render table(at('ai_s_units'), at('ai_s_unit'), d.by_unit, unitName)}
    {@render table(at('ai_s_people'), at('ai_s_person'), d.by_user, (r) => r.name)}
    {@render table(at('ai_u_by_role'), at('ai_u_role'), d.by_role, (r) => roleName(r.role))}
    {@render table(at('ai_s_models'), at('ai_s_model'), d.by_model, (r) => r.model)}
  {/if}
</div>

<style>
  .sp-month { max-width: 220px; }
  .sp-tiles { display: grid; grid-template-columns: repeat(auto-fit, minmax(190px, 1fr)); gap: 12px; }
  .sp-tiles .card { display: flex; flex-direction: column; gap: 4px; }
  .sp-num { font-size: 26px; line-height: 1.2; }
  .sp-chart { display: flex; align-items: flex-end; gap: 3px; height: 120px; border-bottom: 1px solid var(--border); }
  .sp-col { flex: 1; min-width: 0; max-width: 40px; height: 100%; display: flex; align-items: flex-end; }
  .sp-col i { display: block; width: 100%; border-radius: 4px 4px 0 0; background: var(--accent); }
  .sp-ends { display: flex; justify-content: space-between; margin-top: 4px; }
</style>
