<script lang="ts">
  // Обзор обучения для руководителя («Моя команда → Обучение»): 4 показателя и «Нужно внимание» по своей ветке;
  // руководителю отдела ещё «По группам» и «Где чаще ошибаются». Не руководитель (403) — блока нет.
  import { api } from '../lib/api';
  import { tt } from './tr18n';

  let node = $state(''), days = $state('30'), noMentor = $state(false);   // «Без наставника» — только стажёры, которым не назначен наставник
  let d: any = $state(null), busy = $state(false);

  async function load() {
    busy = true;
    try { d = await api.get(`/api/training/team/overview?days=${days}${node ? `&node=${node}` : ''}`); }
    catch { d = null; } finally { busy = false; }
  }
  $effect(() => { void node; void days; load(); });

  const tree = $derived.by(() => {
    const ns: any[] = d?.nodes ?? [], out: { id: number; label: string }[] = [];
    const ids = new Set(ns.map((n) => n.id));
    const walk = (parent: number | null, depth: number) => {
      for (const n of ns.filter((x) => (ids.has(x.parent_id) ? x.parent_id : null) === parent)) { out.push({ id: n.id, label: `${'  '.repeat(depth)}${n.name_ru}` }); walk(n.id, depth + 1); }
    };
    walk(null, 0);
    return out;
  });
  const fmt1 = (x: number | null) => (x == null ? '—' : String(x).replace('.', ','));
  const sigText = (s: any) =>
    s.k === 'pulse' ? tt('lo_s_pulse', { v: s.v }) : s.k === 'behind' ? tt('behind', { n: s.v }) : s.k === 'idle' ? tt('lo_s_idle', { n: s.v }) : s.k === 'note_risk' ? tt('lo_s_risk') : s.k === 'no_mentor' ? tt('lo_s_nomentor') : tt('lo_s_help');
  const sigCls = (s: any) => (s.k === 'pulse' || s.k === 'note_risk' || s.k === 'no_mentor' ? 'bad' : s.k === 'behind' || s.k === 'note_help' ? 'warn' : '');
  const lonely = $derived((d?.attention ?? []).filter((a: any) => a.signals.some((s: any) => s.k === 'no_mentor')).length);
  const att = $derived((d?.attention ?? []).filter((a: any) => !noMentor || a.signals.some((s: any) => s.k === 'no_mentor')));
  const pctCls = (p: number) => (p >= 40 ? 'bad' : p >= 25 ? 'warn' : '');
  const pulseCls = (v: number | null) => (v == null ? '' : v >= 4 ? 'good' : v >= 3 ? 'warn' : 'bad');
</script>

{#if d}
  <section class="tro" aria-label={tt('lo_title')}>
    <div class="tro-head">
      {#if tree.length > 1}<label class="tro-f">{tt('lo_node')}<select bind:value={node}><option value="">{tt('lo_all')}</option>{#each tree as t}<option value={String(t.id)}>{t.label}</option>{/each}</select></label>{/if}
      <label class="tro-f">{tt('lo_period')}<select bind:value={days}><option value="30">{tt('lo_30')}</option><option value="90">{tt('lo_90')}</option></select></label>
    </div>

    <div class="tro-kpis" class:dim={busy}>
      <div class="tro-kpi"><span>{tt('lo_learning')}</span><b>{d.kpi.learning}</b><small class="good">{tt('lo_on_plan', { n: d.kpi.on_plan })}</small></div>
      <div class="tro-kpi"><span>{tt('lo_behind')}</span><b class:warn={d.kpi.behind > 0}>{d.kpi.behind}</b><small class="muted">{tt('lo_behind_sub')}</small></div>
      <div class="tro-kpi"><span>{tt('lo_first')}</span><b>{d.kpi.first_try == null ? '—' : `${d.kpi.first_try}%`}</b><small class="muted">{d.kpi.passes ? tt('lo_passes', { n: d.kpi.passes }) : tt('lo_no_passes')}</small></div>
      <div class="tro-kpi"><span>{tt('lo_overdue')}</span><b class:bad={d.kpi.overdue > 0}>{d.kpi.overdue}</b><small class="muted">{d.kpi.overdue ? tt('lo_overdue_sub', { n: d.kpi.overdue_people }) : tt('lo_in_time')}</small></div>
    </div>

    {#if d.attention.length}
      <div class="card tro-card tro-att on">
        <div class="tro-atth"><b>{tt('lo_att')} · {att.length}</b>
          {#if lonely}<label class="chk xs"><input type="checkbox" bind:checked={noMentor} /> {tt('lo_f_nomentor')} · {lonely}</label>{/if}</div>
        {#each att as a (a.user.id)}
          <a class="tro-line" href="#/team/newbies?u={a.user.id}"><b class="tro-name">{a.user.name}</b><span class="tro-chips">{#each a.signals as s}<span class="tro-chip {sigCls(s)}">{sigText(s)}</span>{/each}</span></a>
        {/each}
        <small class="muted">{tt('lo_att_sub')}</small>
      </div>
    {/if}

    {#if d.deep}
      <div class="tro-row">
        {#if d.groups.length > 1}
          <div class="card tro-card">
            <b>{tt('lo_groups')}</b>
            <div class="tro-grid">
              <span class="muted xs">{tt('lo_g_group')}</span><span class="muted xs">{tt('lo_g_n')}</span><span class="muted xs">{tt('lo_g_pct')}</span><span class="muted xs">{tt('lo_g_pulse')}</span><span class="muted xs">{tt('lo_g_behind')}</span>
              {#each d.groups as g (g.node_id)}
                <span>{g.name_ru}</span><span>{g.interns}</span><b>{g.pct}%</b><b class={pulseCls(g.pulse)}>{fmt1(g.pulse)}</b><span class:warn={g.behind > 0}>{g.behind}</span>
              {/each}
            </div>
          </div>
        {/if}
        {#if d.hard.length}
          <div class="card tro-card">
            <b>{tt('lo_hard')}</b>
            {#each d.hard as h}
              <div class="tro-line"><span><span>{h.q}</span><small class="muted"> · {h.lesson} · {tt('lo_answers', { n: h.n })}</small></span><b class={pctCls(h.pct)}>{h.pct}%</b></div>
            {/each}
            <small class="muted">{tt('lo_hard_sub')}</small>
          </div>
        {/if}
      </div>
    {/if}
  </section>
{/if}
