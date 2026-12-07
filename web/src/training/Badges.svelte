<script lang="ts">
  import Icon from '../components/Icon.svelte';
  import { fmtDay } from '../lib/format';
  import { tt, lf, BADGE_LOOK } from './tr18n';
  import { T } from './store.svelte';
  import { api } from '../lib/api';
  import { app } from '../lib/state.svelte';

  // «Достижения» (макет 9): каждый пройденный день — уровень; значки получены / ещё нет и за что их дают.
  const me = $derived(T.me);
  const days = $derived((me?.days ?? []) as any[]);
  const full = (d: any) => d.lessons.length > 0 && d.lessons.every((l: any) => l.status === 'done');
  const fullDays = $derived(days.filter(full).length);
  const level = $derived(Math.min(fullDays + 1, days.length || 1));
  // доля текущего дня — чтобы полоса уровня заполнялась внутри дня
  const curPart = $derived.by(() => {
    const d = days[fullDays];
    return d ? d.lessons.filter((l: any) => l.status === 'done').length / Math.max(1, d.lessons.length) : 0;
  });
  const curTitle = $derived(days[fullDays]?.lessons?.[0] ? lf(days[fullDays].lessons[0], 'title') : '');
  const badges = $derived((me?.badges ?? []) as { key: string; got: boolean; at: string | null }[]);
  const got = $derived(badges.filter((b) => b.got));
  // самый свежий значок с датой
  const fresh = $derived(got.filter((b) => b.at).sort((a, b) => +new Date(b.at!) - +new Date(a.at!))[0] ?? null);
  // «Поделиться в чате группы» — сообщение в чат своего отдела (один раз на значок)
  const ch = $derived(app.user?.dept_code ? `dept:${app.user.dept_code}` : null);
  let shared = $state<string | null>(null), sharing = $state(false);
  async function share() {
    if (!fresh || !ch || sharing) return;
    sharing = true;
    try { await api.post(`/api/chat/${encodeURIComponent(ch)}`, { body: `🏅 ${tt('share_text', { t: tt(`b_${fresh.key}`) })}` }); shared = fresh.key; }
    catch { /* нет права писать в чат — кнопка останется */ } finally { sharing = false; }
  }
</script>

<a class="tr-back" href="#/training"><Icon name="back" inline /> {tt('back_plan')}</a>

{#if !me.enrolled}
  <p class="muted">{tt('empty_courses')}</p>
{:else}
  <section class="tr-lvlhero" aria-label={tt('your_path')}>
    <span class="muted small">{tt('your_path')}</span>
    <h2>{tt('level_of', { n: level, m: days.length })}{#if curTitle && me.next}{' — «'}{curTitle}{'»'}{/if}</h2>
    <p class="small">{tt('level_hint')} {tt('badges_got', { n: got.length, m: badges.length })}</p>
    <ol class="tr-lvlbar" aria-hidden="true">
      {#each days as d, i}<li class:ok={i < fullDays}>{#if i === fullDays}<i style:width={`${Math.round(curPart * 100)}%`}></i>{/if}</li>{/each}
    </ol>
    <div class="tr-lvllab muted"><span>{tt('path_start')}</span><span>{tt('path_exam')}</span><span>{tt('path_line')}</span></div>
  </section>

  {#if fresh}
    <section class="card tr-fresh">
      <span class="tr-badge-i lg tr-bc-{BADGE_LOOK[fresh.key]?.c ?? 'a'}" aria-hidden="true"><Icon name={BADGE_LOOK[fresh.key]?.icon ?? 'trophy'} /></span>
      <span><b>{tt('new_badge', { t: tt(`b_${fresh.key}`) })}</b><small class="muted">{tt(`bc_${fresh.key}`)} · {tt('got_on', { d: fmtDay(fresh.at!) })}</small></span>
      {#if ch}<button class="btn tr-share" disabled={sharing || shared === fresh.key} onclick={share}>{shared === fresh.key ? tt('shared') : tt('share_group')}</button>{/if}
    </section>
  {/if}

  <section class="tr-csec">
    <h3>{tt('badges_h')}</h3>
    <ul class="tr-bgrid">
      {#each badges as b (b.key)}
        <li class="card tr-bcard" class:lk={!b.got}>
          <span class="tr-badge-i xl tr-bc-{BADGE_LOOK[b.key]?.c ?? 'a'}" aria-hidden="true"><Icon name={b.got ? BADGE_LOOK[b.key]?.icon ?? 'trophy' : 'lock'} /></span>
          <b>{tt(`b_${b.key}`)}</b>
          <small class="muted">{b.got ? (b.at ? tt('got_on', { d: fmtDay(b.at) }) : tt('got')) : tt(`bc_${b.key}`)}</small>
        </li>
      {/each}
    </ul>
    <p class="muted small">{tt('badges_note')}</p>
  </section>
{/if}
