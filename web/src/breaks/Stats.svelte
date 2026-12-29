<script lang="ts">
  import { esc } from '../lib/esc';
  // Отчёт по перерывам: день, неделя, месяц. Числа считает сервер (break-stats.ts); те же уходят в Excel.
  import { api, download } from '../lib/api';
  import { fmtTime, monthLong } from '../lib/format';
  import { useLive } from '../lib/live.svelte';
  import EmptyState from '../components/EmptyState.svelte';
  import ErrorState from '../components/ErrorState.svelte';
  import Icon from '../components/Icon.svelte';
  import Segmented from '../components/Segmented.svelte';
  import Skeleton from '../components/Skeleton.svelte';
  import { bt, btErr, dur } from './b18n';
  import type { Kind } from './core';
  import Bars from './Bars.svelte';
  import Face from './Face.svelte';
  import { KI } from './icons';

  type Period = 'day' | 'week' | 'month';
  type Col = 'name' | 'count' | 'lunch' | 'rest' | 'over' | 'over_days' | 'longest' | 'forgot' | 'cleared' | 'bonus';
  const todayIso = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Tashkent' });
  let period: Period = $state('day'), date = $state(todayIso), d: any = $state(null), err: unknown = $state(null), turn = 0;
  let find = $state(''), sort: { by: Col; up: boolean } = $state({ by: 'over', up: false }), who: number | null = $state(null), items: any[] | null = $state(null), itemsErr = $state('');
  const qs = () => `period=${period}&date=${date}`;
  async function load() {
    const n = ++turn, id = who;
    try {
      const r = await api.get(`/api/breaks/stats?${qs()}`);
      if (n !== turn) return;
      d = r; err = null;
      if (id !== null) void detail(id);
    } catch (e) { if (n === turn) { err = e; d = null; } }
  }
  async function detail(id: number) {
    const q = qs(); itemsErr = '';
    try { const r = await api.get(`/api/breaks/stats/${id}?${q}`); if (who === id && q === qs()) items = r.items; } catch (e) { if (who === id) itemsErr = btErr(e); }
  }
  load();
  // несколько отметок подряд — одно чтение
  let wait: ReturnType<typeof setTimeout> | undefined;
  useLive('breaks', () => { wait ??= setTimeout(() => { wait = undefined; void load(); }, 1500); });
  $effect(() => () => clearTimeout(wait));
  const show = (p: Period, day: string) => { period = p; date = day || todayIso; who = null; items = null; void load(); };
  const toggle = (id: number) => { items = null; who = who === id ? null : id; if (who !== null) void detail(id); };
  function step(n: number) {
    const x = new Date(`${date}T00:00:00Z`);
    if (period === 'month') x.setUTCMonth(x.getUTCMonth() + n, 1); else x.setUTCDate(x.getUTCDate() + n * (period === 'week' ? 7 : 1));
    const s = x.toISOString().slice(0, 10);
    show(period, s > todayIso ? todayIso : s);
  }
  const dm = (s: string) => `${s.slice(8)}.${s.slice(5, 7)}`;
  const title = $derived(!d ? '' : d.period === 'month' ? monthLong(d.from) : d.period === 'week' ? `${dm(d.from)} – ${dm(d.to)}.${d.to.slice(0, 4)}` : `${dm(d.from)}.${d.from.slice(0, 4)}`);
  const last = $derived(!d || d.to >= d.today);
  const byDay = $derived((d?.days ?? []).map((x: any) => ({ key: x.day, label: d.period === 'month' ? String(+x.day.slice(8)) : dm(x.day), title: dm(x.day), lunch: x.lunch, rest: x.rest, note: `${bt('stOverPeople')}: ${x.over_people}` })));
  const byHour = $derived.by(() => {
    const on = (d?.hours ?? []).filter((h: any) => h.count).map((h: any) => h.hour), a = Math.min(8, ...on), z = Math.max(19, ...on);
    return (d?.hours ?? []).slice(a, z + 1).map((h: any) => ({ key: h.hour, label: String(h.hour), title: `${h.hour}:00–${h.hour + 1}:00`, lunch: h.lunch, rest: h.count - h.lunch }));
  });
  const kinds = $derived((d?.kinds ?? []).filter((k: any) => k.count).sort((a: any, b: any) => b.sec - a.sec) as { kind: Kind; count: number; sec: number }[]);
  const most = $derived(Math.max(1, ...kinds.map((k) => k.sec)));
  const rows = $derived.by(() => {
    const t = find.trim().toLowerCase(), k = sort.by, m = sort.up ? 1 : -1;
    return ((d?.people ?? []) as any[]).filter((p) => p.name.toLowerCase().includes(t)).sort((a, b) => (k === 'name' ? m * a.name.localeCompare(b.name) : m * (a[k] - b[k]) || a.name.localeCompare(b.name)));
  });
  const COLS: [Col, Parameters<typeof bt>[0]][] = [['name', 'stName'], ['count', 'stCount'], ['lunch', 'lunch'], ['rest', 'stRest'], ['over', 'stOver'], ['over_days', 'stOverDays'], ['longest', 'stLongest'], ['forgot', 'stForgot'], ['bonus', 'stBonus'], ['cleared', 'stCleared']];
  const by = (c: Col) => (sort = { by: c, up: sort.by === c ? !sort.up : c === 'name' });
