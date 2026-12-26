<script lang="ts">
  import LeadOverview from './LeadOverview.svelte';
  import { confirmBox, promptBox } from '../lib/dialog.svelte';
  import { api } from '../lib/api';
  import { app } from '../lib/state.svelte';
  import { fmtDate, fmtDateTime } from '../lib/format';
  import Avatar from '../components/Avatar.svelte';
  import Modal from '../components/Modal.svelte';
  import { tt, lf, tkind, verdictLabel } from './tr18n';
  import './training.css';

  let data: any = $state(null), err = $state(''), filter: 'all' | 'wait' | 'cleared' = $state('all');
  let det: any = $state(null), busy = $state(false);

  async function load() { try { data = await api.get('/api/training/team'); } catch { err = tt('error'); } }
  load();
  // ?u=<id> — карточка стажёра из уведомления (встреча, пульс-опрос, «отстаёт»)
  const fromUrl = Number(new URLSearchParams(app.route.split('?')[1] ?? '').get('u')) || null;
  if (fromUrl) open(fromUrl);

  /* заметка наставника после встречи */
  let note = $state(''), noteSt: 'ok' | 'help' | 'risk' = $state('ok'), noteEv: number | null = $state(null);
  const NOTE_ST = ['ok', 'help', 'risk'] as const;
  async function addNote() {
    if (!det || !note.trim() || busy) return;
    busy = true;
    try {
      await api.post(`/api/training/team/${det.row.user.id}/notes`, { body: note.trim(), status: noteSt, ...(noteEv ? { event_id: noteEv } : {}) });
      note = ''; noteSt = 'ok'; noteEv = null; det = await api.get(`/api/training/team/${det.row.user.id}`);
    } catch { err = tt('error'); } finally { busy = false; }
  }

  // сначала те, кому нужно внимание: без допуска и отстающие от плана (больше дней отставания — выше)
  const rows = $derived((data?.rows ?? []).filter((r: any) => filter === 'all' || (filter === 'cleared' ? !!r.cleared : !r.cleared))
    .map((r: any, i: number) => ({ r, i })).sort((a: any, b: any) => (+!!a.r.cleared - +!!b.r.cleared) || ((b.r.plan?.behind ?? 0) - (a.r.plan?.behind ?? 0)) || a.i - b.i).map((x: any) => x.r));

  async function open(uid: number) {
    busy = true;
    try { det = await api.get(`/api/training/team/${uid}`); } catch { err = tt('error'); } finally { busy = false; }
  }
  async function act(kind: 'recommend' | 'clear' | 'revoke') {
    if (!det) return;
    const r = det.row;
    let reason = '';
    if (kind === 'clear') {
      if (r.last_ready?.verdict !== 'ready') {
        reason = (await promptBox(tt('tm_reason'))) ?? '';
        if (!reason.trim()) return;
      }
      const warn = r.last_ready?.verdict !== 'ready' ? `\n\n${tt('tm_confirm_warn')}` : '';
      if (!await confirmBox(tt('tm_confirm_clear', { name: r.user.name }) + warn)) return;
    }
    if (kind === 'revoke' && !await confirmBox(tt('tm_confirm_revoke', { name: r.user.name }))) return;
    busy = true;
    try { await api.post(`/api/training/team/${r.user.id}/${kind}`, { reason }); await load(); det = kind === 'clear' ? null : await api.get(`/api/training/team/${r.user.id}`); }
    catch { err = tt('error'); } finally { busy = false; }
  }
  // попытки теста: история и «ещё попытка», когда 3 попытки закончились
  const triesOf = (lid: number) => (det?.attempts ?? []).filter((a: any) => a.lesson_id === lid);
  const isLocked = (l: any) => (l.kind === 'quiz' || l.kind === 'exam') && l.status === 'failed' && l.fails >= (det?.tries ?? 3) + (l.extra_tries ?? 0);
  async function unlock(l: any) {
    if (!det || busy) return;
    busy = true;
    try { await api.post(`/api/training/team/${det.row.user.id}/lessons/${l.id}/unlock`); det = await api.get(`/api/training/team/${det.row.user.id}`); }
    catch { err = tt('error'); } finally { busy = false; }
  }
  /* «Мои стажёры» (макет Supervisor): сверху — кому нужно решение наставника */
  type St = 'cleared' | 'ready' | 'behind' | 'wait' | 'ok';
  const stateOf = (r: any): St => r.cleared ? 'cleared' : r.last_ready?.verdict === 'ready' ? 'ready' : r.plan && !r.plan.started ? 'wait' : r.plan?.behind >= 2 ? 'behind' : 'ok';
  const chipOf = (r: any, st: St) => st === 'cleared' ? `✓ ${tt('cleared')}` : st === 'ready' ? tt('sv_ready_chip') : st === 'wait' ? tt('sv_not_started') : st === 'behind' ? tt('behind', { n: r.plan.behind }) : tt('sv_on_plan');
  const decide = $derived.by(() => {
    if (!data) return [];
    const out: any[] = [];
    for (const l of data.locked ?? []) {
      const r = data.rows.find((x: any) => x.user.id === l.user_id);
      if (!r) continue;
      out.push({ key: `l${l.user_id}-${l.lesson_id}`, kind: 'lock', r, l,
        sub: tt('sv_lock_sub', { n: r.plan?.day ?? r.day, t: lf(l, 'title'), k: l.fails }),
        text: [l.score != null ? tt('sv_last', { s: l.score, p: l.pass_score }) : '', l.weak ? tt('sv_weak', { a: tt(`area_${l.weak}`) }) : ''].filter(Boolean).join(' ') });
    }
    if (data.can_clear) for (const r of data.rows.filter((x: any) => stateOf(x) === 'ready'))
      out.push({ key: `c${r.user.id}`, kind: 'clear', r, sub: tt('sv_ready_sub', { s: r.last_ready.score }), text: `${tt('lessons_done', { n: r.done, m: r.total })}${r.recommended ? ` · ★ ${tt('tm_rec_by', { name: r.recommended.by ?? '—' })}` : ''}` });
    return out;
  });
  async function unlockRow(r: any, l: any) {
    busy = true;
    try { await api.post(`/api/training/team/${r.user.id}/lessons/${l.lesson_id}/unlock`); await load(); } catch { err = tt('error'); } finally { busy = false; }
  }
  async function clearRow(r: any) {
    if (!await confirmBox(tt('tm_confirm_clear', { name: r.user.name }))) return;
    busy = true;
    try { await api.post(`/api/training/team/${r.user.id}/clear`); await load(); } catch { err = tt('error'); } finally { busy = false; }
  }
  async function toggleTask(t: any, done: boolean) {
    try { await api.post(`/api/tasks/${t.id}/done`, { done }); t.done_at = done ? new Date().toISOString() : null; } catch { err = tt('error'); }
  }
  const days = $derived<number[]>(det ? ([...new Set<number>(det.lessons.map((l: any) => l.day as number))] as number[]).sort((a, b) => a - b) : []);
  const ratingIco = (r: string | null) => (r === 'best' ? '✓' : r === 'ok' ? '~' : r === 'bad' ? '!' : '—');
