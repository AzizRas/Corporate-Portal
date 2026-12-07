<script lang="ts">
  import Icon from '../components/Icon.svelte';
  import { api } from '../lib/api';
  import { fmtDay, initials } from '../lib/format';
  import { go } from '../lib/state.svelte';
  import { tt, lf } from './tr18n';
  import { T } from './store.svelte';
  import Days from './Days.svelte';

  // Страница курса (макет 2): дни с датами и уроками; сбоку наставник и сроки плана.
  const me = $derived(T.me);
  const en = $derived(me?.enrollment);
  const pr = $derived(me?.progress);
  const plan = $derived(me?.plan);
  const lastDate = $derived(me?.days?.length ? me.days[me.days.length - 1].date : null);
  let dmBusy = $state(false);
  async function writeMentor() {
    if (!en?.mentor || dmBusy) return;
    dmBusy = true;
    try { const r = await api.post<{ channel: string }>('/api/chat/dm', { user_id: en.mentor.id }); go(`/chat/${encodeURIComponent(r.channel)}`); }
    finally { dmBusy = false; }
  }
</script>

<a class="tr-back" href="#/training"><Icon name="back" inline /> {tt('back_courses')}</a>

{#if !me.enrolled}
  <p class="muted">{tt('empty_courses')}</p>
{:else}
  <header class="tr-chd">
    <div>
      <h2>{lf(me.course, 'title')}</h2>
      {#if lf(me.course, 'descr')}<p class="muted">{lf(me.course, 'descr')}</p>{/if}
    </div>
    <div class="tr-tags">
      {#if plan?.started && !en.cleared_at && me.next}{#if plan.behind > 0}<span class="tr-tag y">{tt('behind', { n: plan.behind })}</span>{:else}<span class="tr-tag g">{tt('on_plan')}</span>{/if}{/if}
      <span class="tr-tag">{tt('lessons_done', { n: pr.done, m: pr.total })}</span>
    </div>
  </header>

  <div class="tr-cols">
    <div class="tr-main"><Days days={me.days} cur={me.next ? pr.day : -1} nextId={me.next?.id ?? null} /></div>
    <aside class="tr-side">
      {#if en.mentor || !en.cleared_at}
        <section class="card tr-mentor">
          <h3>{tt('mentor')}</h3>
          {#if en.mentor}
            <div class="tr-mentor-p"><span class="tr-ava" aria-hidden="true">{initials(en.mentor.name)}</span><span><b>{en.mentor.name}</b><small class="muted">{tt('mentor_role')}</small></span></div>
            <button class="btn" disabled={dmBusy} onclick={writeMentor}><span class="tr-i sm" aria-hidden="true"><Icon name="chat" /></span>{tt('write')}</button>
          {:else}<p class="muted small">{tt('mentor_none_t')}</p>{/if}
        </section>
      {/if}
      {#if plan && lastDate}
        <section class="card tr-dates"><h3>{tt('deadline_h')}</h3><p class="small">{tt('plan_dates', { a: fmtDay(plan.starts_on), b: fmtDay(lastDate) })}</p></section>
      {/if}
    </aside>
  </div>
{/if}
