<script lang="ts">
  import Icon from '../components/Icon.svelte';
  import { api } from '../lib/api';
  import { alertBox, deferDelete } from '../lib/dialog.svelte';
  import { app } from '../lib/state.svelte';
  import { pageTitle } from '../lib/nav';
  import { wt } from '../lib/w18n';
  import { yt, type YKey } from './y18n';
  import './goals.css';

  // #/growth/goals: план сотрудника на год. Цели стоят на тропе к вершине, выполненные продвигают по ней вверх.
  type Area = 'work' | 'learn' | 'life';
  interface Goal { id: number; text: string; measure: string; area: Area; quarter: number; shared: boolean; done: boolean }
  const AREAS: Area[] = ['work', 'learn', 'life'], ROMAN = ['I', 'II', 'III', 'IV'];
  const IDEAS: [YKey, Area, number][] = [['i_role', 'work', 4], ['i_mentor', 'work', 3], ['i_lang', 'learn', 2], ['i_books', 'learn', 4], ['i_sport', 'life', 1], ['i_trip', 'life', 3]];
  const blank = () => ({ text: '', measure: '', area: 'work' as Area, quarter: 1, shared: true });

  let goals: Goal[] = $state([]), max = $state(5), loaded = $state(false), failed = $state(false), busy = $state(false);
  let form = $state(blank()), editId: number | null = $state(null);
  let formEl: HTMLFormElement | undefined = $state(), textEl: HTMLTextAreaElement | undefined = $state();

  async function load() {
    try { const r = await api.get('/api/goals'); goals = r.items; max = r.max; failed = false; loaded = true; }
    catch { if (!loaded) failed = true; }
  }
  $effect(() => { load(); });

  const done = $derived(goals.filter((g) => g.done).length);
  const progress = $derived(!goals.length ? yt('p_none') : done === goals.length ? yt('p_all') : yt('p_some', { d: done, n: goals.length }));

  // тропа: выполненные цели уже позади, остальные впереди по кварталам; последняя — на вершине
  const TRAIL = [[96, 298], [214, 270], [250, 226], [330, 204], [318, 158], [380, 128], [372, 50]];
  const TRAIL_D = 'M' + TRAIL.map((p) => p.join(' ')).join(' L');
  const LENS = TRAIL.slice(1).map((p, i) => Math.hypot(p[0] - TRAIL[i][0], p[1] - TRAIL[i][1]));
  function point(share: number): [number, number] {
    let left = share * LENS.reduce((a, b) => a + b, 0), i = 0;
    while (i < LENS.length - 1 && left > LENS[i]) left -= LENS[i++];
    const k = Math.min(1, left / LENS[i]), [a, b] = [TRAIL[i], TRAIL[i + 1]];
    return [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k];
  }
  const stops = $derived([...goals.filter((g) => g.done), ...goals.filter((g) => !g.done)].map((g, i) => ({ g, at: point((i + 1) / goals.length) })));

  function focusForm() { formEl?.scrollIntoView({ block: 'nearest' }); textEl?.focus({ preventScroll: true }); }
  function reset() { editId = null; form = blank(); }
  function useIdea([key, area, quarter]: [YKey, Area, number]) { form = { ...blank(), text: yt(key), area, quarter }; focusForm(); }
  async function edit(g: Goal) {
    editId = g.id; form = { text: g.text, measure: g.measure, area: g.area, quarter: g.quarter, shared: g.shared };
    await Promise.resolve(); requestAnimationFrame(focusForm);
  }
  async function save(e: SubmitEvent) {
    e.preventDefault();
    if (busy || !form.text.trim()) return;
    busy = true;
    try {
      if (editId === null) await api.post('/api/goals', form); else await api.put(`/api/goals/${editId}`, form);
      reset();
    } catch { alertBox(yt('err')); } finally { busy = false; }
    await load();
  }
  async function toggle(g: Goal) {
    try { await api.patch(`/api/goals/${g.id}`, { done: !g.done }); } catch { alertBox(yt('err')); }
    await load();
  }
  function remove() {
    const id = editId, prev = goals;
    if (id === null) return;
    reset();
    deferDelete(yt('short'), { hide: () => (goals = goals.filter((x) => x.id !== id)), restore: () => (goals = prev), commit: async () => { await api.del(`/api/goals/${id}`); await load(); } });
  }
</script>

