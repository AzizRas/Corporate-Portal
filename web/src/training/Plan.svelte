<script lang="ts">
  import Icon from '../components/Icon.svelte';
  import { api } from '../lib/api';
  import { fmtDate, initials } from '../lib/format';
  import { go } from '../lib/state.svelte';
  import { tt, lf, tkind, verdictLabel, KIND_SVG } from './tr18n';
  import { T, loadMe } from './store.svelte';
  import Days from './Days.svelte';

  // «Мой старт» стажёра: где я сейчас, что делать дальше, кто наставник, дни плана.
  const me = $derived(T.me);
  const en = $derived(me?.enrollment);
  const pr = $derived(me?.progress);
  const plan = $derived(me?.plan);
  let busy = $state(false), dmBusy = $state(false);
  async function enroll() { busy = true; try { await api.post('/api/training/enroll'); await loadMe(true); } finally { busy = false; } }
  async function writeMentor() {
    if (!en?.mentor || dmBusy) return;
    dmBusy = true;
    try { const r = await api.post<{ channel: string }>('/api/chat/dm', { user_id: en.mentor.id }); go(`/chat/${encodeURIComponent(r.channel)}`); }
    finally { dmBusy = false; }
  }

  // этап пути: 0 — уроки, 1 — интервью «готов ли к линии», 2 — ждёт допуска, 3 — допущен
  const stage = $derived(!en ? 0 : en.cleared_at ? 3 : me.next ? 0 : me.readiness?.verdict === 'ready' || en.recommended_at ? 2 : 1);
  const STAGES = ['stage_learn', 'stage_interview', 'stage_clear'];
  const R = 34, C = 2 * Math.PI * R;
  const lastDate = $derived(me?.days?.length ? me.days[me.days.length - 1].date : null);
</script>

{#if !me.enrolled}
  <div class="card hl tr-enroll">
    <h2>{tt('enroll_h')}</h2>
    <p class="muted">{tt('enroll_t')}</p>
    {#if me.default_course}<p><b>{lf(me.default_course, 'title')}</b></p>{/if}
    <button class="btn grad" disabled={busy || !me.default_course} onclick={enroll}>{tt('enroll_btn')}</button>
  </div>
{:else}
  {#if plan && !plan.started}
    <section class="card tr-soon">
      <h2>{tt('starts_h', { d: fmtDate(plan.starts_on) })}</h2>
      <p class="muted">{tt('starts_t', { n: pr.days_total })}</p>
    </section>
  {/if}

  <section class="card hl tr-hero2">
    <div class="tr-ring" role="img" aria-label="{pr.pct}%">
      <svg viewBox="0 0 80 80" aria-hidden="true"><circle cx="40" cy="40" r={R} class="bg" /><circle cx="40" cy="40" r={R} class="fg" stroke-dasharray={C} stroke-dashoffset={C * (1 - pr.pct / 100)} /></svg>
      <b>{pr.pct}%</b>
    </div>
    <div class="tr-hero2-main">
      <span class="muted small">{lf(me.course, 'title')}</span>
      <h2>{en.cleared_at ? tt('cleared') : tt('day_of_h', { n: pr.day, m: pr.days_total })}</h2>
      <div class="tr-chips2">
        {#if plan?.started && !en.cleared_at && me.next}{#if plan.behind > 0}<span class="chip tr-chip-warn">{tt('behind', { n: plan.behind })}</span>{:else}<span class="chip tr-chip-ok">{tt('on_plan')}</span>{/if}{/if}
        {#if en.recommended_at && !en.cleared_at}<span class="chip tr-chip-warn">{tt('recommended')}</span>{/if}
        <span class="chip">{tt('lessons_done', { n: pr.done, m: pr.total })}</span>
        {#if me.ai}<span class="chip tr-chip-ai">✦ {tt('ai_on')}</span>{/if}
      </div>
    </div>
    <div class="tr-hero2-go">
      {#if me.next}
        <a class="tr-nextcard" href="#/training/lesson/{me.next.id}">
          <span class="tr-i" aria-hidden="true"><Icon name={KIND_SVG[me.next.kind] ?? 'news'} /></span>
          <span class="tr-nextcard-t"><small class="muted">{tt('next_step')} · {tt('day', { n: me.next.day })} · {tkind(me.next.kind)}</small><b>{lf(me.next, 'title')}</b></span>
        </a>
        <a class="btn grad" href="#/training/lesson/{me.next.id}">{pr.done ? tt('continue') : tt('start')}</a>
      {:else if !en.cleared_at}
        <p class="small">{tt('all_done')}</p>
        <a class="btn grad" href="#/training/ready">{tt('go_ready')}</a>
      {/if}
    </div>
  </section>

  <ol class="tr-path" aria-label={tt('path_h')}>
    {#each STAGES as s, i}
      <li class:done={stage > i} class:now={stage === i}>
        <span class="tr-path-dot" aria-hidden="true">{#if stage > i}<Icon name="check" />{:else}{i + 1}{/if}</span>
        <span><b>{tt(s)}</b>{#if stage === i}<small>{tt('stage_now')}</small>{/if}</span>
      </li>
    {/each}
  </ol>

  <div class="tr-cols">
    <div class="tr-main">
      <Days days={me.days} cur={pr.day} nextId={me.next?.id ?? null} />
    </div>
    <aside class="tr-side">
      <section class="card tr-mentor">
        <h3>{tt('mentor')}</h3>
        {#if en.mentor}
          <div class="tr-mentor-p"><span class="tr-ava" aria-hidden="true">{initials(en.mentor.name)}</span><span><b>{en.mentor.name}</b><small class="muted">{tt('mentor_role')}</small></span></div>
          <button class="btn" disabled={dmBusy} onclick={writeMentor}><span class="tr-i sm" aria-hidden="true"><Icon name="chat" /></span>{tt('write')}</button>
        {:else}<p class="muted small">{tt('mentor_none_t')}</p>{/if}
      </section>
      <a class="card tr-tile2" href="#/training/trainer">
        <span class="tr-i" aria-hidden="true"><Icon name="chat-bubbles" /></span>
        <span><b>{tt('tile_trainer')}</b><small class="muted">{tt('tile_trainer_v', { n: me.trainer.tried, m: me.trainer.total, b: me.trainer.best })}</small></span>
      </a>
      <a class="card tr-tile2" href="#/training/ready">
        <span class="tr-i" aria-hidden="true"><Icon name="target" /></span>
        <span><b>{tt('tile_ready')}</b>
          {#if me.readiness}<small><b class="tr-v-{me.readiness.verdict}">{verdictLabel(me.readiness.verdict)}</b> · {tt('tile_ready_v', { n: me.readiness.score })}</small>
          {:else}<small class="muted">{tt('tile_ready_none')}</small>{/if}</span>
      </a>
      {#if plan && lastDate}
        <section class="card tr-dates"><h3>{tt('deadline_h')}</h3><p class="small">{tt('plan_dates', { a: fmtDate(plan.starts_on), b: fmtDate(lastDate) })}</p>
          {#if en.cleared_at && en.cleared_by}<p class="muted small">{tt('cleared_by', { name: en.cleared_by })}</p>{:else if en.recommended_at && en.recommended_by}<p class="muted small">{tt('recommended_by', { name: en.recommended_by })}</p>{/if}
        </section>
      {/if}
    </aside>
  </div>
{/if}
