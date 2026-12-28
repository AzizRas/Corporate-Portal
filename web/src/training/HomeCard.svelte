<script lang="ts">
  // Карточка «Обучение» на главной: стажёр — день плана и следующий урок; сотрудник — обязательные курсы;
  // наставник — его стажёры; руководитель отдела — стажёры своей ветки. Ничего не назначено — карточка просто ведёт к курсам.
  import { api } from '../lib/api';
  import { fmtDate } from '../lib/format';
  import { can } from '../lib/state.svelte';
  import Icon from '../components/Icon.svelte';
  import { tt, lf } from './tr18n-core';
  let d: any = $state(null);
  let ready = $state(false);
  api.get('/api/training/home').then((r) => (d = r)).catch(() => {}).finally(() => (ready = true));
  // повторное обучение: уроки, день N из M; пройдены — ждём, когда руководитель вернёт на линию
  let rt: any = $state(null);
  api.get('/api/retraining/me').then((r) => (rt = r.active)).catch(() => {});
  const rtNext = $derived(rt?.lessons.find((l: any) => !l.done));
  const I = $derived(d?.intern), R = $derived(d?.required), M = $derived(d?.mentor), L = $derived(d?.lead);
</script>

{#snippet eye(note: string)}<span class="hm-eyeline"><Icon inline name="training" /> {tt('hm_learn')}{#if note}&nbsp;· {note}{/if}</span>{/snippet}

{#if rt}
  <a class="card hm-course" href={rtNext ? `#/training/lesson/${rtNext.id}` : '#/training'}>
    {@render eye(tt('day_of', { n: rt.day, m: rt.days }))}
    <h2>{tt('rt_title')}</h2>
    {#if rtNext}<p>{tt('hm_next')}: <b>{lf(rtNext, 'title')}</b> · {rt.done}/{rt.lessons.length}</p>{:else}<p>{tt('rt_done')}</p>{/if}
    <p>{tt('rt_early', { d: fmtDate(rt.due_on) })}</p>
    <div class="pk-prog"><i style:width={`${rt.lessons.length ? (rt.done / rt.lessons.length) * 100 : 0}%`}></i></div>
    {#if rtNext}<span class="pk-lnk">{tt('hm_continue')} →</span>{/if}
  </a>
{/if}
{#if I}
  <a class="card hm-course" href={I.pulse ? '#/training/pulse' : '#/training'}>
    {@render eye(I.started ? tt('day_of', { n: I.day, m: I.days }) : tt('sv_not_started_t', { d: fmtDate(I.starts_on) }))}
    <h2>{I.program ? tt('hm_plan') : lf(I, 'title')}</h2>
    <p>{#if I.pulse}{tt('hm_pulse')}{:else if I.next}{tt('hm_next')}: <b>{lf(I.next, 'title')}</b>{:else}{tt('hm_all_done')}{/if}</p>
    <div class="pk-prog"><i style:width={`${I.pct}%`}></i></div>
    <span class="pk-lnk">{I.pulse ? tt('hm_pulse_go') : tt('hm_continue')} →</span>
  </a>
{/if}
{#if R}
  <a class="card hm-course" href={R.course_id ? `#/training/course/${R.course_id}` : '#/training/courses'}>
    {@render eye('')}
    <h2>{tt('hm_required')} · {R.n}</h2>
    <p>{R.next_due ? tt('hm_due', { d: fmtDate(R.next_due) }) : tt('hm_req_sub')}{#if R.late} · <span class="pill-bad">{tt('hm_late', { n: R.late })}</span>{/if}</p>
    <span class="pk-lnk">{tt('hm_open')} →</span>
  </a>
{/if}
{#if ready && !rt && !I && !R && can('plan')}
  <a class="card hm-course" href="#/training/courses">
    {@render eye('')}
    <h2>{tt('hm_free')}</h2>
    <p>{tt('hm_free_sub')}</p>
    <span class="pk-lnk">{tt('hm_open')} →</span>
  </a>
{/if}
{#if M}
  <a class="card trh" href="#/team/newbies">
    <div class="pk-ct"><h2>{tt('sv_title')}</h2><span class="aside">{M.total}</span></div>
    <div class="trh-nums">
      <span><b>{M.learning}</b><i>{tt('hm_learning')}</i></span>
      <span class:warn={M.behind}><b>{M.behind}</b><i>{tt('hm_behind')}</i></span>
      <span class:hot={M.decide}><b>{M.decide}</b><i>{tt('hm_decide')}</i></span>
    </div>
    <p class="trh-go">{tt('hm_open')} →</p>
  </a>
{/if}
{#if L}
  <a class="card trh" href="#/team/newbies">
    <div class="pk-ct"><h2>{tt('hm_hr')}</h2>{#if L.upcoming}<span class="aside">{tt('hm_upcoming', { n: L.upcoming })}</span>{/if}</div>
    <div class="trh-nums">
      <span><b>{L.learning}</b><i>{tt('hm_learning')}</i></span>
      <span class:warn={L.behind}><b>{L.behind}</b><i>{tt('hm_behind')}</i></span>
      <span class:hot={L.attention}><b>{L.attention}</b><i>{tt('hm_attention')}</i></span>
    </div>
    <p class="trh-go">{tt('hm_open')} →</p>
  </a>
{/if}

<style>
.trh { display: flex; flex-direction: column; gap: 10px; color: var(--text); text-decoration: none; }
.trh p { margin: 0; }
.trh-go { margin-top: auto !important; color: var(--accent-ink); font-weight: 600; font-size: 14px; }
.trh-nums { display: flex; gap: 18px; }
.trh-nums span { display: flex; flex-direction: column; }
.trh-nums b { font-size: 26px; line-height: 1.1; }
.trh-nums i { font-style: normal; font-size: 12px; color: var(--muted); }
.trh-nums .warn b { color: var(--warn); }
.trh-nums .hot b { color: var(--bad, var(--warn)); }
</style>
