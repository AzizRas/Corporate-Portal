<script lang="ts">
  import Icon from '../components/Icon.svelte';
  import { api } from '../lib/api';
  import { fmtDate, fmtDay } from '../lib/format';
  import { tt, lf, BADGE_LOOK } from './tr18n';
  import { T, loadMe } from './store.svelte';

  // «Мой старт» стажёра (макет 1a): стажировка с кольцом прогресса и путём из 5 этапов, достижения, все мои курсы.
  // Дни и уроки — на странице курса (#/training/course), значки — #/training/badges.
  const me = $derived(T.me);
  const en = $derived(me?.enrollment);
  const pr = $derived(me?.progress);
  const plan = $derived(me?.plan);
  let busy = $state(false);
  async function enroll() { busy = true; try { await api.post('/api/training/enroll'); await loadMe(true); } finally { busy = false; } }

  const R = 44, C = 2 * Math.PI * R;
  const today = new Date().toISOString();
  const interviewDone = $derived(!!en && (me.readiness?.verdict === 'ready' || !!en.recommended_at || !!en.cleared_at));
  // этапы пути: состояние done / now / next и подпись под полосой
  const steps = $derived.by(() => {
    if (!en) return [];
    const learnDone = !me.next;
    return [
      { t: tt('stage_learn'), st: learnDone ? 'done' : 'now', sub: learnDone ? tt('st_learn_done') : tt('st_learn_now', { n: pr.day, m: pr.days_total }), href: '#/training/course' },
      { t: tt('stage_interview'), st: interviewDone ? 'done' : learnDone ? 'now' : 'next',
        sub: me.readiness ? tt('st_int_done', { n: me.readiness.score }) : learnDone ? tt('st_int_now') : tt('st_int_wait'), href: '#/training/ready' },
      { t: tt('stage_clear'), st: en.cleared_at ? 'done' : interviewDone ? 'now' : 'next', sub: en.cleared_at ? tt('st_clear_done') : tt('st_clear_wait'), href: null },
      { t: tt('stage_prob'), st: en.cleared_at ? 'now' : 'next', sub: me.probation_end ? tt('st_prob', { d: fmtDay(me.probation_end) }) : tt('st_prob_none'), href: null },
      { t: tt('stage_staff'), st: 'next', sub: '', href: null },
    ];
  });
  const badges = $derived((me?.badges ?? []) as { key: string; got: boolean; at: string | null }[]);
  const got = $derived(badges.filter((b) => b.got));
  const fullDays = $derived((me?.days ?? []).filter((d: any) => d.lessons.length && d.lessons.every((l: any) => l.status === 'done')).length);
</script>

