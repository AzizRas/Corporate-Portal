<script lang="ts">
  import Icon from '../components/Icon.svelte';
  import { api } from '../lib/api';
  import { fmtDate } from '../lib/format';
  import { tt, lf } from './tr18n';
  import { T, loadMe } from './store.svelte';
  import Days from './Days.svelte';

  // «Мои курсы» сотрудника на линии: курс в процессе, по желанию, пройденное. Без дневного плана и наставника.
  // Пока у сотрудника один курс (запись на курс по умолчанию); несколько курсов и каталог появятся с конструктором «Для кого».
  const me = $derived(T.me);
  const en = $derived(me?.enrollment);
  const pr = $derived(me?.progress);
  const finished = $derived(!!en && (!!en.cleared_at || !me.next));
  let busy = $state(false), open = $state(false);
  async function enroll() { busy = true; try { await api.post('/api/training/enroll'); await loadMe(true); } finally { busy = false; } }
</script>

<header class="tr-chead">
  <p class="muted">{en?.cleared_at ? tt('line_since', { d: fmtDate(en.cleared_at) }) + ' · ' : ''}{tt('my_courses_sub')}</p>
</header>

{#if me.enrolled && !finished}
  <section class="tr-csec">
    <h3>{tt('in_progress')}</h3>
    <a class="card tr-course" href={me.next ? `#/training/lesson/${me.next.id}` : '#/training'}>
      <span class="tr-i lg" aria-hidden="true"><Icon name="training" /></span>
      <span class="tr-course-t"><b>{lf(me.course, 'title')}</b>
        <small class="muted">{tt('lessons_done', { n: pr.done, m: pr.total })}</small>
        <span class="tr-bar sm"><i style:width={`${pr.pct}%`}></i></span></span>
      <span class="btn grad">{pr.done ? tt('continue') : tt('start')}</span>
    </a>
    <Days days={me.days} cur={pr.day} nextId={me.next?.id ?? null} />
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
      <button class="btn" aria-expanded={open} onclick={() => (open = !open)}>{open ? tt('hide') : tt('materials')}</button>
    </div>
    {#if open}<Days days={me.days} cur={-1} />{/if}
  </section>
{/if}

{#if !me.enrolled && !me.default_course}<p class="muted">{tt('empty_courses')}</p>{/if}

<section class="tr-csec">
  <h3>{tt('more_h')}</h3>
  <div class="tr-more">
    <a class="card tr-tile2" href="#/training/trainer"><span class="tr-i" aria-hidden="true"><Icon name="chat-bubbles" /></span><span><b>{tt('more_trainer')}</b>{#if me.trainer}<small class="muted">{tt('tile_trainer_v', { n: me.trainer.tried, m: me.trainer.total, b: me.trainer.best })}</small>{/if}</span></a>
    <a class="card tr-tile2" href="#/tests"><span class="tr-i" aria-hidden="true"><Icon name="tests" /></span><span><b>{tt('more_tests')}</b></span></a>
    <a class="card tr-tile2" href="#/library"><span class="tr-i" aria-hidden="true"><Icon name="library" /></span><span><b>{tt('more_library')}</b></span></a>
  </div>
</section>
