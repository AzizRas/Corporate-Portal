<script lang="ts">
  import { confirmBox } from '../lib/dialog.svelte';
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
    if (kind === 'clear') {
      const warn = r.last_ready?.verdict !== 'ready' ? `\n\n${tt('tm_confirm_warn')}` : '';
      if (!await confirmBox(tt('tm_confirm_clear', { name: r.user.name }) + warn)) return;
    }
    if (kind === 'revoke' && !await confirmBox(tt('tm_confirm_revoke', { name: r.user.name }))) return;
    busy = true;
    try { await api.post(`/api/training/team/${r.user.id}/${kind}`); await load(); det = await api.get(`/api/training/team/${r.user.id}`); }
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
  const days = $derived<number[]>(det ? ([...new Set<number>(det.lessons.map((l: any) => l.day as number))] as number[]).sort((a, b) => a - b) : []);
  const ratingIco = (r: string | null) => (r === 'best' ? '✓' : r === 'ok' ? '~' : r === 'bad' ? '!' : '—');
</script>

{#if !data}<div class="tr-center">{#if err}<p class="muted">{err}</p>{:else}<span class="spin"></span>{/if}</div>{:else}
  <section class="card hl">
    <h2>{tt('tm_title')}</h2>
    <p class="muted">{tt('tm_sub')}</p>
    <div class="tabs u-2d724d0">
      <button class:on={filter === 'all'} onclick={() => (filter = 'all')}>{tt('tm_filter_all')} · {data.rows.length}</button>
      <button class:on={filter === 'wait'} onclick={() => (filter = 'wait')}>{tt('tm_filter_wait')} · {data.rows.filter((r: any) => !r.cleared).length}</button>
      <button class:on={filter === 'cleared'} onclick={() => (filter = 'cleared')}>{tt('tm_filter_cleared')} · {data.rows.filter((r: any) => r.cleared).length}</button>
    </div>
  </section>

  <div class="stack u-a26bda7">
    {#each rows as r}
      <button class="card tr-trow" onclick={() => open(r.user.id)}>
        <Avatar u={r.user} size={44} />
        <div class="tr-tmain">
          <b>{r.user.name}</b>
          <div class="muted small">{r.user.position}{#if r.mentor} · {tt('tm_mentor')}: {r.mentor.name}{/if}</div>
        </div>
        <div class="tr-tprog">
          <div class="row u-a562f4f"><b>{r.pct}%</b><span class="muted xs">{#if r.plan && !r.plan.started}{tt('starts_h', { d: fmtDate(r.plan.starts_on) })}{:else}{tt('day_of', { n: r.day, m: r.days_total || 10 })}{/if}</span></div>
          <div class="tr-bar sm"><i style:width={`${r.pct}%`}></i></div>
          <div class="muted xs">{tt('lessons_done', { n: r.done, m: r.total })}</div>
        </div>
        <div class="tr-tmeta small">
          <div><span class="muted">{tt('tm_ready')}:</span> {#if r.last_ready}<b class="tr-v-{r.last_ready.verdict}">{r.last_ready.score}% · {verdictLabel(r.last_ready.verdict)}</b>{:else}<span class="muted">{tt('tm_no_ready')}</span>{/if}</div>
          <div><span class="muted">{tt('tm_trainer')}:</span> {r.trainer.best}/{r.trainer.tried}</div>
          <div class="muted xs">{tt('tm_last')}: {r.last_at ? fmtDate(r.last_at) : tt('tm_never')}</div>
        </div>
        <div class="tr-tstat">
          {#if r.cleared}<span class="chip tr-chip-ok">✓ {tt('cleared')}</span>
          {:else if r.recommended}<span class="chip tr-chip-warn">★ {tt('recommended')}</span>{/if}
          {#if !r.cleared && r.plan?.behind > 0}<span class="chip tr-chip-warn">{tt('behind', { n: r.plan.behind })}</span>{/if}
        </div>
      </button>
    {:else}<div class="card"><p class="muted">{tt('tm_empty')}</p></div>{/each}
  </div>
{/if}

{#if det}
  <Modal wide onclose={() => (det = null)}>
    {@const r = det.row}
    <div class="tr-mhead">
      <Avatar u={r.user} size={52} />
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
