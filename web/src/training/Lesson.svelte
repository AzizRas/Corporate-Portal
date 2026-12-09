<script lang="ts">
  import { api, ApiError } from '../lib/api';
  import { md } from '../lib/md';
  import { app, go } from '../lib/state.svelte';
  import { tick } from 'svelte';
  import { fmtDateTime } from '../lib/format';
  import Icon from '../components/Icon.svelte';
  import { tt, lf, tkind, KIND_SVG } from './tr18n';
  import { T, loadMe } from './store.svelte';
  import Video from './Video.svelte';
  import Blocks from './Blocks.svelte';

  let { id }: { id: number } = $props();
  let data: any = $state(null), err = $state(''), busy = $state(false), lockedDay = $state<number | null>(null);
  let cur = $state(0);                                  // текущий вопрос попытки
  let picked: Record<number, number | number[]> = $state({});   // выбор в текущей попытке (верно или нет — не показываем до конца)
  let multi: Record<number, number[]> = $state({});              // «несколько ответов»: отмечено, но ещё не отправлено
  let note = $state(''), noteSaved = $state(false);

  const L = $derived(data?.lesson);
  const QS = $derived(data?.quiz_state);                 // попытки: attempt, fails, tries, wait_until, locked, passed, history
  const result = $derived(data?.result);
  const isQuiz = $derived(L && (L.kind === 'quiz' || L.kind === 'exam') && L.quiz_n > 0);
  const inAttempt = $derived(!!QS?.attempt);
  const done = $derived(data?.progress?.status === 'done');
  const failed = $derived(isQuiz ? !!result && !result.passed && !inAttempt : data?.progress?.status === 'failed');
  const nAnswered = $derived(Object.keys(picked).length);
  const isInternal = $derived(!!L?.link && L.link.startsWith('#'));
  // назад — к курсу этого урока (у стажёра это его план, у сотрудника на линии — один из его курсов)
  const courseHref = $derived(L?.course_id ? `#/training/course/${L.course_id}` : '#/training/course');

  async function load() {
    try {
      const r = await api.get(`/api/training/lessons/${id}`);
      data = r; picked = {}; lockedDay = null;
      if (r.quiz_state?.attempt) r.lesson.quiz.forEach((q: any, i: number) => { if (q.answered) picked[i] = q.answered.choice; });
      const first = r.lesson.quiz.findIndex((q: any) => !q.answered);
      cur = first < 0 ? Math.max(0, r.lesson.quiz.length - 1) : first;
      note = r.progress?.note ?? '';
      readUntil = Date.now() + (r.read_wait ?? 0) * 1000;
    } catch (e) {
      if (e instanceof ApiError && e.code === 'day_locked') lockedDay = e.body?.day ?? null;
      else err = tt('error');
    }
  }
  load();

  const isChosen = (i: number, k: number) => { const p = picked[i]; return Array.isArray(p) ? p.includes(k) : p === k; };
  function toggle(i: number, k: number) {
    if (picked[i] !== undefined) return;
    const cur = multi[i] ?? [];
    multi[i] = cur.includes(k) ? cur.filter((x) => x !== k) : [...cur, k];
  }
  async function pick(i: number, k: number | number[]) {
    if (picked[i] !== undefined || busy) return;
    busy = true;
    try { const r = await api.post(`/api/training/lessons/${id}/answer`, { i, choice: k }); picked[i] = r.choice; if (i < L.quiz.length - 1) setTimeout(() => { if (cur === i) cur = i + 1; }, 350); }
    catch (e) { if (e instanceof ApiError && e.code === 'changed') await load(); else err = e instanceof ApiError && e.code === 'finished' ? '' : tt('error'); }
    finally { busy = false; }
  }
  async function finish() {
    busy = true; err = '';
    try { await api.post(`/api/training/lessons/${id}/finish`); await load(); await loadMe(true); }
    catch { err = tt('error'); } finally { busy = false; }
  }
  async function retake() {
    busy = true; err = '';
    try { await api.post(`/api/training/lessons/${id}/retry`); await load(); }
    catch (e) { if (e instanceof ApiError && (e.code === 'wait' || e.code === 'locked')) await load(); else err = tt('error'); }
    finally { busy = false; }
  }
  async function complete() {
    busy = true; err = '';
    try { await api.post(`/api/training/lessons/${id}/complete`, { note, read: true }); noteSaved = true; await load(); await loadMe(true); }
    catch (e) {
      if (e instanceof ApiError && e.code === 'too_fast') readUntil = Date.now() + (e.body?.wait ?? 5) * 1000;
      else if (e instanceof ApiError && e.code === 'not_read') reachedEnd = false;
      else err = tt('error');
    } finally { busy = false; }
  }

  // часы — для паузы между попытками и «ещё N сек» чтения
  let now = $state(Date.now()), readUntil = $state(0);
  $effect(() => { const t = setInterval(() => (now = Date.now()), 1000); return () => clearInterval(t); });
  const waitLeft = $derived(QS?.wait_until ? Math.max(0, Math.ceil((+new Date(QS.wait_until) - now) / 1000)) : 0);
  $effect(() => { if (QS?.wait_until && waitLeft === 0 && !inAttempt) load(); });   // пауза кончилась — кнопка сама станет доступной
  const readLeft = $derived(Math.max(0, Math.ceil((readUntil - now) / 1000)));
  const optText = (q: any, k: number | number[]) => (Array.isArray(k) ? k : [k]).map((x) => q.opts.find((o: any) => o.k === x)?.[app.lang === 'uz' ? 'uz' : 'ru']).filter(Boolean).join('; ');
  const mmss = (s: number) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
  const showNote = $derived(L && (L.kind === 'task' || L.kind === 'practice'));
  /** «Изучил — дальше»: отмечает урок и сразу открывает следующий. */
  async function studyNext() {
    if (!reachedEnd || readLeft > 0) return;
    await complete();
    if (data?.progress?.status === 'done' && data.next) go(`/training/lesson/${data.next}`);
  }

  // место урока в дне плана: «День 4 · урок 2 из 4»
  const pos = $derived.by(() => {
    const d = T.me?.days?.find((x: any) => x.lessons.some((l: any) => l.id === id));
    return d ? { d: d.day, i: d.lessons.findIndex((l: any) => l.id === id) + 1, n: d.lessons.length } : null;
  });
  // полоса сверху: сколько урока прочитано (прокрутка страницы); у теста — сколько вопросов отвечено
  let readPct = $state(0), reachedEnd = $state(false);   // «прочитан до конца» — страница хоть раз долистана вниз
  function onScroll() {
    const h = document.documentElement, max = h.scrollHeight - h.clientHeight;
    readPct = max > 8 ? Math.min(100, Math.round((h.scrollTop / max) * 100)) : 100;
    if (readPct >= 97) reachedEnd = true;
  }
  $effect(() => { if (data) tick().then(onScroll); });
  const barPct = $derived(!L ? 0 : done ? 100 : isQuiz ? (inAttempt ? Math.round((nAnswered / L.quiz.length) * 100) : 0) : readPct);

  /* ---------- проверка «своими словами» ---------- */
  let oq: { i: number | null; q: string; a: string; res: any; busy: boolean }[] = $state([]);
  let oqBusy = $state(false), oqMeta = $state({ ai: false, limit: false, asked: false });
  async function ask() {
    oqBusy = true; err = '';
    try {
      const r = await api.post(`/api/training/lessons/${id}/open/ask`);
      oq = r.questions.map((x: any) => ({ i: x.i, q: x.q, a: '', res: null, busy: false }));
      oqMeta = { ai: r.ai, limit: r.limit, asked: true };
    } catch { err = tt('error'); } finally { oqBusy = false; }
  }
  async function check(o: (typeof oq)[number]) {
    if (!o.a.trim() || o.busy) return;
    o.busy = true;
    try { o.res = await api.post(`/api/training/lessons/${id}/open/check`, { i: o.i, q: o.q, answer: o.a }); }
    catch { err = tt('error'); } finally { o.busy = false; }
  }
