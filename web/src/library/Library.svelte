<script lang="ts">
  import { confirmBox } from '../lib/dialog.svelte';
  import PageHelp from '../components/PageHelp.svelte';
  // Страница #/library: поиск и фильтры, «Рекомендовано мне» по зонам роста, статусы «хочу / читаю / изучено».
  import { api } from '../lib/api';
  import Modal from '../components/Modal.svelte';
  import { app } from '../lib/state.svelte';
  import { lt, ln } from './l18n';
  import { parseEmbed } from './embed';
  import LibCard from './LibCard.svelte';
  import Icon from '../components/Icon.svelte';
  import { catColor, fmt, ytThumb } from './cat';
  import LibForm from './LibForm.svelte';
  import LibQuiz from './LibQuiz.svelte';
  import LibQuizEdit from './LibQuizEdit.svelte';
  import LibPlayer from './LibPlayer.svelte';
  import './library.css';

  let data: any = $state(null), err = $state(false);
  let text = $state(''), kind = $state(''), category = $state(''), status = $state(''), all = $state(false);
  let form: any = $state(null), playing: any = $state(null), earned: any[] = $state([]), quiz: any = $state(null), quizEdit: any = $state(null);
  let timer: ReturnType<typeof setTimeout> | undefined, seq = 0;

  async function load() {
    const my = ++seq;
    const p = new URLSearchParams();
    if (text.trim()) p.set('q', text.trim());
    if (kind) p.set('kind', kind);
    if (category) p.set('category', category);
    if (status) p.set('status', status);
    if (all) p.set('all', '1');
    try { const r = await api.get(`/api/library?${p}`); if (my === seq) { data = r; err = false; } } catch { if (my === seq) err = true; }
  }
  load();
  // поиск — с небольшой задержкой, остальные фильтры — сразу
  function typing() { clearTimeout(timer); timer = setTimeout(load, 250); }

  const filtering = $derived(!!(text.trim() || kind || category || status || all));
  const total = $derived(data ? data.items.length : 0);
  const st = $derived(data?.stats);
  const going = $derived(data ? data.items.filter((x: any) => x.my?.status === 'reading') : []);
  const pts = (k: string) => st?.weight?.[k] ?? 0;
  const lvName = (n: number) => lt('lv_' + n);

  function patchLocal(id: number, my: any) {
    for (const list of [data.items, data.recommended]) for (const it of list) if (it.id === id) it.my = my;
  }
  async function setStatus(id: number, s: string | null) {
    const before = data.items.find((x: any) => x.id === id)?.my ?? data.recommended.find((x: any) => x.id === id)?.my ?? null;
    patchLocal(id, s ? { status: s, note: before?.note ?? '' } : null);
    try {
      const pr = await api.put(`/api/library/${id}/progress`, { status: s });
      if (pr?.new_badges?.length) earned = pr.new_badges;
      const r = await api.get('/api/library?' + new URLSearchParams(all ? { all: '1' } : {}));
      data.done = r.done; data.stats = r.stats; data.recommended = r.recommended;
    } catch { patchLocal(id, before); }
  }
  async function toggle(it: any) {
    if (it.active && !await confirmBox(lt('hide_q'))) return;
    try {
      if (it.active) await api.del(`/api/library/${it.id}`);
      else await api.put(`/api/library/${it.id}`, { ...it, comp: it.comp, active: true });
      await load();
    } catch { err = true; }
  }
  const saved = () => { form = null; load(); };
  // тест пройден: «Изучено» поставлено сервером — перечитать список и показать новые значки
  async function quizDone(r: any) { if (r.new_badges?.length) earned = r.new_badges; await load(); }
</script>