{#if !me.enrolled}
  <div class="card hl tr-enroll">
    <h2>{tt(me.can_enroll ? 'enroll_h' : 'tm_employee_courses')}</h2>
    {#if me.can_enroll}<p class="muted">{tt('enroll_t')}</p>{/if}
    {#if me.can_enroll && me.default_course}<p><b>{lf(me.default_course, 'title')}</b></p>{/if}
    {#if me.can_enroll}<button class="btn grad" disabled={busy || !me.default_course} onclick={enroll}>{tt('enroll_btn')}</button>{:else}<a class="btn" href="#/training/courses">{tt('tm_employee_courses')}</a>{/if}
  </div>
{:else}
  {#if plan && !plan.started}
    <section class="card tr-soon">
      <h2>{tt('starts_h', { d: fmtDate(plan.starts_on) })}</h2>
      <p class="muted">{tt('starts_t', { n: pr.days_total })}</p>
    </section>
  {/if}

  <section class="tr-intern" aria-label={tt('chip_intern')}>
    <div class="tr-intern-top">
      <div class="tr-ring" role="img" aria-label="{pr.pct}%">
        <svg viewBox="0 0 104 104" aria-hidden="true"><circle cx="52" cy="52" r={R} class="bg" /><circle cx="52" cy="52" r={R} class="fg" stroke-dasharray={C} stroke-dashoffset={C * (1 - pr.pct / 100)} /></svg>
        <span><b>{pr.pct}%</b><small>{pr.done}/{pr.total}</small></span>
      </div>
      <div class="tr-intern-m">
        <div class="tr-tags">
          <span class="tr-tag a">{tt('chip_intern')}</span>
          {#if plan?.started && !en.cleared_at && me.next}{#if plan.behind > 0}<span class="tr-tag y">{tt('behind', { n: plan.behind })}</span>{:else}<span class="tr-tag g">{tt('on_plan')}</span>{/if}{/if}
          {#if en.recommended_at && !en.cleared_at}<span class="tr-tag y">{tt('recommended')}</span>{/if}
        </div>
        <h2>{lf(me.course, 'title')}</h2>
        <p class="muted">{tt('day_of_h', { n: pr.day, m: pr.days_total })}{' · '}{tt('today_d', { d: fmtDay(today) })}{#if en.mentor}{' · '}{tt('mentor_is', { name: '' })}<b class="tr-strong">{en.mentor.name}</b>{/if}</p>
      </div>
      {#if me.next}
        <a class="tr-cta" href="#/training/lesson/{me.next.id}"><small>{pr.done ? tt('cont_short') : tt('start')}</small><b>{lf(me.next, 'title')}</b></a>
      {:else if !en.cleared_at}
        <a class="tr-cta" href="#/training/ready"><small>{tt('stage_interview')}</small><b>{tt('go_ready')}</b></a>
      {/if}
    </div>
    <ol class="tr-steps" aria-label={tt('path_h')}>
      {#each steps as s}
        <li class={s.st}>
          {#if s.href}<a href={s.href}><i></i><b>{s.t}</b><small>{s.sub}&nbsp;</small></a>
          {:else}<i></i><b>{s.t}</b><small>{s.sub}&nbsp;</small>{/if}
        </li>
      {/each}
    </ol>
  </section>

  {#if me.pulse?.due}
    <a class="card tr-pulsecard" href="#/training/pulse">
      <span class="tr-badge-i lg tr-bc-r" aria-hidden="true"><Icon name="heart" /></span>
      <span><b>{tt('pulse_card_h')}</b><small class="muted">{tt('pulse_card_t', { n: me.pulse.due })}</small></span>
      <span class="btn grad">{tt('pulse_go')}</span>
    </a>
  {/if}

  {#if badges.length}
    <a class="tr-ach" href="#/training/badges">
      <span class="tr-ach-m">
        <b>{tt('ach_h')} · {tt('level_of', { n: Math.min(fullDays + 1, pr.days_total), m: pr.days_total })}</b>
        <span class="tr-lvl" aria-hidden="true">{#each me.days as _, i}<i class:ok={i < fullDays} class:cur={i === fullDays}></i>{/each}</span>
        <small class="muted">{tt('badges_n', { n: got.length, m: badges.length })}</small>
      </span>
      <span class="tr-ach-b" aria-hidden="true">
        {#each got.slice(-4) as b}<span class="tr-badge-i tr-bc-{BADGE_LOOK[b.key]?.c ?? 'a'}"><Icon name={BADGE_LOOK[b.key]?.icon ?? 'trophy'} /></span>{/each}
      </span>
      <span class="tr-ach-go">{tt('all_badges')}<Icon name="chev" /></span>
    </a>
  {/if}

  <section class="tr-csec">
    <h3>{tt('all_courses')}</h3>
    <div class="tr-cgrid">
      <a class="tr-ccard" href="#/training/course">
        <span class="tr-cover a" aria-hidden="true"><Icon name="training" /></span>
        <span class="tr-ccard-b">
          <b>{lf(me.course, 'title')}</b>
          <small class="muted">{tt('lessons_n', { n: pr.total })}</small>
          <span class="tr-bar sm"><i style:width={`${pr.pct}%`}></i></span>
          <small class="muted">{tt('pct_day', { p: pr.pct, n: pr.day })}</small>
        </span>
      </a>
    </div>
  </section>
{/if}
