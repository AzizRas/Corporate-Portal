<script lang="ts">
  import Icon from '../components/Icon.svelte';
  import { api, ApiError } from '../lib/api';
  import { fmtDay } from '../lib/format';
  import { tt, lf } from './tr18n';
  import Days from './Days.svelte';

  // Курс по id (макет 2 без плана стажёра): дни и уроки, срок, прогресс. Для автора — предпросмотр «как увидит сотрудник».
  let { id }: { id: number } = $props();
  let d: any = $state(null), err = $state(''), busy = $state(false);
  async function load() {
    try { d = await api.get(`/api/training/courses/${id}`); err = ''; }
    catch (e) { err = e instanceof ApiError && e.status === 404 ? tt('empty_courses') : tt('error'); }
  }
  load();
  async function enroll() { busy = true; try { await api.post(`/api/training/courses/${id}/enroll`); await load(); } finally { busy = false; } }

  const left = $derived(d?.due_on ? Math.round((Date.parse(`${d.due_on}T00:00:00Z`) - Date.parse(`${d.today}T00:00:00Z`)) / 86_400_000) : null);
  const finished = $derived(!!d && d.progress.total > 0 && d.progress.done >= d.progress.total);
</script>

<a class="tr-back" href="#/training/courses"><Icon name="back" inline /> {tt('back_courses')}</a>

{#if err}<p class="muted">{err}</p>
{:else if !d}<div class="tr-center"><span class="spin"></span></div>
{:else}
  {#if d.preview}
    <div class="alert info mb-4">{tt('preview_t')}{#if d.course.status === 'draft'} · {tt('draft')}{/if}</div>
  {/if}
  <header class="tr-chd">
    <div class="tr-chd-t">
      <span class="tr-i lg c-{d.course.color}" aria-hidden="true"><Icon name={d.course.icon} /></span>
      <div><h2>{lf(d.course, 'title')}</h2>{#if lf(d.course, 'descr')}<p class="muted">{lf(d.course, 'descr')}</p>{/if}</div>
    </div>
    <div class="tr-tags">
      {#if left != null && !finished}<span class="tr-tag" class:y={left <= 3}>{tt('due_till', { d: fmtDay(d.due_on) })} · {left < 0 ? tt('due_late') : left === 0 ? tt('due_today') : tt('due_left', { n: left })}</span>{/if}
      {#if d.enrolled}<span class="tr-tag" class:g={finished}>{tt('lessons_done', { n: d.progress.done, m: d.progress.total })}</span>
      {:else}<span class="tr-tag">{tt('lessons_cnt', { n: d.progress.total })}</span>{/if}
    </div>
  </header>

  {#if d.enrolled && d.progress.total}<div class="tr-bar mb-4"><i style:width={`${d.progress.pct}%`}></i></div>{/if}
  {#if d.can_enroll}
    <div class="card tr-course mb-4"><span class="tr-course-t"><b>{tt('not_in_course')}</b></span><button class="btn grad" disabled={busy} onclick={enroll}>{tt('enroll_course')}</button></div>
  {/if}

  <Days days={d.days} cur={d.next ? d.progress.day : -1} nextId={d.next?.id ?? null} />
{/if}
