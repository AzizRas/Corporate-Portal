<script lang="ts">
  import { mt } from '../components/mark18n';
  // «Посещаемость»: день — ввод строкой за строкой, неделя и месяц — сводная таблица. Правят контролёр и администратор, руководитель смотрит свою ветку.
  import { api, download } from '../lib/api';
  import { confirmBox } from '../lib/dialog.svelte';
  import { dtf } from '../lib/dtf';
  import { fmtTime, monthLong } from '../lib/format';
  import { useLive } from '../lib/live.svelte';
  import { app } from '../lib/state.svelte';
  import { st as wd } from '../lib/s18n';
  import Icon from '../components/Icon.svelte';
  import ErrorState from '../components/ErrorState.svelte';
  import Skeleton from '../components/Skeleton.svelte';
  import Face from '../breaks/Face.svelte';
  import { add, dow, hits, rangeOf, stateOf, step, totals, type Day, type Pick, type Row, type View } from './core';
  import { dt, dtErr, type DKey } from './d18n';

  const STATES = ['in', 'off', 'sick', 'vacation', 'absent'] as const, PICKS = ['no', 'in', 'late', 'off', 'sick', 'vacation', 'absent'] as const;
  const tz = () => dtf('en-CA', { timeZone: 'Asia/Tashkent' }).format(new Date());
  let view: View = $state('day'), date = $state(tz()), d: any = $state(null), err: unknown = $state(null), msg = $state(''), bad = $state(false), busy = $state(false);
  let room: number | null = $state(null), find = $state(''), only: Pick | null = $state(null), undo: { day: string; ids: number[] } | null = $state(null);
  const range = $derived(rangeOf(view, date)), today = $derived((d?.today as string) ?? tz());
  let ask = 0;
  async function load() {
    const n = ++ask, [from, to] = rangeOf(view, date);
    try { const r = await api.get(`/api/davomat?from=${from}&to=${to}`); if (n === ask) { d = r; err = null; } } catch (e) { if (n === ask) err = e; }
  }
  $effect(() => { view; date; void load(); });
  // отметки сотрудников и записи других контролёров приходят сразу; пачку событий сводим в одно чтение
  let timer: ReturnType<typeof setTimeout> | undefined;
  useLive('breaks', () => { clearTimeout(timer); timer = setTimeout(load, 250); });
  $effect(() => () => clearTimeout(timer));

  const fresh = $derived(!!d && d.from === range[0] && d.to === range[1]);
  const base = $derived(((fresh ? d.people : []) as Row[]).filter((p) => (room === null || (room === 0 ? !p.room : p.room === room)) && p.name.toLowerCase().includes(find.trim().toLowerCase())));
  const sum = $derived(totals(base)), rows = $derived(only ? base.filter((p) => p.days.some((x) => hits(x, only!))) : base);
  const closed = $derived(((d?.closed ?? []) as { month: string; at: string; by: string | null }[]).find((m) => m.month === date.slice(0, 7)));
  const locked = $derived(!d?.can_edit || !!closed || date > today || date < d.edit_from);
  const todo = $derived(view === 'day' ? base.filter((p) => stateOf(p.days[0]) === 'no' && canRow(p)) : []);
  const known = $derived(base.filter((p) => stateOf(p.days[0])).length), entered = $derived(known - sum.no);
  const canRow = (p: Row) => !locked && (d.admin || p.id !== app.user?.id);
  // Chrome не знает узбекских названий месяцев («2026 M12 28»), поэтому узбекскую дату собираем сами
  const nice = (x: string) => (app.lang === 'uz' ? `${Number(x.slice(8))}-${monthLong(x).split(' ')[0].toLowerCase()}` : dtf('ru', { day: 'numeric', month: 'long', timeZone: 'UTC' }).format(new Date(`${x}T00:00:00Z`)));
  const title = $derived(view === 'day' ? `${wd(('d' + dow(date)) as any)}, ${nice(date)} ${date.slice(0, 4)}` : view === 'month' ? monthLong(date) : `${nice(range[0])} – ${nice(range[1])}`);
  const clear = () => { msg = ''; bad = false; undo = null; };
  const go = (v: View, x: string) => { clear(); view = v; date = x; };
  const say = (text: string, isBad = false) => { msg = text; bad = isBad; };

  async function act(fn: () => Promise<any>) {
    if (busy) return null;
    busy = true; clear(); let r: any = null;
    try { r = await fn(); } catch (e) { say(dtErr(e), true); }
    await load(); busy = false;
    return r;
  }
  const hm = (iso: string | null) => (iso ? new Date(iso).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Tashkent' }) : '');
  const nowHm = () => hm(new Date().toISOString());
  const put = (p: Row, x: Day, b: { status: string; time?: string; note?: string }) => act(() => api.put(`/api/davomat/${p.id}/${x.day}`, { note: x.entry?.note ?? '', ...b }));
  /** «Пришёл»: сегодня — нынешнее время, за прошлый день — начало смены; если человек отметился сам — его время. */
  const pick = (p: Row, x: Day, s: string) => { if (stateOf(x) !== s || !x.entry) void put(p, x, { status: s, time: s === 'in' ? hm(x.first ?? x.self) || (x.day === today ? nowHm() : x.start) : undefined }); };
  const setTime = (p: Row, x: Day, e: Event) => { const v = (e.currentTarget as HTMLInputElement).value; if (v && v !== hm(x.first)) void put(p, x, { status: 'in', time: v }); };
  const setNote = (p: Row, x: Day, e: Event) => { const v = (e.currentTarget as HTMLInputElement).value.trim(), s = stateOf(x); if (s && s !== 'no' && v !== (x.entry?.note ?? '')) void put(p, x, { status: s, time: hm(x.first), note: v }); };
  async function bulk() {
    if (!(await confirmBox(`${dt('bulkAsk')} ${todo.length}`, { ok: dt('bulk') }))) return;
    const day = date, r = await act(() => api.post('/api/davomat/bulk', { day, ids: todo.map((p) => p.id) }));
    if (r) { say(`${dt('bulkDone')} ${r.ids.length}${r.skipped ? `. ${dt('bulkSkip')} ${r.skipped}` : ''}`); undo = r.ids.length ? { day, ids: r.ids } : null; }
  }
  let rules: { grace: number; remind: number } | null = $state(null);
  async function saveRules(e: Event) { e.preventDefault(); if (await act(() => api.put('/api/davomat/settings', rules!))) { rules = null; say(dt('saved')); } }
  async function month(op: 'close' | 'open') {
    const no = totals(d.people).no, warn = op === 'close' ? [no ? `${dt('closeNo')} ${no}.` : '', d.pending ? `${dt('closePend')} ${d.pending}.` : ''] : [];
    if (await confirmBox([dt(op === 'close' ? 'closeAsk' : 'openAsk'), ...warn].filter(Boolean).join(' '), { title: title, ok: dt(op === 'close' ? 'closeM' : 'openM') })) await act(() => api.post(`/api/davomat/months/${date.slice(0, 7)}/${op}`, {}));
  }
  const back = () => { const u = undo!; void act(() => api.post('/api/davomat/bulk/undo', u)); };
  const tone = (x: Day | undefined) => (x?.late ? 'late' : stateOf(x) ?? '');
  const cell = (x: Day) => { const s = stateOf(x); if (!s) return ''; if (s === 'no') return '?'; if (view === 'week') return s === 'in' ? hm(x.first) : dt(s); return s === 'in' ? (x.late ? `+${x.late}` : '✓') : s === 'absent' ? '✕' : dt(`c_${s}` as DKey); };
  const full = (p: Row, x: Day) => { const s = stateOf(x); return `${p.name}, ${nice(x.day)}${s ? `: ${dt(s)}${s === 'in' ? ` ${hm(x.first)}` : ''}${x.late ? `, ${dt('lateCol').toLowerCase()} ${x.late} ${dt('min')}` : ''}${x.entry?.note ? `. ${x.entry.note}` : ''}` : ''}`; };
</script>

<div class="top">
  <h2>{title}</h2><span class="sp"></span>
  <div class="seg" role="group" aria-label={dt('view')}>{#each ['day', 'week', 'month'] as const as v}<button aria-pressed={view === v} onclick={() => go(v, date)}>{dt(v)}</button>{/each}</div>
  <button class="btn ic" aria-label={dt('prev')} onclick={() => go(view, step(view, date, -1, today))}>‹</button>
  <input class="date" type="date" aria-label={dt('date')} max={today} value={date} onchange={(e) => { const v = e.currentTarget.value; if (v && v <= today) go(view, v); }} />
  <button class="btn ic" aria-label={dt('next')} disabled={range[1] >= today} onclick={() => go(view, step(view, date, 1, today))}>›</button>
  <button class="btn" disabled={date === today} onclick={() => go(view, today)}>{dt('today')}</button>
</div>

{#if err && !fresh}<section class="card"><ErrorState error={err} retry={load} /></section>
{:else if !fresh}<section class="card"><Skeleton rows={8} /></section>
{:else}
  <div class="kpi" role="group" aria-label={dt('filter')}>{#each PICKS as k}<button aria-pressed={only === k} onclick={() => (only = only === k ? null : k)}><i class={k}></i><b>{sum[k]}</b><span>{dt(`k_${k}`)}</span></button>{/each}</div>
  <div class="top">
    {#if d.can_edit}<div class="seg" role="group" aria-label={dt('rooms')}>{#each [[null, 'all'], [1, 'room1'], [2, 'room2'], [0, 'room0']] as const as [r, k]}<button aria-pressed={room === r} onclick={() => (room = r)}>{dt(k)}</button>{/each}</div>{/if}
    <input class="find" type="search" placeholder={dt('find')} aria-label={dt('find')} bind:value={find} />
    {#if only || find || room !== null}<button class="btn" onclick={() => { only = null; find = ''; room = null; }}>{dt('reset')}</button>{/if}
    <span class="sp"></span>
    {#if todo.length}<button class="btn grad" disabled={busy} onclick={bulk}>{dt('bulk')} ({todo.length})</button>{/if}
    {#if d.admin && view === 'month' && date.slice(0, 7) < today.slice(0, 7)}<button class="btn" disabled={busy} onclick={() => month(closed ? 'open' : 'close')}>{dt(closed ? 'openM' : 'closeM')}</button>{/if}
    {#if d.admin}<button class="btn" aria-expanded={!!rules} onclick={() => (rules = rules ? null : { ...d.settings })}>{dt('rules')}</button>{/if}
    <button class="btn" onclick={() => download(`/api/davomat.xlsx?from=${range[0]}&to=${range[1]}`)}>Excel</button>
  </div>
  {#if rules}<form class="card rules" onsubmit={saveRules}>
    <label>{dt('grace')}<input type="number" min="0" max="60" required bind:value={rules.grace} /></label>
    <label>{dt('remind')}<input type="number" min="0" max="240" required bind:value={rules.remind} /></label>
    <button class="btn grad" disabled={busy}>{dt('save')}</button>
  </form>{/if}
  {#if closed}<div class="msg" role="status"><Icon inline name="lock" /><span><b>{dt('closedM')}</b>, {dt('closedHint')}. {[closed.by, dtf('ru', { day: '2-digit', month: '2-digit', year: 'numeric', timeZone: 'Asia/Tashkent' }).format(new Date(closed.at))].filter(Boolean).join(', ')}</span></div>{/if}
  {#if msg}<div class="msg" class:bad role={bad ? 'alert' : 'status'}><span>{msg}</span>{#if undo}<button class="btn sm" disabled={busy} onclick={back}>{dt('undo')}</button>{/if}</div>{/if}

  <section class="card box">
    {#if view === 'day'}
      <div class="head"><h3>{dt(!d.can_edit ? 'team' : locked ? 'viewOnly' : 'entry')}</h3><span class="sp"></span><span class="muted small">{dt('done')}: {entered} / {known}</span><progress max={known || 1} value={entered}></progress></div>
      <div class="scroll"><table class="day">
        <thead><tr><th>{dt('person')}</th><th>{dt('shift')}</th><th>{dt('state')}</th><th>{dt('came')}</th><th>{dt('lateCol')}</th><th>{dt('left')}</th><th>{dt('note')}</th><th>{dt('by')}</th></tr></thead>
        <tbody>{#each rows as p (p.id)}
          {@const x = p.days[0]}{@const s = stateOf(x)}{@const may = canRow(p)}
          <tr class:todo={s === 'no'}>
            <td><span class="who"><Face p={{ user_id: p.id, name: p.name, avatar_v: p.avatar_v }} size={36} /><span><b>{p.name}</b><small>{[p.position, p.room ? dt(p.room === 1 ? 'room1' : 'room2') : ''].filter(Boolean).join(', ')}</small></span></span></td>
            <td class="num muted">{x.start}–{x.end}</td>
            <td><div class="st">{#each STATES as k}<button class={k} aria-pressed={s === k} disabled={!may || busy} onclick={() => pick(p, x, k)}>{dt(k)}</button>{/each}</div></td>
            <td>{#if s === 'in'}<input class="inp" type="time" aria-label="{p.name}: {dt('came')}" value={hm(x.first)} disabled={!may || busy} onchange={(e) => setTime(p, x, e)} />{/if}</td>
            <td class="num {tone(x)}">{#if s === 'in'}<b>{x.late ? `${x.late} ${dt('min')}` : dt('onTime')}</b>{:else}—{/if}</td>
            <td class="num">{x.last ? fmtTime(x.last) : '—'}{#if x.early}<br /><small class={x.early_ok === 'approved' ? 'in' : 'late'}>−{x.early} {dt('min')}{x.early_ok === 'approved' ? `, ${mt('earlyOk')}` : x.early_ok === 'pending' ? `, ${mt('earlyWait')}` : ''}</small>{/if}</td>
            <td><input class="inp" type="text" maxlength="200" aria-label="{p.name}: {dt('note')}" placeholder={may && s !== 'no' ? dt('note') : ''} value={x.entry?.note ?? ''} disabled={!may || busy || !s || s === 'no'} onchange={(e) => setNote(p, x, e)} /></td>
            <td class="by">{#if x.entry}<span>{x.entry.by ?? ''}, {fmtTime(x.entry.at)}{#if x.self && x.entry.status === 'in' && hm(x.self) !== hm(x.first)}<br />{dt('selfAt')} {hm(x.self)}{/if}</span>{#if may}<button class="x" aria-label="{dt('clear')}: {p.name}" title={dt('clear')} disabled={busy} onclick={() => act(() => api.del(`/api/davomat/${p.id}/${x.day}`))}><Icon name="close" /></button>{/if}{:else if s === 'in'}{dt('self')}{:else if s && s !== 'no'}{dt('plan')}{/if}</td>
          </tr>
        {/each}</tbody>
      </table></div>
    {:else}
      <div class="scroll"><table class="tbl {view}">
        <thead><tr><th class="nm">{dt('person')}</th>{#each Array.from({ length: (Date.parse(range[1]) - Date.parse(range[0])) / 864e5 + 1 }, (_, i) => add(range[0], i)) as x}<th class:now={x === today}><button disabled={x > today} aria-label={nice(x)} onclick={() => go('day', x)}>{#if view === 'week'}{wd(('d' + dow(x)) as any)}<small>{nice(x)}</small>{:else}{Number(x.slice(8))}{/if}</button></th>{/each}
          <th>{dt('k_in')}</th><th>{dt('k_late')}</th>{#each ['off', 'sick', 'vacation', 'absent'] as const as k}<th class={view === 'month' ? k : ''} title={dt(`k_${k}`)}>{view === 'week' ? dt(`k_${k}`) : k === 'absent' ? '✕' : dt(`c_${k}`)}</th>{/each}</tr></thead>
        <tbody>{#each rows as p (p.id)}{@const t = totals([p])}
          <tr><td class="nm"><b>{p.name}</b><small>{p.days[0]?.start}–{p.days[0]?.end}</small></td>
            {#each p.days as x (x.day)}<td class:now={x.day === today}><button class="c {tone(x)}" class:dim={only && !hits(x, only)} disabled={x.day > today} title={full(p, x)} aria-label={full(p, x)} onclick={() => go('day', x.day)}>{cell(x)}{#if view === 'week' && x.late}<small>+{x.late} {dt('lateShort')}</small>{/if}</button></td>{/each}
            <td class="t">{t.in}</td><td class="t">{t.late ? `${t.late} / ${t.min} ${dt('lateShort')}` : 0}</td><td class="t">{t.off}</td><td class="t">{t.sick}</td><td class="t">{t.vacation}</td><td class="t">{t.absent}</td></tr>
        {/each}</tbody>
      </table></div>
      <div class="lg small"><span><b class="in">{view === 'month' ? '✓' : '09:00'}</b> {dt('lgIn')}</span><span><b class="late">+12</b> {dt('lgLate')}</span>{#if view === 'month'}{#each ['off', 'sick', 'vacation'] as const as k}<span><b class={k}>{dt(`c_${k}`)}</b> {dt(k).toLowerCase()}</span>{/each}<span><b class="absent">✕</b> {dt('absent').toLowerCase()}</span>{/if}<span><b class="no">?</b> {dt('no').toLowerCase()}</span><span class="sp"></span>{#if d.settings.grace && !closed}<span class="muted">{dt('graceNote')} {d.settings.grace}</span>{/if}<span class="muted">{dt('openDay')}</span></div>
    {/if}
    {#if !rows.length}<p class="muted none">{dt('empty')}</p>{/if}
  </section>
{/if}

<style>
  .top { display: flex; flex-wrap: wrap; align-items: center; gap: 10px; margin-bottom: 14px; } .top h2 { margin: 0; font-size: 20px; font-weight: 800; } .top h2::first-letter { text-transform: uppercase; } .sp { flex: 1; }
  .btn.ic { width: 42px; padding: 0; justify-content: center; font-size: 19px; } .date { width: 150px; } .find { width: 220px; }
  .seg { display: inline-flex; max-width: 100%; overflow-x: auto; scrollbar-width: none; gap: 4px; padding: 4px; border: 1px solid var(--border); border-radius: 14px; background: var(--card); } .seg button { min-height: 36px; padding: 0 14px; border: 0; border-radius: 10px; background: none; color: var(--muted); font: inherit; font-weight: 700; white-space: nowrap; cursor: pointer; } .seg button:hover { color: var(--text); } .seg button[aria-pressed='true'] { background: color-mix(in srgb, var(--accent) 14%, var(--card)); color: var(--accent-ink); }
  .kpi { display: grid; grid-template-columns: repeat(auto-fit, minmax(140px, 1fr)); gap: 10px; margin-bottom: 14px; }
  .kpi button { display: flex; align-items: center; gap: 10px; min-height: 58px; padding: 8px 14px; border: 1px solid var(--border); border-radius: 14px; background: var(--card); color: var(--muted); font: inherit; font-weight: 600; line-height: 1.2; text-align: left; cursor: pointer; } .kpi button:hover { border-color: var(--accent); } .kpi button[aria-pressed='true'] { box-shadow: inset 0 0 0 2px var(--accent); color: var(--text); }
  .kpi b { font-size: 25px; font-weight: 800; color: var(--text); font-variant-numeric: tabular-nums; } .kpi i { flex: none; width: 11px; height: 11px; border-radius: 50%; background: currentColor; } .kpi i.no { background: none; border: 2px dashed currentColor; }
  .top, .kpi, .box { --teal: #0b7285; --blue: #1d62b5; } :global([data-theme='dark']) :is(.kpi, .box) { --teal: #7fdbe8; --blue: #8fc0ff; }
  .in { color: var(--good); } .late { color: var(--warn); } .off { color: var(--teal); } .sick { color: var(--blue); } .vacation { color: var(--accent-ink); } .absent { color: var(--bad); } .no { color: var(--muted); }
  .msg { display: flex; align-items: center; gap: 12px; padding: 10px 14px; margin-bottom: 14px; border-radius: 12px; background: var(--card-2); } .msg.bad { color: var(--bad); }
  .rules { display: flex; flex-wrap: wrap; align-items: end; gap: 14px; margin-bottom: 14px; } .rules label { display: grid; gap: 6px; flex: 1 1 260px; } .rules input { max-width: 140px; }
  .box { padding: 0; overflow: hidden; } .head { display: flex; align-items: center; gap: 12px; padding: 14px 18px; } .head h3 { margin: 0; font-size: 17px; font-weight: 800; }
  progress { width: 160px; height: 8px; border: 0; border-radius: 5px; overflow: hidden; background: var(--card-2); accent-color: var(--accent); } progress::-webkit-progress-bar { background: var(--card-2); } progress::-webkit-progress-value { background: var(--accent); }
  .scroll { overflow-x: auto; scrollbar-width: thin; } table { width: 100%; border-collapse: collapse; } th { font-size: 13px; font-weight: 700; color: var(--muted); text-align: left; white-space: nowrap; } td, th { border-top: 1px solid var(--border); }
  .day { min-width: 1080px; } .day td, .day th { padding: 8px 8px; } .day :is(td, th):first-child { padding-left: 18px; } .day tbody tr:hover { background: color-mix(in srgb, var(--card-2) 55%, transparent); } .day .todo { background: color-mix(in srgb, var(--accent) 7%, transparent); }
  .who { display: flex; align-items: center; gap: 10px; } .who small, .nm small { display: block; color: var(--muted); font-size: 13px; font-weight: 500; } .num { font-variant-numeric: tabular-nums; white-space: nowrap; }
  .st { display: flex; gap: 4px; } .st button { min-height: 36px; padding: 0 9px; border: 1px solid var(--border); border-radius: 10px; background: none; font: inherit; font-size: 13.5px; font-weight: 700; white-space: nowrap; cursor: pointer; } .st button[aria-pressed='false'] { color: var(--muted); } .st button:hover:not(:disabled) { border-color: var(--accent); } .st button[aria-pressed='true'] { border-color: currentColor; background: color-mix(in srgb, currentColor 15%, transparent); } .st button:disabled { cursor: default; } .st button:disabled[aria-pressed='false'] { opacity: .5; }
  .inp { width: 100%; min-width: 104px; min-height: 36px; padding: 0 9px; border-radius: 10px; font-variant-numeric: tabular-nums; } .inp:disabled { border-color: transparent; background: none; opacity: 1; }
  .by { font-size: 13px; color: var(--muted); min-width: 130px; } .by span { display: inline-block; vertical-align: middle; } .x { display: inline-grid; place-items: center; width: 30px; height: 30px; margin-left: 4px; vertical-align: middle; border: 0; border-radius: 8px; background: none; color: var(--muted); cursor: pointer; } .x:hover { background: var(--card-2); color: var(--bad); } .x :global(svg) { width: 15px; height: 15px; fill: none; stroke: currentColor; stroke-width: 2; stroke-linecap: round; }
  .tbl :is(td, th) { padding: 0; text-align: center; border-left: 1px solid var(--border); } .tbl tr:first-child th { border-top: 0; } .tbl .nm { position: sticky; left: 0; z-index: 1; min-width: 160px; padding: 7px 14px; border-left: 0; background: var(--card); text-align: left; } .tbl th:not(.nm) { padding: 0 6px; } .tbl th:not(.nm):has(button) { padding: 0; }
  .tbl button { display: grid; place-content: center; width: 100%; min-width: 27px; min-height: 48px; padding: 0 2px; border: 0; background: none; font: inherit; font-size: 13px; font-weight: 800; font-variant-numeric: tabular-nums; line-height: 1.25; cursor: pointer; } .tbl th button { color: var(--muted); min-height: 42px; } .tbl small { font-size: 12px; font-weight: 600; } .tbl button:hover:not(:disabled) { background: var(--card-2); } .tbl button:disabled { cursor: default; } .week button { min-width: 88px; min-height: 54px; font-size: 15px; } .now { background: color-mix(in srgb, var(--accent) 12%, transparent); } .dim { opacity: .2; }
  .t { font-size: 13px; font-weight: 800; font-variant-numeric: tabular-nums; white-space: nowrap; } .tbl .t { padding: 0 6px; }
  .lg { display: flex; flex-wrap: wrap; gap: 6px 14px; padding: 12px 18px; border-top: 1px solid var(--border); } .none { padding: 20px 18px; margin: 0; }
  @media (max-width: 700px) { .find { width: 100%; } }
</style>