{#if failed}
  <div class="card stack"><p>{yt('err_load')}</p><button class="btn" onclick={load}>{yt('retry')}</button></div>
{:else if loaded}
  <div class="yg">
    <header class="yg-hero">
      <div class="yg-say">
        <h1>{pageTitle(app.route, wt('i2_goals'))}</h1>
        <p>{yt('lead')}</p>
        <p class="yg-count" aria-live="polite">{progress}</p>
      </div>
      <svg viewBox="0 0 560 320" aria-hidden="true">
        <path d="M0 320V236L96 160L168 214L262 132L352 226L468 118L560 190V320Z" fill="#5a4bcb" />
        <path d="M20 320L200 196L250 204L372 50L450 166L490 158L560 246V320Z" fill="#2f2482" />
        <path d="M372 50L450 166L490 158L560 246V320H410L424 210L386 142Z" fill="#261c6e" />
        <path d="M372 50L330 103L350 98L364 114L380 98H404Z" fill="#fff" />
        <path d={TRAIL_D} fill="none" stroke="#9d92ee" stroke-width="3" stroke-dasharray="3 8" stroke-linecap="round" />
        <path d={TRAIL_D} pathLength="100" fill="none" stroke="#35d3e8" stroke-width="5" stroke-linejoin="round" stroke-dasharray="{goals.length ? (done / goals.length) * 100 : 0} 200" />
        <circle cx="96" cy="298" r="6" fill="#35d3e8" />
        {#each stops as s (s.g.id)}
          <g transform="translate({s.at[0]} {s.at[1]})">
            <circle r="17" fill={s.g.done ? '#35d3e8' : '#fff'} stroke="#2f2482" stroke-width="2" />
            {#if s.g.done}<path d="M-7 0L-2 5L7 -5" fill="none" stroke="#221a63" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" />
            {:else}<text y="5" text-anchor="middle">{ROMAN[s.g.quarter - 1]}</text>{/if}
          </g>
        {/each}
      </svg>
    </header>

    <div class="yg-cols">
      <div class="yg-list">
        {#if !goals.length}
          <section class="card yg-ideas">
            <h2>{yt('ideas')}</h2>
            <p class="muted">{yt('ideas_hint')}</p>
            <div>{#each IDEAS as i (i[0])}<button type="button" onclick={() => useIdea(i)}>{yt(i[0])}</button>{/each}</div>
          </section>
        {/if}
        {#each goals as g (g.id)}
          <article class="card yg-goal" class:done={g.done}>
            <button type="button" class="yg-check" aria-pressed={g.done} aria-label={yt('done_a', { t: g.text })} onclick={() => toggle(g)}><span><Icon inline name="check" /></span></button>
            <div>
              <h2>{g.text}</h2>
              {#if g.measure}<p class="muted">{yt('result', { t: g.measure })}</p>{/if}
              <p class="yg-meta"><b>{yt(`a_${g.area}`)}</b><span>{yt('quarter', { q: ROMAN[g.quarter - 1] })}</span><span>{yt(g.shared ? 'seen' : 'hidden')}</span></p>
            </div>
            <button type="button" class="yg-edit" aria-label={yt('edit_a', { t: g.text })} onclick={() => edit(g)}><Icon inline name="pencil" /></button>
          </article>
        {/each}
      </div>

      {#if editId !== null || goals.length < max}
        <form class="card yg-form" bind:this={formEl} onsubmit={save}>
          <h2>{yt(editId === null ? 'f_new' : 'f_edit')}</h2>
          <label>{yt('f_text')}<textarea rows="2" maxlength="160" placeholder={yt('f_text_ph')} bind:this={textEl} bind:value={form.text}></textarea></label>
          <label>{yt('f_measure')}<input maxlength="160" placeholder={yt('f_measure_ph')} bind:value={form.measure} /></label>
          <fieldset><legend>{yt('f_area')}</legend>
            <div class="yg-seg">{#each AREAS as a (a)}<button type="button" aria-pressed={form.area === a} onclick={() => (form.area = a)}>{yt(`a_${a}`)}</button>{/each}</div></fieldset>
          <fieldset><legend>{yt('f_quarter')}</legend>
            <div class="yg-seg">{#each ROMAN as r, i (r)}<button type="button" aria-label={yt('quarter', { q: r })} aria-pressed={form.quarter === i + 1} onclick={() => (form.quarter = i + 1)}>{r}</button>{/each}</div>
            <p class="muted small">{yt(`q${form.quarter}` as YKey)}</p></fieldset>
          <label class="yg-share"><input type="checkbox" bind:checked={form.shared} />{yt('f_shared')}</label>
          <div class="row">
            <button class="btn grad" disabled={busy || !form.text.trim()}>{yt(editId === null ? 'add' : 'save')}</button>
            {#if editId !== null}<button type="button" class="btn" onclick={reset}>{yt('cancel')}</button><button type="button" class="btn" onclick={remove}>{yt('del')}</button>{/if}
          </div>
        </form>
      {:else}<p class="card muted yg-full">{yt('full', { n: goals.length })}</p>{/if}
    </div>
  </div>
{/if}