<header class="page-head">
  <div><h1>{lt('title')}<PageHelp topic="library" /></h1><p class="sub">{lt('sub')}</p></div>
  <div class="head-actions">
    {#if data?.can_edit}<button class="btn grad" onclick={() => (form = {})}>＋ {lt('add')}</button>{/if}
  </div>
</header>

{#if err && !data}<div class="alert">{lt('err')}</div>
{:else if !data}<span class="spin"></span>
{:else}
  {#if !filtering}
    <div class="l-stats">
      <div class="card l-stat"><span class="muted small">{lt('st_points')}</span><b>{fmt(st.points)}</b></div>
      <div class="card l-stat"><span class="muted small">{lt('st_books')}</span><b>{st.by_kind.book ?? 0}</b></div>
      <div class="card l-stat"><span class="muted small">{lt('st_video')}</span><b>{(st.by_kind.video ?? 0) + (st.by_kind.article ?? 0)}</b></div>
      <div class="card l-stat"><span class="muted small">{lt('st_level')}</span><b>{lvName(st.level)}</b></div>
    </div>

    <div class="l-split">
      <section class="card l-ladder">
        <h2 class="l-sec">{lt('ladder')}</h2>
        <p class="muted small">{lt('ladder_sub')}</p>
        <ol class="l-lv">
          {#each st.levels as need, i}
            {@const n = i + 1}
            <li class:cur={st.level === n - 1} class:ok={st.level >= n}>
              <span class="l-dot">{#if st.level >= n}<Icon name="check" />{:else}{n}{/if}</span>
              <span class="l-lvt"><b>{lvName(n)}</b><span class="muted small">{need} {lt('need')}</span></span>
              <span class="l-lvs">{st.level >= n ? lt('lv_open') : st.level === n - 1 ? lt('lv_now') : lt('lv_lock')}</span>
            </li>
          {/each}
        </ol>
        {#if st.next !== null}
          <div class="l-bar2" role="progressbar" aria-valuemin="0" aria-valuemax={st.next} aria-valuenow={st.points}><i style:width={Math.min(100, (st.points / st.next) * 100) + '%'}></i></div>
          <p class="muted small">{lt('lv_left', { n: fmt(st.left) })}</p>
        {:else}<p class="muted small">{lt('lv_top')}</p>{/if}
      </section>

      <section class="card l-going">
        <h2 class="l-sec">{lt('going')}</h2>
        {#if !going.length}<p class="muted small">{lt('going_none')}</p>{/if}
        {#each going.slice(0, 5) as it (it.id)}
          <button class="l-mini" style:--cc={catColor(it.category)} onclick={() => (it.url && parseEmbed(it.url).type !== 'link' ? (playing = it) : it.has_quiz ? (quiz = it) : setStatus(it.id, 'done'))}>
            <span class="l-chip"></span>
            <span class="l-mt"><b>{it.title}</b><span class="muted xs">{it.author}{it.author && it.category ? ' · ' : ''}{it.category}</span></span>
          </button>
        {/each}
      </section>
    </div>
  {/if}

  {#if !filtering && data.recommended.length}
    <section class="l-rec">
      <h2 class="l-sec">{lt('rec_title')}</h2>
      <p class="muted small">{lt('rec_sub')}</p>
      <div class="l-gaps"><span class="muted xs">{lt('rec_gaps')}:</span>{#each data.gaps as g}<span class="l-tag comp">{ln(g.name)}</span>{/each}</div>
      <div class="l-grid">
        {#each data.recommended as it (it.id)}
          <LibCard {it} pts={pts(it.kind)} onstatus={setStatus} onplay={(x) => (playing = x)} onedit={(x) => (form = x)} onhide={toggle} onquiz={(x) => (quiz = x)} onquizedit={(x) => (quizEdit = x)} canEdit={data.can_edit} />
        {/each}
      </div>
    </section>
  {/if}

  <h2 class="l-sec">{lt('catalog')}</h2>
  <div class="l-bar">
    <input class="s" type="search" placeholder={lt('search')} bind:value={text} oninput={typing} aria-label={lt('search')} />
    <select bind:value={status} onchange={load} aria-label={lt('all_status')}><option value="">{lt('all_status')}</option>{#each ['wish', 'reading', 'done'] as s}<option value={s}>{lt('s_' + s)}</option>{/each}</select>
    {#if data.can_edit}<label class="chk small"><input type="checkbox" bind:checked={all} onchange={load} />{lt('show_hidden')}</label>{/if}
  </div>
  <div class="l-kinds">
    <button class:on={!kind} onclick={() => { kind = ''; load(); }}>{lt('all')}</button>
    {#each ['book', 'video', 'article', 'course', 'link'] as k}<button class:on={kind === k} onclick={() => { kind = k; load(); }}>{lt('k_' + k)}</button>{/each}
  </div>
  {#if data.categories.length}
    <div class="l-kinds l-cats">
      <button class:on={!category} onclick={() => { category = ''; load(); }}>{lt('all_cat')}</button>
      {#each data.categories as c}<button class:on={category === c} style:--cc={catColor(c)} onclick={() => { category = c; load(); }}><i class="l-dotc"></i>{c}</button>{/each}
    </div>
  {/if}

  {#if !total}<div class="card"><p class="muted">{lt('empty')}</p></div>{/if}
  <div class="l-grid">
    {#each data.items as it (it.id)}
      <LibCard {it} pts={pts(it.kind)} onstatus={setStatus} onplay={(x) => (playing = x)} onedit={(x) => (form = x)} onhide={toggle} onquiz={(x) => (quiz = x)} onquizedit={(x) => (quizEdit = x)} canEdit={data.can_edit} />
    {/each}
  </div>
{/if}

{#if earned.length}
  <Modal onclose={() => (earned = [])}>
    <h2 class="l-sec">{lt('new_badge')}</h2>
    {#each earned as b}<p class="l-earned"><span class="l-ei" aria-hidden="true">{b.icon}</span><b>{app.lang === 'uz' ? b.name_uz : b.name_ru}</b></p>{/each}
    <div class="row"><a class="btn primary" href="#/path">{lt('see_badges')}</a><button class="btn" onclick={() => (earned = [])}>{lt('close')}</button></div>
  </Modal>
{/if}
{#if quiz}<LibQuiz item={quiz} onclose={() => (quiz = null)} ondone={quizDone} />{/if}
{#if quizEdit}<LibQuizEdit item={quizEdit} onclose={() => (quizEdit = null)} onsaved={() => { quizEdit = null; load(); }} />{/if}
{#if form}<LibForm item={form.id ? form : null} categories={data.categories} comps={data.comps} onclose={() => (form = null)} onsaved={saved} />{/if}
{#if playing}
  <Modal wide onclose={() => (playing = null)}>
    <h2 class="u-94aa034">{playing.title}</h2>
    <LibPlayer e={parseEmbed(playing.url)} title={playing.title} />
    {#if playing.author}<p class="muted small u-d2c171b">{playing.author}</p>{/if}
    <div class="row u-3c34e67"><a class="btn" href={playing.url} target="_blank" rel="noopener noreferrer">{lt('read')}</a><button class="btn" onclick={() => (playing = null)}>✕</button></div>
  </Modal>
{/if}
