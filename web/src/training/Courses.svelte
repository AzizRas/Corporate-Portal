<script lang="ts">
  import Icon from '../components/Icon.svelte';
  import { api } from '../lib/api';
  import { fmtDate } from '../lib/format';
  import { tt, lf } from './tr18n';
  import { T, loadMe } from './store.svelte';

  // «Мои курсы» сотрудника на линии (макет 1b): в процессе, по желанию, пройдено. Без дневного плана и наставника.
  // Пока у сотрудника один курс (запись на курс по умолчанию); несколько курсов и каталог появятся с конструктором «Для кого».
  const me = $derived(T.me);
  const en = $derived(me?.enrollment);
  const pr = $derived(me?.progress);
  const finished = $derived(!!en && (!!en.cleared_at || !me.next));
  const gotBadges = $derived(((me?.badges ?? []) as { got: boolean }[]).filter((b) => b.got).length);
  let busy = $state(false);
  async function enroll() { busy = true; try { await api.post('/api/training/enroll'); await loadMe(true); } finally { busy = false; } }
</script>

<header class="tr-chead">
  <p class="muted">{en?.cleared_at ? tt('line_since', { d: fmtDate(en.cleared_at) }) + ' · ' : ''}{tt('my_courses_sub')}</p>
  {#if gotBadges}<a class="btn" href="#/training/badges"><span class="tr-i sm" aria-hidden="true"><Icon name="trophy" /></span>{tt('badges_h')} · {gotBadges}</a>{/if}
</header>

{#if me.enrolled && !finished}
  <section class="tr-csec">
    <h3>{tt('in_progress')}</h3>
    <a class="card tr-course" href="#/training/course">
      <span class="tr-i lg" aria-hidden="true"><Icon name="training" /></span>
      <span class="tr-course-t"><b>{lf(me.course, 'title')}</b>
        <small class="muted">{tt('lessons_done', { n: pr.done, m: pr.total })}</small>
        <span class="tr-bar sm"><i style:width={`${pr.pct}%`}></i></span></span>
      <span class="btn grad">{pr.done ? tt('continue') : tt('start')}</span>
    </a>
  </section>
{/if}

{#if !me.enrolled && me.default_course}
  <section class="tr-csec">
    <h3>{tt('optional')}</h3>
    <div class="card tr-course">
      <span class="tr-i lg" aria-hidden="true"><Icon name="training" /></span>
      <span class="tr-course-t"><b>{lf(me.default_course, 'title')}</b>{#if lf(me.default_course, 'descr')}<small class="muted">{lf(me.default_course, 'descr')}</small>{/if}</span>
      <button class="btn" disabled={busy} onclick={enroll}>{tt('enroll_short')}</button>
    </div>
  </section>
{/if}

{#if me.enrolled && finished}
  <section class="tr-csec">
    <h3>{tt('passed_h')}</h3>
    <div class="card tr-course">
      <span class="tr-i lg ok" aria-hidden="true"><Icon name="check" /></span>
      <span class="tr-course-t"><b>{lf(me.course, 'title')}</b>
        <small class="muted">{tt('lessons_done', { n: pr.done, m: pr.total })}{#if en.cleared_at}{' · '}{tt('cleared')} {fmtDate(en.cleared_at)}{/if}</small></span>
      <a class="btn" href="#/training/course">{tt('materials')}</a>
    </div>
  </section>
{/if}

{#if !me.enrolled && !me.default_course}<p class="muted">{tt('empty_courses')}</p>{/if}
