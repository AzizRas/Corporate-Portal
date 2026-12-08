<script lang="ts">
  import Icon from '../components/Icon.svelte';
  import { api } from '../lib/api';
  import { fmtDate, fmtDay } from '../lib/format';
  import { tt, lf } from './tr18n';
  import { T, loadMe } from './store.svelte';

  // «Мои курсы» сотрудника на линии (макет 1b): обязательно пройти (со сроком), мои по желанию, каталог, пройдено. Без дневного плана и наставника.
  const me = $derived(T.me);
  const en = $derived(me?.enrollment);
  const gotBadges = $derived(((me?.badges ?? []) as { got: boolean }[]).filter((b) => b.got).length);
  let data: any = $state(null), busy = $state(0);
  async function load() { data = await api.get('/api/training/courses'); }
  load();

  async function enroll(id: number) {
    busy = id;
    try { await api.post(`/api/training/courses/${id}/enroll`); await load(); } finally { busy = 0; }
  }
  // Самостоятельно записаться на программу может только стажёр.
  async function enrollDefault() { busy = -1; try { await api.post('/api/training/enroll'); await loadMe(true); await load(); } finally { busy = 0; } }

  const daysTo = (d: string) => Math.round((Date.parse(`${d}T00:00:00Z`) - Date.parse(`${data.today}T00:00:00Z`)) / 86_400_000);
  const dueText = (c: any) => {
    if (!c.due_on) return '';
    const n = daysTo(c.due_on);
    return `${tt('due_till', { d: fmtDay(c.due_on) })} · ${n < 0 ? tt('due_late') : n === 0 ? tt('due_today') : tt('due_left', { n })}`;
  };
  const soon = (c: any) => !!c.due_on && daysTo(c.due_on) <= 3;
  const meta = (c: any) => [c.done ? tt('lessons_done', { n: c.done, m: c.total }) : tt('lessons_cnt', { n: c.total }), c.has_test ? tt('with_test') : ''].filter(Boolean).join(' · ');
  const showDefault = $derived(!!me?.can_enroll && !me.enrolled && !!me.default_course);
</script>

{#snippet tile(c: any)}<span class="tr-i lg c-{c.color ?? 'cyan'}" aria-hidden="true"><Icon name={c.icon ?? 'training'} /></span>{/snippet}

<header class="tr-chead">
  <p class="muted">{en?.cleared_at ? tt('line_since', { d: fmtDate(en.cleared_at) }) + ' · ' : ''}{tt('courses_sub2')}</p>
  <div class="row wrap">
    <a class="btn" href="#/training/reference"><span class="tr-i sm" aria-hidden="true"><Icon name="kb" /></span>{tt('ref_h')}</a>
    {#if gotBadges}<a class="btn" href="#/training/badges"><span class="tr-i sm" aria-hidden="true"><Icon name="trophy" /></span>{tt('badges_h')} · {gotBadges}</a>{/if}
  </div>
</header>

{#if !data}<div class="tr-center"><span class="spin"></span></div>
{:else}
  {#if data.required.length}
    <section class="tr-csec">
      <h3>{tt('req_h', { n: data.required.length })}</h3>
      {#each data.required as c (c.id)}
        <a class="card tr-course" class:warn={soon(c)} href="#/training/course/{c.id}">
          {@render tile(c)}
          <span class="tr-course-t"><b>{lf(c, 'title')}</b>
            <small class:tr-due={soon(c)} class:muted={!soon(c)}>{[dueText(c), meta(c)].filter(Boolean).join(' · ')}</small>
            {#if c.done}<span class="tr-bar sm"><i style:width={`${Math.round((c.done / Math.max(1, c.total)) * 100)}%`}></i></span>{/if}</span>
          <span class="btn" class:grad={c.done > 0 || soon(c)}>{c.done ? tt('continue') : tt('start')}</span>
        </a>
      {/each}
    </section>
  {/if}

  {#if data.mine.length}
    <section class="tr-csec">
      <h3>{tt('self_h')}</h3>
      {#each data.mine as c (c.id)}
        <a class="card tr-course" href="#/training/course/{c.id}">
          {@render tile(c)}
          <span class="tr-course-t"><b>{lf(c, 'title')}</b><small class="muted">{meta(c)}</small>
            {#if c.done}<span class="tr-bar sm"><i style:width={`${Math.round((c.done / Math.max(1, c.total)) * 100)}%`}></i></span>{/if}</span>
          <span class="btn">{c.done ? tt('continue') : tt('start')}</span>
        </a>
      {/each}
    </section>
  {/if}

  {#if data.catalog.length || showDefault}
    <section class="tr-csec">
      <h3>{tt('catalog_h')}</h3>
      <div class="tr-cat">
        {#each data.catalog as c (c.id)}
          <div class="card tr-catc">
            <a class="tr-catc-h" href="#/training/course/{c.id}">{@render tile(c)}<b>{lf(c, 'title')}</b></a>
            {#if lf(c, 'descr')}<small class="muted">{lf(c, 'descr')}</small>{/if}
            <small class="muted">{meta(c)}</small>
            <button class="btn sm" disabled={busy === c.id} onclick={() => enroll(c.id)}>{tt('enroll_short')}</button>
          </div>
        {/each}
        {#if showDefault}
          <div class="card tr-catc">
            <span class="tr-catc-h"><span class="tr-i lg c-cyan" aria-hidden="true"><Icon name="training" /></span><b>{lf(me.default_course, 'title')}</b></span>
            {#if lf(me.default_course, 'descr')}<small class="muted">{lf(me.default_course, 'descr')}</small>{/if}
            <button class="btn sm" disabled={busy === -1} onclick={enrollDefault}>{tt('enroll_short')}</button>
          </div>
        {/if}
      </div>
    </section>
  {/if}

  {#if data.closed?.length}
    <section class="tr-csec">
      <h3>{tt('closed_internships')}</h3>
      {#each data.closed as c (c.id)}
        <div class="card tr-course">
          <span class="tr-course-t"><b>{lf(c, 'title')}</b><small class="muted">{tt('internship_closed')} · {fmtDate(c.closed_at)} · {tt('lessons_done', { n: c.done, m: c.total })}</small></span>
          <a class="btn" href="#/training/course/{c.id}">{tt('materials')}</a>
        </div>
      {/each}
    </section>
  {/if}

  {#if data.passed.length}
    <section class="tr-csec">
      <h3>{tt('passed_h')}</h3>
      {#each data.passed as c (c.id)}
        <div class="card tr-course">
          <span class="tr-i lg ok" aria-hidden="true"><Icon name="check" /></span>
          <span class="tr-course-t"><b>{lf(c, 'title')}</b>
            <small class="muted">{c.is_default ? tt('internship') + ' · ' : ''}{tt('lessons_done', { n: c.done, m: c.total })}{#if c.cleared_at}{' · '}{tt('cleared')} {fmtDate(c.cleared_at)}{/if}</small></span>
          <a class="btn" href="#/training/course/{c.id}">{tt('materials')}</a>
        </div>
      {/each}
    </section>
  {/if}

  {#if !data.required.length && !data.mine.length && !data.catalog.length && !data.passed.length && !data.closed?.length && !showDefault}<p class="muted">{tt('empty_courses')}</p>{/if}
  {#if ![...data.required, ...data.mine].some((c: any) => c.is_default)}<p class="muted small">{tt('courses_note')}</p>{/if}
{/if}