</script>

<svelte:window onscroll={onScroll} onresize={onScroll} />

<div class="tr-ltop">
  <a class="tr-x" href={courseHref} aria-label={tt('close_lesson')} title={tt('close_lesson')}><Icon name="close" /></a>
  <div class="tr-ltop-m">
    <span class="muted small">{pos ? tt('lesson_pos', { d: pos.d, i: pos.i, n: pos.n }) : tt('back_plan')}</span>
    <div class="tr-bar sm" role="progressbar" aria-valuenow={barPct} aria-valuemin="0" aria-valuemax="100"><i style:width={`${barPct}%`}></i></div>
  </div>
</div>

{#if lockedDay != null}
  <div class="card tr-dlock"><span class="tr-badge-i lg" aria-hidden="true"><Icon name="lock" /></span>
    <div><b>{tt('day_locked_h')}</b><p class="muted">{tt('day_locked_t', { n: lockedDay })}</p><a class="btn grad" href={courseHref}>{tt('to_plan')}</a></div></div>
{:else if err && !data}<div class="card"><p class="muted">{err}</p></div>
{:else if !data}<div class="tr-center"><span class="spin"></span></div>
{:else}
  <article class="tr-lesson">
    <header class="tr-lhead">
      <div class="row wrap u-33fcd4c">
        <span class="chip">{tt('lesson_day', { n: L.day })}</span><span class="chip tr-kchip"><Icon name={KIND_SVG[L.kind] ?? 'news'} inline /> {tkind(L.kind)}</span>
        {#if done}<span class="chip tr-chip-ok"><Icon name="check" inline /> {tt('st_done')}</span>{:else if failed}<span class="chip tr-chip-bad">{tt('st_failed')}</span>{/if}
      </div>
      <h2>{lf(L, 'title')}</h2>
    </header>

    {#if L.blocks?.length}<Blocks blocks={L.blocks} />
    {:else}
      {#if lf(L, 'body')}<div class="card md tr-body">{@html md(lf(L, 'body'))}</div>{/if}
      {#if L.video_url}<div class="card tr-vid"><Video url={L.video_url} /></div>{/if}
    {/if}
    {#if L.link}
      <div class="row wrap">
        {#if isInternal}<a class="btn" href={L.link}>{L.link.startsWith('#/assist') ? tt('open_assist') : tt('open_link')} →</a>
        {:else}<a class="btn" href={L.link} target="_blank" rel="noopener noreferrer">{tt('open_link')} ↗</a>{/if}
      </div>
    {/if}

    <!-- тест / экзамен: без подсказок во время попытки, правильные ответы — только после сдачи -->
    {#if isQuiz}
      <section class="card tr-quiz">
        {#if inAttempt}
          {@const q = L.quiz[cur]}
          <div class="tr-qhead"><span class="muted small">{tt('q_of', { n: cur + 1, m: L.quiz.length })} · {tt('try_of', { n: QS.attempt, m: QS.tries })} · {tt('pass_need', { n: L.pass_score })}</span>
            <div class="tr-segs" aria-hidden="true">{#each L.quiz as _, i}<i class:ans={picked[i] !== undefined} class:cur={i === cur}></i>{/each}</div></div>
          <h3 class="tr-q">{lf(q, 'q')}</h3>
          {#if q.img}<img class="tr-qimg" src={q.img} alt="" />{/if}
          {#if q.yt}<div class="tr-qvid"><Video url={q.yt} /></div>{/if}
          {#if q.t === 'multi'}
            <p class="muted small">{tt('q_multi')}</p>
            <div class="tr-opts" role="group">
              {#each q.opts as o}
                {@const on = picked[cur] !== undefined ? isChosen(cur, o.k) : (multi[cur] ?? []).includes(o.k)}
                <button class="tr-opt sq" role="checkbox" aria-checked={on} disabled={picked[cur] !== undefined || busy} class:chosen={on} onclick={() => toggle(cur, o.k)}>
                  <span class="tr-mark" aria-hidden="true">{#if on}<Icon name="check" />{/if}</span><span class="tr-opt-b"><span>{app.lang === 'uz' ? o.uz : o.ru}</span>{#if o.img}<img class="tr-oimg" src={o.img} alt="" loading="lazy" />{/if}</span>
                </button>
              {/each}
            </div>
            {#if picked[cur] === undefined}<div><button class="btn grad" disabled={busy || !(multi[cur] ?? []).length} onclick={() => pick(cur, multi[cur])}>{tt('q_answer')}</button></div>{/if}
          {:else}
            <div class="tr-opts" role="radiogroup">
              {#each q.opts as o}
                <button class="tr-opt" role="radio" aria-checked={isChosen(cur, o.k)} disabled={picked[cur] !== undefined || busy} class:chosen={isChosen(cur, o.k)}
                  onclick={() => pick(cur, o.k)}>
                  <span class="tr-mark" aria-hidden="true">{#if isChosen(cur, o.k)}<Icon name="check" />{/if}</span><span class="tr-opt-b"><span>{app.lang === 'uz' ? o.uz : o.ru}</span>{#if o.img}<img class="tr-oimg" src={o.img} alt="" loading="lazy" />{/if}</span>
                </button>
              {/each}
            </div>
          {/if}
          <p class="muted xs">{tt('quiz_rules')}</p>
          <div class="row wrap">
            {#if cur > 0}<button class="btn" onclick={() => (cur -= 1)}>{tt('prev')}</button>{/if}
            {#if cur < L.quiz.length - 1}<button class="btn" class:grad={picked[cur] !== undefined} disabled={picked[cur] === undefined} onclick={() => (cur += 1)}>{tt('next')} →</button>
            {:else}<button class="btn grad" disabled={busy || nAnswered < L.quiz.length} onclick={finish}>{tt('finish')}</button>{/if}
          </div>
        {:else if result}
          <div class="tr-res" class:ok={result.passed}>
            <div class="big-num">{result.score}%</div>
            <div>
              <b>{result.passed ? tt('score_pass', { n: result.score }) : tt('score_fail2', { n: result.score, p: result.pass_score })}</b>
              <div class="muted small">{tt('correct_n', { n: result.correct, m: result.total })} · {tt('pass_need', { n: result.pass_score })}</div>
            </div>
          </div>
          {#if !result.passed}
            {#if QS.locked}
              <div class="alert">{tt('quiz_locked', { n: QS.fails })}</div>
            {:else}
              <p class="muted small">{tt('tries_left', { n: QS.tries - QS.fails, m: QS.tries })} {tt('quiz_swap')}</p>
            {/if}
            {#if result.review?.length}
              <div class="tr-review"><b>{tt('review_h')}</b>
                <ul>{#each result.review as rl}<li><a href="#/training/lesson/{rl.id}">{lf(rl, 'title')}</a></li>{/each}</ul></div>
            {/if}
          {/if}
          <div class="row wrap u-72373b5">
            {#if !result.passed && !QS.locked}
              <button class="btn grad" disabled={busy || waitLeft > 0} onclick={retake}>{waitLeft > 0 ? tt('retake_in', { t: mmss(waitLeft) }) : tt('retake')}</button>
              <a class="btn" href={courseHref}>{tt('reread')}</a>
            {/if}
            {#if result.passed && data.next}<a class="btn grad" href="#/training/lesson/{data.next}">{tt('next_lesson')} →</a>{/if}
          </div>
          {#if result.passed && L.quiz.length}
            <h3>{tt('review')}</h3>
            <ol class="tr-rev">
              {#each L.quiz as q}
                {@const p = q.answered}
                <li class:okq={p?.correct} class:badq={p && !p.correct}>
                  <b>{lf(q, 'q')}</b>
                  {#if p}
                    {#if !p.correct}<div class="small tr-bad">{tt('your_answer')}: {optText(q, p.choice)}</div>{/if}
                    <div class="small">{tt('right_is')}: {optText(q, p.as ?? p.a)}</div>
                    <div class="muted small">{app.lang === 'uz' ? p.e_uz : p.e_ru}</div>
                  {/if}
                </li>
              {/each}
            </ol>
          {/if}
          {#if QS.history.length > 1 || !result.passed}
            <h3>{tt('tries_h')}</h3>
            <ul class="tr-hist">
              {#each QS.history as h}<li class:ok={h.passed}><b>{tt('try_n', { n: h.n })}</b><span>{h.score}%</span><small class="muted">{fmtDateTime(h.at)}</small></li>{/each}
            </ul>
          {/if}
        {/if}
      </section>
    {:else if showNote}
      <!-- задание / практика: заметка и отметка выполнения -->
      <section class="card tr-do">
        <label class="f">{tt('mark_done')}
          <textarea bind:value={note} placeholder={tt('note_ph')} rows="3" disabled={done}></textarea></label>
        <div class="row wrap">
          {#if done}<span class="chip tr-chip-ok">✓ {tt('marked')}</span>
            {#if data.next}<a class="btn grad" href="#/training/lesson/{data.next}">{tt('next_lesson')} →</a>{/if}
          {:else}<button class="btn grad" disabled={busy} onclick={complete}>✓ {tt('mark_done')}</button>{/if}
          {#if noteSaved}<span class="muted small">{tt('note_saved')}</span>{/if}
        </div>
      </section>
    {/if}

    <!-- ИИ «следит и проверяет» -->
    {#if (L.has_open || data.ai) && (!isQuiz || result?.passed)}
      <section class="card tr-ai">
        <div class="row wrap u-f3d7ce7">
          <h3 class="u-1169661">{tt('open_h')}</h3>
          {#if data.ai}<span class="tag">✦ {tt('ai_on')}</span>{:else}<span class="chip">{tt('ai_off')}</span>{/if}
        </div>
        <p class="muted xs">{data.ai ? tt('ai_note') : tt('open_builtin')}</p>
        {#if !oqMeta.asked}
          <button class="btn" disabled={oqBusy} onclick={ask}>{tt('open_ask')}</button>
        {:else}
          {#if oqMeta.limit}<div class="alert info">{tt('open_limit')}</div>{/if}
          {#each oq as o}
            <div class="tr-oq">
              <b>{o.q}</b>
              <textarea rows="3" bind:value={o.a} placeholder={tt('open_ph')} disabled={!!o.res}></textarea>
              {#if !o.res}<div><button class="btn sm grad" disabled={o.busy || !o.a.trim()} onclick={() => check(o)}>{tt('open_check')}</button></div>
              {:else}
                <div class="tr-fb" class:ok={o.res.ok}>
                  <b>{o.res.ok ? tt('open_good') : tt('open_fix_t')}</b>
                  {#if o.res.right.length}<div class="small"><span class="pill-ok">{tt('open_right')}</span><ul>{#each o.res.right as r}<li>{r}</li>{/each}</ul></div>{/if}
                  {#if o.res.fix.length}<div class="small"><span class="pill-warn">{tt('open_fix')}</span><ul>{#each o.res.fix as r}<li>{r}</li>{/each}</ul></div>{/if}
                  {#if o.res.model}<div class="small"><span class="muted">{tt('open_model')}</span><p>{o.res.model}</p></div>{/if}
                </div>
              {/if}
            </div>
          {:else}<p class="muted small">{tt('open_none')}</p>{/each}
        {/if}
      </section>
    {/if}

    {#if err}<div class="alert">{err}</div>{/if}
    <nav class="tr-lbar">
      {#if data.prev}<a class="btn" href="#/training/lesson/{data.prev}">{tt('prev_lesson')}</a>{/if}
      <span class="tr-lbar-sp"></span>
      {#if !isQuiz && !showNote && !done}<button class="btn grad" disabled={busy || !reachedEnd || readLeft > 0} onclick={studyNext}>{!reachedEnd ? tt('read_to_end') : readLeft > 0 ? tt('read_wait', { n: readLeft }) : tt('studied_next')}</button>
      {:else if data.next}<a class="btn" class:grad={done} href="#/training/lesson/{data.next}">{tt('next_lesson')}</a>
      {:else}<a class="btn" class:grad={done} href={courseHref}>{tt('to_plan')}</a>{/if}
    </nav>
  </article>
{/if}
