<script lang="ts">
  import PageHelp from '../components/PageHelp.svelte';
  import { app } from '../lib/state.svelte';
  import { pageTitle } from '../lib/nav';
  import { wt } from '../lib/w18n';
  import { tt } from './tr18n';
  import { T, loadMe } from './store.svelte';
  import Plan from './Plan.svelte';
  import Courses from './Courses.svelte';
  import Course from './Course.svelte';
  import CoursePage from './CoursePage.svelte';
  import Badges from './Badges.svelte';
  import Pulse from './Pulse.svelte';
  import Reference from './Reference.svelte';
  import Lesson from './Lesson.svelte';
  import Trainer from './Trainer.svelte';
  import Ready from './Ready.svelte';
  import Lazy from '../components/Lazy.svelte';
  import './training.css';
  const deptLoader = () => import('../admin/TrainingAdmin.svelte');   // «Курсы отдела»: конструктор руководителя отдела

  // маршруты: #/training («Мой старт» у стажёра), #/training/courses («Курсы» сотрудника на линии), #/training/course[/<id>] (дни курса), #/training/badges (значки), #/training/pulse (пульс-опрос), #/training/reference (справочник),
  // #/training/lesson/<id>, #/training/trainer, #/training/ready;
  // #/training/team переехал в «Мою команду» (REDIRECTS). Вкладки раздела «Обучение» рисует HubTabs, своих рядов вкладок у страницы нет.
  const parts = $derived(app.route.split('?')[0].split('/').filter(Boolean).slice(1).map(decodeURIComponent));
  const sec = $derived(parts[0] || 'plan');
  $effect(() => { loadMe(); });
</script>

<div class="tr">
  {#if sec !== 'lesson' && sec !== 'course' && sec !== 'badges' && sec !== 'pulse'}
    <header class="page-head">
      <div><h1>{pageTitle(app.route, wt('n2_learn'))}<PageHelp topic="training_plan" /></h1></div>
    </header>
  {/if}

  {#if T.status === 'error' && !T.me}
    <div class="card"><p class="muted">{tt('error')}</p><button class="btn u-56f4356" onclick={() => { T.status = 'idle'; loadMe(true); }}>{tt('retry')}</button></div>
  {:else if !T.me}
    <div class="tr-center"><span class="spin"></span></div>
  {:else if sec === 'lesson'}{#key parts[1]}<Lesson id={Number(parts[1])} />{/key}
  {:else if sec === 'trainer'}<Trainer />
  {:else if sec === 'ready'}<Ready />
  {:else if sec === 'courses'}<Courses />
  {:else if sec === 'course'}
    <!-- #/training/course — план стажёра; #/training/course/<id> — любой курс (свой план стажёра открывается прежней страницей) -->
    {#if parts[1] && !(T.me.enrolled && Number(parts[1]) === T.me.course?.id)}{#key parts[1]}<CoursePage id={Number(parts[1])} />{/key}{:else}<Course />{/if}
  {:else if sec === 'badges'}<Badges />
  {:else if sec === 'pulse'}<Pulse />
  {:else if sec === 'reference'}<Reference />
  {:else if sec === 'dept'}<Lazy load={deptLoader} mode="courses" />
  {:else}<Plan />{/if}
</div>