</script>

{#if who !== null || find}<span hidden use:esc={() => { if (who !== null) who = null; else find = ''; }}></span>{/if}

<div class="ctrl">
  <Segmented label={bt('stPeriod')} value={period} options={(['day', 'week', 'month'] as const).map((id) => ({ id, label: bt(`p_${id}`) }))} onchange={(p) => show(p as Period, date)} />
  <div class="per"><button class="btn sm" aria-label={bt('stPrev')} title={bt('stPrev')} onclick={() => step(-1)}><Icon inline name="back" /></button><b aria-live="polite">{title}</b><button class="btn sm next" aria-label={bt('stNext')} title={bt('stNext')} disabled={last} onclick={() => step(1)}><Icon inline name="back" /></button></div>
  <input type="date" aria-label={bt('stDate')} max={todayIso} value={date} onchange={(e) => show(period, e.currentTarget.value)} />
  <button class="btn xl" disabled={!d?.people.length} onclick={() => download(`/api/breaks/stats.xlsx?${qs()}`)}><Icon inline name="file" /> Excel</button>
</div>

{#if err}<section class="card"><ErrorState error={err} retry={load} /></section>
{:else if !d}<section class="card"><Skeleton rows={8} /></section>
{:else if !d.people.length}<section class="card"><EmptyState title={bt('stNone')} /></section>
{:else}
  {@const t = d.total}
  {@const was = d.prev.total}
  <div class="tiles">
    <div><span>{bt('stWho')}</span><b>{t.people}</b><small>{bt('stBefore')}: {was.people}</small></div>
    <div><span>{bt('stBreaks')}</span><b>{t.count}</b><small>{bt('stBefore')}: {was.count}</small></div>
    <div><span>{bt('stAvg')}</span><b>{dur(t.avg)}</b><small>{bt('stBefore')}: {was.count ? dur(was.avg) : '—'}. {bt('stLimit')}: {dur((d.limits.lunch + d.limits.rest) * 60)}</small></div>
    <div class:bad={t.over_people}><span>{bt('stOverPeople')}</span><b>{t.over_people}</b><small>{bt('stTotalOver')}: {dur(t.over)}. {bt('stBefore')}: {was.over_people}</small></div>
    <div class:warn={t.forgot}><span>{bt('stForgot')}</span><b>{t.forgot}</b><small>{bt('stByCtl')}: {t.by_control}</small></div>
  </div>
  <div class="charts">
    {#if d.period !== 'day'}<section class="card wide"><h3>{bt('stByDay')}</h3><Bars bars={byDay} fmt={dur} unit="min" label={bt('stByDay')} /></section>{/if}
    <section class="card"><h3>{bt('stByHour')}</h3><Bars bars={byHour} fmt={String} unit="n" label={bt('stByHour')} /></section>
    <section class="card"><h3>{bt('stKinds')}</h3>
      <ul class="kinds">{#each kinds as k (k.kind)}<li><Icon d={KI[k.kind]} /><span>{bt(k.kind)}</span><b>{dur(k.sec)}</b><small>{k.count} {bt('times')}</small><i><u style:width="{(k.sec / most) * 100}%"></u></i></li>{/each}</ul>
    </section>
  </div>
  <section class="card">
    <div class="th"><h3>{bt('stPeople')} · {rows.length}</h3><input type="search" placeholder={bt('find')} aria-label={bt('find')} bind:value={find} /></div>
    <div class="scroll">
      <table>
        <thead><tr>{#each COLS as [c, k] (c)}<th aria-sort={sort.by === c ? (sort.up ? 'ascending' : 'descending') : 'none'}><button onclick={() => by(c)}>{bt(k)}<i class:on={sort.by === c} class:up={sort.by === c && sort.up}></i></button></th>{/each}</tr></thead>
        <tbody>
          {#each rows as p (p.user_id)}
            <tr class:open={who === p.user_id}>
              <td><button class="man" aria-expanded={who === p.user_id} onclick={() => toggle(p.user_id)}><Face {p} size={36} /><span>{p.name}<small>{p.position ?? ''}</small></span></button></td>
              <td>{p.count}</td><td>{dur(p.lunch)}</td><td>{dur(p.rest)}</td><td class:bad={p.over}>{p.over ? dur(p.over) : '—'}</td><td>{p.over_days || '—'}</td><td>{dur(p.longest)}</td><td class:warn={p.forgot}>{p.forgot || '—'}</td><td>{p.bonus ? dur(p.bonus) : '—'}</td><td>{p.cleared ? dur(p.cleared) : '—'}</td>
            </tr>
            {#if who === p.user_id}
              <tr class="more"><td colspan={COLS.length}>
                {#if itemsErr}<p class="bad" role="alert">{itemsErr}</p>{:else if !items}<Skeleton rows={2} />
                {:else}<ul>{#each items as x (x.id)}<li><time>{d.period === 'day' ? '' : `${dm(x.day)}  `}{fmtTime(x.started_at)}–{x.auto_closed ? '?' : x.ended_at ? fmtTime(x.ended_at) : '…'}</time><span>{bt(x.kind)}{#if x.note}: {x.note}{/if}{#if x.auto_closed || x.by_control}<small>{bt(x.auto_closed ? 'auto' : 'byControl')}</small>{/if}</span><b>{x.auto_closed ? '—' : dur(x.sec)}</b></li>{/each}</ul>{/if}
              </td></tr>
            {/if}
          {:else}<tr><td colspan={COLS.length} class="muted">{bt('nobody')}</td></tr>{/each}
        </tbody>
      </table>
    </div>
    <p class="muted small note">{bt('stNote')}</p>
  </section>
{/if}

<style>
  .ctrl { display: flex; flex-wrap: wrap; align-items: center; gap: 10px 14px; margin-bottom: 16px; } .xl { margin-left: auto; } .ctrl input { width: 170px; }
  .per { display: flex; align-items: center; gap: 8px; } .per b { min-width: 150px; text-align: center; font-variant-numeric: tabular-nums; } .next :global(svg) { transform: scaleX(-1); }
  .tiles { display: grid; grid-template-columns: repeat(auto-fit, minmax(150px, 1fr)); gap: 12px; margin-bottom: 16px; }
  .tiles div { display: grid; align-content: start; gap: 6px; padding: 16px 18px; border: 1px solid var(--border); border-radius: 18px; background: var(--card); } .tiles span { color: var(--muted); font-weight: 600; } .tiles b { font-size: 28px; font-weight: 800; line-height: 1.1; letter-spacing: -.02em; } .tiles small { color: var(--muted); font-size: 13px; }
  .bad, .tiles .bad b { color: var(--bad); } .warn, .tiles .warn b { color: var(--warn); } .tiles .bad, .tiles .warn { color: inherit; }
  .charts { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 16px; margin-bottom: 16px; } .charts .wide { grid-column: 1 / -1; }
  section.card { padding: 18px; border-radius: 18px; } h3 { margin: 0 0 12px; font-size: 17px; font-weight: 800; }
  ul { list-style: none; margin: 0; padding: 0; }
  .kinds { display: grid; gap: 12px; } .kinds li { display: grid; grid-template-columns: 22px minmax(0, 1fr) auto 72px; align-items: center; gap: 5px 10px; font-weight: 600; } .kinds :global(svg) { width: 20px; height: 20px; fill: none; stroke: var(--accent); stroke-width: 1.8; stroke-linecap: round; stroke-linejoin: round; }
  .kinds b, .kinds small { font-variant-numeric: tabular-nums; text-align: right; } .kinds small { color: var(--muted); font-size: 13px; } .kinds i { grid-column: 2 / -1; height: 8px; border-radius: 4px; background: var(--card-2); overflow: hidden; } .kinds u { display: block; height: 100%; min-width: 3px; border-radius: 4px; background: var(--accent); }
  .th { display: flex; flex-wrap: wrap; justify-content: space-between; align-items: center; gap: 10px; margin-bottom: 8px; } .th h3 { margin: 0; } .th input { width: 260px; max-width: 100%; }
  .scroll { overflow-x: auto; } table { width: 100%; min-width: 960px; border-collapse: collapse; font-variant-numeric: tabular-nums; }
  th, td { padding: 8px 10px; border-top: 1px solid var(--border); text-align: right; white-space: nowrap; } thead th { border-top: 0; } th:first-child, td:first-child { text-align: left; padding-left: 0; white-space: normal; }
  th button { position: relative; padding: 4px 0; border: 0; background: none; color: var(--muted); font: inherit; font-size: 13px; font-weight: 700; cursor: pointer; } th button:hover { color: var(--text); }
  th i { position: absolute; top: 50%; left: calc(100% + 3px); margin-top: -2px; width: 0; height: 0; border: 4px solid transparent; border-top-color: currentColor; border-bottom: 0; opacity: 0; } th i.on { opacity: 1; } th i.up { transform: rotate(180deg); }
  .man { display: flex; align-items: center; gap: 12px; width: 100%; padding: 0; border: 0; background: none; color: inherit; font: inherit; font-weight: 700; text-align: left; cursor: pointer; } .man small { display: block; color: var(--muted); font-weight: 600; } .man:hover { color: var(--accent-ink); }
  .more ul { max-height: 340px; overflow-y: auto; scrollbar-width: thin; } .open td { border-bottom: 0; } .more td { border-top: 0; padding: 0 0 12px 48px; } .more li { display: grid; grid-template-columns: 170px minmax(0, 1fr) auto; gap: 12px; padding: 7px 12px; border-radius: 8px; } .more li:nth-child(odd) { background: var(--card-2); } .more small { display: block; color: var(--muted); } time { white-space: pre; color: var(--muted); }
  .note { margin: 12px 0 0; }
  @media (max-width: 900px) { .charts { grid-template-columns: minmax(0, 1fr); } .xl { margin-left: 0; } }
</style>