</script>

{#if !data}<div class="tr-center">{#if err}<p class="muted">{err}</p>{:else}<span class="spin"></span>{/if}</div>{:else}
  {@const mine = data.rows.some((r: any) => r.mentor?.id === data.me)}
  <header class="trv-head">
    <h2>{mine ? tt('sv_title') : tt('tm_title')}</h2>
    <p class="muted">{mine ? tt('sv_sub') : tt('tm_sub')}</p>
  </header>
  {#if err}<div class="alert">{err}</div>{/if}

  {#if decide.length}
    <section class="trv-sec" aria-label={tt('sv_decide')}>
      <h3>{tt('sv_decide')} · {decide.length}</h3>
      <div class="trv-cards">
        {#each decide as c (c.key)}
          <article class="card trv-card {c.kind}">
            <div class="row trv-who"><Avatar zoom u={c.r.user} size={44} /><div><b>{c.r.user.name}</b><div class="muted small">{c.sub}</div></div></div>
            <p class="small">{c.text}</p>
            <div class="row wrap">
              {#if c.kind === 'lock'}<button class="btn grad" disabled={busy} onclick={() => unlockRow(c.r, c.l)}>{tt('sv_unlock')}</button>
              {:else}<button class="btn ok-btn" disabled={busy} onclick={() => clearRow(c.r)}>✓ {tt('tm_clear')}</button>{/if}
              <button class="btn" onclick={() => open(c.r.user.id)}>{c.kind === 'lock' ? tt('sv_open') : tt('sv_results')}</button>
            </div>
          </article>
        {/each}
      </div>
    </section>
  {/if}

  <LeadOverview />

  <section class="trv-sec" aria-label={tt('sv_all')}>
    <div class="row wrap trv-between">
      <h3>{tt('sv_all')} · {data.rows.length}</h3>
      <div class="tabs">
        <button class:on={filter === 'all'} onclick={() => (filter = 'all')}>{tt('tm_filter_all')}</button>
        <button class:on={filter === 'wait'} onclick={() => (filter = 'wait')}>{tt('tm_filter_wait')} · {data.rows.filter((r: any) => !r.cleared).length}</button>
        <button class:on={filter === 'cleared'} onclick={() => (filter = 'cleared')} title={tt('tm_cleared_30')}>{tt('tm_filter_cleared')} · {data.rows.filter((r: any) => r.cleared).length}</button>
      </div>
    </div>
    <div class="card trv-list">
      {#each rows as r (r.user.id)}
        {@const st = stateOf(r)}
        <button class="trv-row" onclick={() => open(r.user.id)}>
          <Avatar u={r.user} size={40} />
          <span class="trv-name"><b>{r.user.name}</b>
            <span class="muted small">{#if r.plan && !r.plan.started}{tt('sv_starts', { d: fmtDate(r.plan.starts_on) })}{:else}{tt('sv_since', { d: fmtDate(r.started_at) })} · {r.last_at ? tt('sv_seen', { d: fmtDate(r.last_at) }) : tt('tm_never')}{/if}{#if r.mentor && !mine} · {tt('tm_mentor')}: {r.mentor.name}{/if}</span></span>
          <span class="trv-prog">
            <span class="muted small">{#if r.plan && !r.plan.started}{tt('sv_not_started_t', { d: fmtDate(r.plan.starts_on) })}{:else if r.pct >= 100}{tt('sv_plan_done')}{:else}{tt('day_of', { n: r.plan?.day ?? r.day, m: r.days_total || 10 })} · {r.pct}%{/if}</span>
            <span class="tr-bar sm trv-bar {st}"><i style:width={`${r.plan && !r.plan.started ? 0 : r.pct}%`}></i></span>
          </span>
          <span class="trv-chip {st}">{chipOf(r, st)}</span>
        </button>
      {:else}<p class="muted trv-empty">{tt('tm_empty')}</p>{/each}
    </div>
  </section>

  <section class="trv-sec" aria-label={tt('tm_employee_courses')}>
    <h3>{tt('tm_employee_courses')} · {data.employee_courses?.length ?? 0}</h3>
    <div class="card trv-list">
      {#each data.employee_courses ?? [] as c (c.id)}
        <div class="trv-row">
          <span class="trv-name"><b>{c.name}</b><span class="muted small">{lf(c, 'title')}</span></span>
          <span>{c.done}/{c.total}</span>
          <span class="trv-chip" class:behind={c.overdue}>{c.overdue ? tt('tm_overdue') : tt('tm_due')}: {c.due_on ? fmtDate(c.due_on) : '—'}</span>
        </div>
      {:else}<p class="muted trv-empty">{tt('tm_empty')}</p>{/each}
    </div>
  </section>

  {#if data.tasks?.length}
    <section class="card trv-tasks" aria-label={tt('sv_tasks')}>
      <b>{tt('sv_tasks')}</b>
      {#each data.tasks as t (t.id)}
        <label class="trv-task" class:done={t.done_at}><input type="checkbox" checked={!!t.done_at} onchange={(e) => toggleTask(t, (e.currentTarget as HTMLInputElement).checked)} />
          <span>{t.title}{#if t.due} · <span class="muted">{fmtDate(t.due)}</span>{/if}</span></label>
      {/each}
    </section>
  {/if}
{/if}

{#if det}
  <Modal wide onclose={() => (det = null)}>
    {@const r = det.row}
    <div class="tr-mhead">
      <Avatar zoom u={r.user} size={52} />
      <div><h2 class="u-1169661">{r.user.name}</h2><div class="muted small">{r.user.position} · {tt('tm_started')} {fmtDate(r.started_at)}</div>
        <div class="muted small">{tt('tm_mentor')}: {r.mentor ? r.mentor.name : tt('no_mentor')}</div></div>
    </div>
    <div class="row wrap u-a15eecb">
      {#if r.cleared}<span class="chip tr-chip-ok">✓ {tt('cleared')} · {tt('tm_cleared_by', { name: r.cleared.by ?? '—' })}</span>{/if}
      {#if r.recommended}<span class="chip tr-chip-warn">★ {tt('tm_rec_by', { name: r.recommended.by ?? '—' })}</span>{/if}
    </div>
    <div class="row wrap u-4e420af">
      {#if data.can_recommend && !r.cleared}<button class="btn" disabled={busy} onclick={() => act('recommend')}>★ {tt('tm_recommend')}</button>{/if}
      {#if data.can_clear && !r.cleared}<button class="btn grad" disabled={busy} onclick={() => act('clear')}>✓ {tt('tm_clear')}</button>{/if}
      {#if data.can_clear && r.cleared}<button class="btn danger" disabled={busy} onclick={() => act('revoke')}>{tt('tm_revoke')}</button>{/if}
    </div>
    {#if !data.can_clear}<p class="muted xs">{tt('rd_wait_clear')}</p>{/if}

    <h3 class="u-d6f2af6">{tt('tm_ready')}</h3>
    {#if det.sessions.length}
      <ul class="tr-hist">
        {#each det.sessions as s}
          <li><a class="tr-hrow" href="#/training/ready" onclick={() => (det = null)}>
            <span class="tr-hs {s.verdict}">{s.score}%</span>
            <span><b class="tr-v-{s.verdict}">{verdictLabel(s.verdict)}</b><small class="muted"> · {fmtDateTime(s.finished_at)}{#if s.ai} · ✦{/if}</small></span></a></li>
        {/each}
      </ul>
    {:else}<p class="muted small">{tt('tm_no_ready')}</p>{/if}

    <h3 class="u-d6f2af6">{tt('tm_lessons')} · {r.done}/{r.total}</h3>
    <div class="tr-mdays">
      {#each days as d}
        <div class="tr-mday"><b class="small">{tt('day', { n: d })}</b>
          {#each det.lessons.filter((l: any) => l.day === d) as l}
            <div class="tr-mles small"><span class="tr-st {l.status === 'done' ? 'done' : l.status === 'failed' ? 'fail' : l.status === 'in_progress' ? 'prog' : 'new'}">{l.status === 'done' ? '✓' : l.status === 'failed' ? '!' : l.status === 'in_progress' ? '•' : ''}</span>
              <span>{lf(l, 'title')}<small class="muted"> · {tkind(l.kind)}{#if l.score != null} · {l.score}%{/if}</small>
                {#if triesOf(l.id).length > 1 || l.status === 'failed'}<small class="tr-tries">{#each triesOf(l.id) as a}<span class:ok={a.passed} title={fmtDateTime(a.finished_at)}>{tt('try_n', { n: a.n })}: {a.score}%</span>{/each}</small>{/if}
                {#if isLocked(l)}<span class="tr-unlock"><small class="tr-bad">{tt('tm_locked', { n: l.fails })}</small><button class="btn sm grad" disabled={busy} onclick={() => unlock(l)}>{tt('tm_unlock')}</button></span>{/if}
              </span></div>
          {/each}
        </div>
      {/each}
    </div>

    {#if det.meetings?.length || det.notes?.length || det.can_note}
      <h3 class="u-d6f2af6">{tt('mt_h')}</h3>
      {#if det.meetings?.length}
        <ul class="tr-meets small">
          {#each det.meetings as m (m.id)}<li class:held={m.held}><span class="muted">{fmtDate(m.on)} · {tt('day', { n: m.day })}</span> <b>{lf(m, 'title')}</b>{#if m.minutes} · {tt('mt_min', { n: m.minutes })}{/if}{#if m.held} <span class="muted">✓</span>{/if}</li>{/each}
        </ul>
      {/if}
      {#if det.can_note}
        <div class="tr-noteform">
          <textarea rows="2" bind:value={note} maxlength="2000" placeholder={tt('mt_ph')} aria-label={tt('mt_note')}></textarea>
          <div class="row wrap">
            {#each NOTE_ST as s}<button class="chip tr-st-{s}" class:on={noteSt === s} aria-pressed={noteSt === s} onclick={() => (noteSt = s)}>{tt(`mt_${s}`)}</button>{/each}
            {#if det.meetings?.length}<select bind:value={noteEv} aria-label={tt('mt_which')}><option value={null}>{tt('mt_any')}</option>{#each det.meetings as m}<option value={m.id}>{tt('day', { n: m.day })} · {lf(m, 'title')}</option>{/each}</select>{/if}
            <button class="btn grad sm" disabled={busy || !note.trim()} onclick={addNote}>{tt('mt_save')}</button>
          </div>
          {#if noteSt === 'risk'}<small class="muted">{tt('mt_risk_hint')}</small>{/if}
        </div>
      {/if}
      {#each det.notes ?? [] as n (n.id)}
        <div class="tr-note"><div class="row wrap"><span class="chip tr-st-{n.status} on">{tt(`mt_${n.status}`)}</span><small class="muted">{n.author ?? '—'} · {fmtDateTime(n.created_at)}{#if n.event} · {n.event}{/if}</small></div><p>{n.body}</p></div>
      {/each}
    {/if}

    <h3 class="u-d6f2af6">{tt('tm_scen')}</h3>
    <div class="tr-mscen small">
      {#each det.trainer as s}<span class="chip" title={tt('tm_attempts', { n: s.attempts })}>{ratingIco(s.last_rating)} {lf(s, 'title')}</span>{/each}
    </div>
    <div class="row u-092b7a7"><button class="btn" onclick={() => (det = null)}>{tt('close')}</button></div>
  </Modal>
{/if}
