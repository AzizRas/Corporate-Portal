<script lang="ts">
  // Карточка «Обучение» на главной: стажёр — день плана и следующий урок; сотрудник — обязательные курсы;
  // наставник — его стажёры; руководитель отдела — стажёры своей ветки. Нечего показать — карточки нет.
  import { api } from '../lib/api';
  import { fmtDate } from '../lib/format';
  import { tt, lf } from './tr18n';
  let d: any = $state(null);
  api.get('/api/training/home').then((r) => (d = r)).catch(() => {});
  // повторное обучение: уроки, день N из M; пройдены — ждём, когда руководитель вернёт на линию
  let rt: any = $state(null);
  api.get('/api/retraining/me').then((r) => (rt = r.active)).catch(() => {});
  const rtNext = $derived(rt?.lessons.find((l: any) => !l.done));
  const I = $derived(d?.intern), R = $derived(d?.required), M = $derived(d?.mentor), L = $derived(d?.lead);
</script>

{#if rt}
  <a class="card hl trh" href={rtNext ? `#/training/lesson/${rtNext.id}` : '#/training'}>
    <div class="card-head"><h3>{tt('rt_title')}</h3><span class="aside">{tt('day_of', { n: rt.day, m: rt.days })}</span></div>
    <div class="trh-bar"><i style:width={`${rt.lessons.length ? (rt.done / rt.lessons.length) * 100 : 0}%`}></i></div>
    {#if rtNext}<p class="small">{tt('hm_next')}: <b>{lf(rtNext, 'title')}</b> · {rt.done}/{rt.lessons.length}</p>
    {:else}<p class="small">{tt('rt_done')}</p>{/if}
    <p class="muted xs">{tt('rt_early', { d: fmtDate(rt.due_on) })}</p>
    {#if rtNext}<p class="trh-go">{tt('hm_continue')} →</p>{/if}
  </a>
{/if}
{#if I}
  <a class="card hl trh" href={I.pulse ? '#/training/pulse' : '#/training'}>
    <div class="card-head"><h3>{I.program ? tt('hm_plan') : lf(I, 'title')}</h3>
      <span class="aside">{I.started ? tt('day_of', { n: I.day, m: I.days }) : tt('sv_not_started_t', { d: fmtDate(I.starts_on) })}</span></div>
    <div class="trh-bar"><i style:width={`${I.pct}%`}></i></div>
    {#if I.pulse}<p class="trh-pulse">{tt('hm_pulse')}</p>
    {:else if I.next}<p class="small">{tt('hm_next')}: <b>{lf(I.next, 'title')}</b></p>
    {:else}<p class="small">{tt('hm_all_done')}</p>{/if}
    <p class="trh-go">{I.pulse ? tt('hm_pulse_go') : tt('hm_continue')} →</p>
  </a>
{/if}
{#if R}
  <a class="card hl trh" href={R.course_id ? `#/training/course/${R.course_id}` : '#/training/courses'}>
    <div class="card-head"><h3>{tt('hm_required')}</h3>{#if R.late}<span class="aside pill-bad">{tt('hm_late', { n: R.late })}</span>{/if}</div>
    <div class="big-num">{R.n}</div>
    <p class="muted small">{R.next_due ? tt('hm_due', { d: fmtDate(R.next_due) }) : tt('hm_req_sub')}</p>
    <p class="trh-go">{tt('hm_open')} →</p>
  </a>
{/if}
{#if M}
  <a class="card hl trh" href="#/team/newbies">
    <div class="card-head"><h3>{tt('sv_title')}</h3><span class="aside">{M.total}</span></div>
    <div class="trh-nums">
      <span><b>{M.learning}</b><i>{tt('hm_learning')}</i></span>
      <span class:warn={M.behind}><b>{M.behind}</b><i>{tt('hm_behind')}</i></span>
      <span class:hot={M.decide}><b>{M.decide}</b><i>{tt('hm_decide')}</i></span>
    </div>
    <p class="trh-go">{tt('hm_open')} →</p>
  </a>
{/if}
{#if L}
  <a class="card hl trh" href="#/team/newbies">
    <div class="card-head"><h3>{tt('hm_hr')}</h3>{#if L.upcoming}<span class="aside">{tt('hm_upcoming', { n: L.upcoming })}</span>{/if}</div>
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
.trh-pulse { font-size: 14px; color: var(--accent-ink); }
.trh-nums { display: flex; gap: 18px; }
.trh-nums span { display: flex; flex-direction: column; }
.trh-nums b { font-size: 26px; line-height: 1.1; }
.trh-nums i { font-style: normal; font-size: 12px; color: var(--muted); }
.trh-nums .warn b { color: var(--warn); }
.trh-nums .hot b { color: var(--bad, var(--warn)); }
.trh-bar { height: 6px; border-radius: 999px; background: var(--chip); overflow: hidden; }
.trh-bar i { display: block; height: 100%; background: var(--accent); border-radius: inherit; }
</style>
