<script lang="ts">
  // Доска контролёра: план залов, отметки выхода и возвращения, перестановка людей перетаскиванием (мышь, палец) или кнопкой «Переместить» (клавиатура).
  import { api } from '../lib/api';
  import { fmtTime } from '../lib/format';
  import { useLive } from '../lib/live.svelte';
  import ErrorState from '../components/ErrorState.svelte';
  import Skeleton from '../components/Skeleton.svelte';
  import { bt, btErr, seatNo } from './b18n';
  import { KINDS, clock, elapsed, initials, leftOf, openOf, shortName, toCheck, type Item, type Kind, type Person, type Seat } from './core';
  import { SIZE, SPOTS, drawRoom } from './plan';
  import Pots from './Pots.svelte';

  let d: any = $state(null), err: unknown = $state(null), busy = $state(false), msg = $state(''), now = $state(Date.now()), shift = 0;
  let sel: { seat?: number; user?: number } = $state({}), ago = $state(0), edit = $state(false), moving = $state(false), find = $state('');
  let fix: { id: number; kind: Kind; from: string; to: string } | null = $state(null);
  const load = () => api.get('/api/breaks/board').then((r) => { d = r; err = null; shift = Date.parse(r.server_time) - Date.now(); now = Date.now() + shift; }).catch((e) => { if (!d) err = e; });
  load();
  useLive('breaks', load);
  $effect(() => { const t = setInterval(() => (now = Date.now() + shift), 1000), r = setInterval(load, 60_000); return () => { clearInterval(t); clearInterval(r); }; });

  const seats = $derived((d?.seats ?? []) as Seat[]), pool = $derived((d?.pool ?? []) as Person[]);
  const seatOf = (id?: number) => seats.find((s) => s.id === id);
  const curSeat = $derived(sel.seat ? seatOf(sel.seat) : undefined);
  const cur = $derived((curSeat?.user_id ? curSeat : sel.user ? pool.find((p) => p.user_id === sel.user) : undefined) as Person | undefined);
  const open = $derived(openOf(cur?.items));
  const lim = (p: Partial<Person>) => (p.limited ? d.limits : null);
  const left = (p: any) => leftOf(p, lim(p), now);
  const out = $derived([...seats, ...pool].filter((p) => openOf(p.items)).sort((a, b) => (left(a) ?? 1e9) - (left(b) ?? 1e9)) as (Person & Partial<Seat>)[]);
  const found = $derived(pool.filter((p) => p.name.toLowerCase().includes(find.trim().toLowerCase())));
  const labels = $derived({ wardrobe: bt('wardrobe'), cooler: bt('cooler'), toRoom2: bt('toRoom2'), screen: bt('screen'), passage: bt('passage'), door: bt('door') });
  const art = $derived({ 1: drawRoom(1, labels), 2: drawRoom(2, labels) } as Record<number, string>);
  const roomName = (r?: number) => bt(r === 1 ? 'room1' : 'room2');
  const look = (s: Seat) => { if (s.closed) return 'closed'; if (!s.user_id) return 'vac'; if (openOf(s.items)) { const l = left(s); return l !== null && l < 0 ? 'over' : 'out'; } return toCheck(s.items) ? 'chk' : s.off ? 'off' : 'in'; };
  const sub = (s: Seat) => { const o = openOf(s.items); return edit ? `№ ${s.no}` : o ? clock(elapsed(o, now)) : ''; };
  const word = { closed: 'closedSeat', vac: 'freeSeat', over: 'lgOver', out: 'lgOut', off: 'lgOff', in: 'lgIn', chk: 'lgCheck' } as const;
  const count = (room: number) => { const a = seats.filter((s) => s.room === room); return { in: a.filter((s) => ['in', 'chk'].includes(look(s))).length, out: a.filter((s) => openOf(s.items)).length, free: a.filter((s) => look(s) === 'vac').length }; };

  async function act(fn: () => Promise<unknown>) {
    if (busy) return false;
    busy = true; msg = ''; let ok = true;
    try { await fn(); ago = 0; fix = null; } catch (e) { msg = btErr(e); ok = false; }
    await load(); busy = false;
    return ok;
  }
  const goOut = (kind: Kind) => act(() => api.post('/api/breaks/control/start', { user_id: cur!.user_id, kind, minutes_ago: ago }));
  const check = (i: Item, ok: boolean) => act(() => api.post(`/api/breaks/${i.id}/check`, { ok }));
  const alarms = $derived([...seats, ...pool].filter((p) => toCheck(p.items) || p.items?.some((i) => i.pin_locked || i.objected)) as (Person & Partial<Seat>)[]);
  const waiting = $derived(toCheck(cur?.items));
  const goBack = () => act(() => api.post('/api/breaks/control/stop', { user_id: cur!.user_id, minutes_ago: ago }));
  const saveFix = (e: Event) => { e.preventDefault(); const f = fix!; void act(() => api.patch(`/api/breaks/${f.id}`, f)); };
  const pick = (s: { seat?: number; user?: number }) => { sel = s; ago = 0; msg = ''; fix = null; moving = false; };

  /* ---------- перестановка ---------- */
  interface Move { user_id: number; from: number | null; to: number | null; other_id: number | null }
  let undo: { text: string; back: Move } | null = $state(null);
  async function place(m: Move, isUndo = false) {
    if (m.from === m.to) return;
    const nameOf = (id: number | null) => shortName([...seats, ...pool].find((p) => p.user_id === id)?.name ?? '');
    const a = nameOf(m.user_id), b = m.other_id ? nameOf(m.other_id) : '';
    const text = b && m.from ? `${a} ↔ ${b}: ${bt('swapped')}` : `${a}: ${bt(m.to ? 'moved' : 'unseated')}${b ? `, ${b}: ${bt('unseated')}` : ''}`;
    // обратный ход: у пары «со списка на занятое место» возвращаем прежнего — новый сам уходит в список
    const back: Move = m.to === null ? { user_id: m.user_id, from: null, to: m.from, other_id: null }
      : m.from === null && m.other_id ? { user_id: m.other_id, from: null, to: m.to, other_id: m.user_id }
      : { user_id: m.user_id, from: m.to, to: m.from, other_id: m.from === null ? null : m.other_id };
    moving = false; undo = null;
    if (await act(() => api.post('/api/breaks/seats/move', m))) { undo = isUndo ? null : { text, back }; sel = m.to ? { seat: m.to } : { user: m.user_id }; }
  }
  const drop = (who: { user: number; from: number | null }, to: number | 'pool') => {
    if (to === 'pool') { if (who.from !== null) void place({ user_id: who.user, from: who.from, to: null, other_id: null }); return; }
    const z = seatOf(to);
    if (!z || z.closed) { msg = bt('e_seat_closed'); return; }
    void place({ user_id: who.user, from: who.from, to, other_id: z.user_id ?? null });
  };
  const curFrom = () => (curSeat?.user_id ? curSeat.id : null);
  function clickSeat(s: Seat) {
    if (skipClick) { skipClick = false; return; }
    if (edit && moving && cur) drop({ user: cur.user_id, from: curFrom() }, s.id);
    else pick({ seat: s.id });
  }

  let drag: { user: number; from: number | null; name: string; x: number; y: number; over: number | 'pool' | null } | null = $state(null);
  let press: { user: number; from: number | null; name: string; x: number; y: number; id: number } | null = null, skipClick = false;
  function down(e: PointerEvent, p: Partial<Person>, from: number | null) {
    skipClick = false;
    if (!edit || busy || e.button !== 0 || !p.user_id) return;
    press = { user: p.user_id, from, name: p.name!, x: e.clientX, y: e.clientY, id: e.pointerId };
  }
  function target(x: number, y: number): number | 'pool' | null {
    const el = document.elementFromPoint(x, y), s = el?.closest('[data-seat]')?.getAttribute('data-seat');
    return s ? Number(s) : el?.closest('[data-pool]') ? 'pool' : null;
  }
  function moveTo(e: PointerEvent) {
    if (!press || e.pointerId !== press.id) return;
    if (!drag && Math.hypot(e.clientX - press.x, e.clientY - press.y) < 6) return;   // дрожание руки — ещё не перетаскивание
    drag = { user: press.user, from: press.from, name: press.name, x: e.clientX, y: e.clientY, over: target(e.clientX, e.clientY) };
  }
  function up(e: PointerEvent) {
    if (!press || e.pointerId !== press.id) return;
    const g = drag; press = null; drag = null;
    if (!g) return;
    skipClick = true; setTimeout(() => (skipClick = false));   // click после отпускания не должен выбрать место
    const to = target(e.clientX, e.clientY);
    if (to !== null) drop(g, to);
  }
  const stopDrag = () => { press = null; drag = null; };
  const toggleEdit = () => { edit = !edit; moving = false; undo = null; msg = ''; fix = null; stopDrag(); };
  const hm = (iso: string) => new Date(iso).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Tashkent' });
  const startFix = (i: Item) => (fix = { id: i.id, kind: i.kind, from: hm(i.started_at), to: hm(i.ended_at!) });
</script>

<svelte:window onpointermove={moveTo} onpointerup={up} onpointercancel={stopDrag} onblur={stopDrag} onkeydown={(e) => { if (e.key === 'Escape') { stopDrag(); moving = false; } }} />

{#snippet agoRow(title: string)}
  <div class="ago" role="group" aria-label={title}><span class="muted">{title}</span>
    {#each [0, 2, 5, 10, 15, 30] as m}<button class="chip" aria-pressed={ago === m} onclick={() => (ago = m)}>{m ? `${m} ${bt('ago')}` : bt('now')}</button>{/each}
  </div>
{/snippet}

{#if err}<section class="card"><ErrorState error={err} retry={load} /></section>
{:else if !d}<section class="card"><Skeleton rows={8} /></section>
{:else}
  <div class="top">
    <div class="lg">{#each [['in', 'lgIn'], ['out', 'lgOut'], ['over', 'lgOver'], ['off', 'lgOff'], ['chk', 'lgCheck'], ['vac', 'lgFree']] as const as [c, k]}<span><i class="dot {c}"></i>{bt(k)}</span>{/each}</div>
    <button class="btn sm" class:grad={edit} aria-pressed={edit} onclick={toggleEdit}>{bt(edit ? 'editDone' : 'edit')}</button>
  </div>
  <div class="grid" class:edit class:dragging={!!drag}>
    <div class="rooms">
      {#each [1, 2] as r}
        {@const c = count(r)}
        <section>
          <div class="rh"><h3>{roomName(r)}</h3><span class="muted">{c.in} {bt('atPlace')} · {c.free} {bt('free')} · <span class:full={c.out > d.max_out[r]}>{c.out} {bt('outNow')}, {bt('limitN')} {d.max_out[r]}</span></span></div>
          <div class="scroll">
            <svg viewBox="0 0 {SIZE[r][0]} {SIZE[r][1]}" role="group" aria-label={roomName(r)}>
              {@html art[r]}
              {#each seats.filter((s) => s.room === r) as s (s.id)}
                {@const p = SPOTS[r][s.no - 1]}
                {@const st = look(s)}
                <g class="seat {st}" class:sel={sel.seat === s.id} class:target={drag?.over === s.id && drag.from !== s.id && !s.closed} class:src={drag?.from === s.id} data-seat={s.id} transform="translate({p.x} {p.y})" role="button" tabindex="0"
                  aria-label="{roomName(r)}, {seatNo(s.no)}: {s.name ?? ''} {bt(word[st])}" onpointerdown={(e) => down(e, s, s.id)} onclick={() => clickSeat(s)} onkeydown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); clickSeat(s); } }}>
                  <circle class="hit" r="38" />
                  {#if st === 'over'}<circle class="halo" r="25" />{/if}
                  <circle class="disc" r="22" />
                  <text class="ini" y="5">{s.name ? initials(s.name) : st === 'closed' ? '×' : '+'}</text>
                  <text y={p.up ? -46 : 39}>{s.name ? shortName(s.name) : bt(st === 'closed' ? 'closedSeat' : 'freeSeat')}</text>
                  <text class="tm" y={p.up ? -31 : 54}>{sub(s)}</text>
                </g>
              {/each}
            </svg>
          </div>
        </section>
      {/each}
    </div>

    <aside>
      <section class="card box">
        {#if msg}<p class="bad" role="alert">{msg}</p>{/if}
        {#if undo}<div class="undo" role="status"><span>{undo.text}</span><button class="btn sm" disabled={busy} onclick={() => place(undo!.back, true)}>{bt('undo')}</button></div>{/if}
        {#if curSeat || cur}
          <h3>{cur ? cur.name : bt(curSeat!.closed ? 'closedSeat' : 'freeSeat')}</h3>
          <p class="muted">{curSeat ? `${roomName(curSeat.room)}, ${seatNo(curSeat.no)}${curSeat.is_head ? `, ${bt('headTag')}` : ''}` : bt('pool')}</p>
          {#if edit}
            {#if cur}
              <div class="stack">
                <button class="btn" class:grad={!moving} onclick={() => (moving = !moving)}>{bt(moving ? 'cancel' : 'move')}</button>
                {#if moving}<p>{bt('moveHint')}</p>{:else if curSeat}<button class="btn" disabled={busy} onclick={() => drop({ user: cur!.user_id, from: curSeat!.id }, 'pool')}>{bt('unseat')}</button>{/if}
              </div>
            {:else if curSeat && d.admin}<button class="btn" disabled={busy} onclick={() => act(() => api.post(`/api/breaks/seats/${curSeat!.id}/closed`, { closed: !curSeat!.closed }))}>{bt(curSeat.closed ? 'open' : 'close')}</button>{/if}
          {:else if cur}
            <Pots p={cur} limits={lim(cur)} {now} />
            {#if waiting}
              <p>{bt('really')} <span class="muted">{fmtTime(waiting.ended_at!)}</span></p>
              <div class="stack"><button class="btn grad" disabled={busy} onclick={() => check(waiting!, true)}>{bt('yesHere')}</button><button class="btn" disabled={busy} onclick={() => check(waiting!, false)}>{bt('noHere')}</button></div>
            {:else if open}
              {#if open.objected}<p class="warn"><b>{bt('saysNo')}</b></p>{/if}{#if open.pin_locked}<p class="bad"><b>{bt('pinBlocked')}</b></p>{/if}
              <p><b>{bt(open.kind)}</b>, {bt('since')} {fmtTime(open.started_at)}{#if open.by_control}<br /><span class="muted">{bt('byControl')}</span>{/if}</p>
              {@render agoRow(bt('whenBack'))}
              <button class="btn grad wide" disabled={busy} onclick={goBack}>{bt('back')}</button>
              <button class="btn wide gap" disabled={busy} onclick={() => act(() => api.del(`/api/breaks/${open!.id}`))}>{bt('cancelMark')}</button>
            {:else}
              {@render agoRow(bt('whenOut'))}
              <div class="kinds">{#each KINDS as k}<button class="btn" disabled={busy} onclick={() => goOut(k)}>{bt(k)}</button>{/each}</div>
            {/if}
            {#if cur.items.some((i) => i.ended_at)}
              <ul>{#each cur.items.filter((i) => i.ended_at) as i (i.id)}
                <li><span>{fmtTime(i.started_at)}–{fmtTime(i.ended_at!)} {bt(i.kind)}{#if i.auto_closed || i.by_control}<br /><span class="muted small">{bt(i.auto_closed ? 'auto' : 'byControl')}</span>{:else if i.check_state === 'pending' && i !== waiting}<br /><span class="muted small">{bt('unconfirmed')}</span>{/if}</span><button class="link" onclick={() => startFix(i)}>{bt('fix')}</button></li>
              {/each}</ul>
            {/if}
            {#if d.admin}<button class="link" disabled={busy} onclick={() => act(() => api.post(`/api/breaks/pin/${cur!.user_id}/reset`))}>{bt('resetPin')}</button>{/if}
            {#if fix}
              <form class="fix" onsubmit={saveFix}>
                <label>{bt('reason')}<select bind:value={fix.kind}>{#each KINDS as k}<option value={k}>{bt(k)}</option>{/each}</select></label>
                <label>{bt('from')}<input type="time" required bind:value={fix.from} /></label><label>{bt('to')}<input type="time" required bind:value={fix.to} /></label>
                <div class="row"><button class="btn grad sm" disabled={busy}>{bt('save')}</button><button type="button" class="btn sm" onclick={() => (fix = null)}>{bt('cancel')}</button></div>
              </form>
            {/if}
          {/if}
        {:else}<p class="muted">{bt(edit ? 'pickEdit' : 'pick')}</p>{/if}
      </section>

      {#if !edit && alarms.length}
        <section class="card box alarm">
          <h3>{bt('lgCheck')} · {alarms.length}</h3>
          {#each alarms as p (p.user_id)}{@const o = openOf(p.items)}
            <button class="line" onclick={() => pick(p.room ? { seat: p.id } : { user: p.user_id })}><span>{shortName(p.name)}<small>{o?.pin_locked ? bt('pinBlocked') : o?.objected ? bt('saysNo') : bt('l_return')}</small></span></button>{/each}
        </section>
      {/if}
      {#if !edit}
        <section class="card box">
          <h3>{bt('nowOut')}</h3>
          {#each out as p (p.user_id)}
            {@const l = left(p)}
            <button class="line" onclick={() => pick(p.room ? { seat: p.id } : { user: p.user_id })}><span>{shortName(p.name)}<small>{bt(openOf(p.items)!.kind)}, {p.room ? roomName(p.room) : bt('pool')}</small></span>
              <b class={l === null ? 'muted' : l < 0 ? 'bad' : 'warn'}>{l === null ? bt(openOf(p.items)!.kind === 'work' ? 'notCounted' : 'noLimit') : `${clock(l)} ${bt(l < 0 ? 'over' : 'left')}`}</b></button>
          {:else}<p class="muted">{bt('allIn')}</p>{/each}
        </section>
      {/if}
      <section class="card box" class:target={drag?.over === 'pool' && drag.from !== null} data-pool>
        <h3>{bt('pool')} · {pool.length}</h3>
        {#if edit}<p class="muted small">{bt('poolHint')}</p>{/if}
        {#if pool.length > 8}<input type="search" placeholder={bt('find')} aria-label={bt('find')} bind:value={find} />{/if}
        {#each found.slice(0, 30) as p (p.user_id)}
          <button class="line grab" class:on={!curSeat && sel.user === p.user_id} onpointerdown={(e) => down(e, p, null)} onclick={() => { if (skipClick) return; if (edit && curSeat && !curSeat.user_id && !curSeat.closed) drop({ user: p.user_id, from: null }, curSeat.id); else pick({ user: p.user_id }); }}>
            <span>{p.name}<small>{p.position}</small></span>{#if edit && curSeat && !curSeat.user_id && !curSeat.closed}<b class="good">{bt('seatHere')}</b>{/if}</button>
        {:else}<p class="muted">{bt('poolEmpty')}</p>{/each}
        {#if found.length > 30}<p class="muted small">{bt('more')} 30</p>{/if}
      </section>
    </aside>
  </div>
{/if}

{#if drag}<div class="ghost" style:left="{drag.x}px" style:top="{drag.y}px"><b>{initials(drag.name)}</b>{shortName(drag.name)}</div>{/if}

<style>
  .top { display: flex; flex-wrap: wrap; justify-content: space-between; align-items: center; gap: 10px 20px; margin-bottom: 12px; }
  .lg { display: flex; flex-wrap: wrap; gap: 6px 18px; color: var(--muted); }
  .dot { display: inline-block; width: 12px; height: 12px; border-radius: 50%; border: 2px solid var(--muted); margin-right: 6px; vertical-align: -1px; }
  .dot.in { border-color: var(--good); } .dot.out { background: var(--warn); border-color: var(--warn); } .dot.over { background: var(--bad); border-color: var(--bad); } .dot.off { border-style: dashed; } .dot.vac { border-style: dotted; }
  .grid { display: grid; grid-template-columns: minmax(0, 1fr) 320px; gap: 18px; align-items: start;
    --floor: #e9e8ee; --plank: #dddce5; --desk: #e6cfa9; --deskl: #c9ad80; --wall: #2b2d3a; --leaf: #4f9a3c; --leaf2: #77bd52; --white: #fff; --wood: #a8743f; }
  :global([data-theme='dark']) .grid { --floor: #211f38; --plank: #2a2846; --desk: #5b4a3a; --deskl: #7a644e; --wall: #07070f; --leaf: #38752c; --leaf2: #569a3e; --white: #3a3858; --wood: #6d4b2b; }
  .rooms { display: grid; gap: 18px; min-width: 0; }
  .rh { display: flex; flex-wrap: wrap; align-items: baseline; gap: 4px 14px; margin-bottom: 6px; } .rh h3 { margin: 0; }
  .full { color: var(--bad); font-weight: 700; }
  .scroll { overflow-x: auto; border-radius: 16px; background: var(--floor); }
  svg { display: block; width: 100%; min-width: 820px; user-select: none; -webkit-user-select: none; }
  svg :global(.p-plank) { stroke: var(--plank); } svg :global(.p-dark) { fill: var(--wall); } svg :global(.p-white) { fill: var(--white); } svg :global(.p-wood) { fill: var(--wood); } svg :global(.p-water) { fill: #5aa9e6; } svg :global(.p-pass) { fill: var(--plank); }
  svg :global(.p-desk) { fill: var(--desk); stroke: var(--deskl); } svg :global(.p-leaf) { fill: var(--leaf); } svg :global(.p-leaf2) { fill: var(--leaf2); }
  svg :global(.p-hedge) { fill: none; stroke: var(--white); stroke-width: 27; stroke-linejoin: round; stroke-linecap: round; }
  svg :global(.p-text) { fill: var(--muted); font-size: 12px; } svg :global(.p-dash) { stroke: var(--muted); stroke-width: 2; stroke-dasharray: 7 7; }
  svg :global(.p-arrow) { fill: none; stroke: var(--accent); stroke-width: 4; stroke-linecap: round; stroke-linejoin: round; }
  .seat { cursor: pointer; outline: none; }
  .seat text { text-anchor: middle; fill: var(--text); font-size: 12.5px; font-weight: 600; } .seat .ini { font-size: 15px; font-weight: 700; } .seat .tm { font-weight: 800; font-size: 13px; font-variant-numeric: tabular-nums; }
  .hit { fill: transparent; }
  .disc { fill: var(--card); stroke: var(--good); stroke-width: 3; }
  .out .disc { fill: var(--warn); stroke: var(--warn); } .over .disc { fill: var(--bad); stroke: var(--bad); } .seat.out .ini, .seat.over .ini { fill: var(--card); } .seat.out .tm { fill: var(--warn); } .seat.over .tm { fill: var(--bad); }
  .dot.chk { border-color: var(--accent); border-style: dashed; } .chk .disc { stroke: var(--accent); stroke-width: 4; stroke-dasharray: 7 5; } .alarm { border-color: var(--accent); } .gap { margin-top: 8px; }
  .off .disc, .vac .disc, .closed .disc { fill: none; stroke: var(--muted); stroke-width: 2; stroke-dasharray: 4 4; } .vac .disc { stroke-dasharray: 2 5; } .seat.off text, .seat.vac text, .seat.closed text { fill: var(--muted); }
  .sel .disc, .seat:focus-visible .disc { stroke: var(--accent); stroke-width: 5; stroke-dasharray: none; }
  .halo { fill: none; stroke: var(--bad); stroke-width: 3; animation: halo 1.6s infinite; }
  @keyframes halo { from { stroke-opacity: .8; r: 25px; } to { stroke-opacity: 0; r: 38px; } }
  .edit .seat.in, .edit .seat.chk, .edit .seat.out, .edit .seat.over, .edit .seat.off, .edit .grab { cursor: grab; touch-action: none; }
  .edit .seat .tm { fill: var(--accent); }
  .dragging, .dragging .seat { cursor: grabbing !important; }
  .seat.src { opacity: .35; }
  .seat.target .disc { stroke: var(--accent); stroke-width: 6; stroke-dasharray: none; } .seat.target .hit { fill: color-mix(in srgb, var(--accent) 28%, transparent); }
  aside { display: grid; gap: 14px; }
  .box { padding: 16px; } .box h3 { margin: 0 0 6px; } .box p { margin: 0 0 10px; } .box.target { outline: 3px solid var(--accent); }
  .box input[type='search'] { width: 100%; margin-bottom: 6px; }
  .bad { color: var(--bad); } .warn { color: var(--warn); } .good { color: var(--good); }
  .undo { display: flex; justify-content: space-between; align-items: center; gap: 10px; padding: 10px 12px; margin-bottom: 12px; border-radius: 12px; background: var(--card-2); }
  .ago { display: flex; flex-wrap: wrap; gap: 6px; margin-bottom: 12px; } .ago > span { width: 100%; }
  .chip { border: 1px solid var(--border); background: none; color: inherit; font: inherit; border-radius: 9px; padding: 6px 10px; cursor: pointer; } .chip[aria-pressed='true'] { background: var(--accent); border-color: var(--accent); color: var(--card); }
  .kinds { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; } .kinds .btn, .stack .btn, .wide { justify-content: center; min-height: 44px; } .wide { width: 100%; }
  .stack { display: grid; gap: 8px; }
  ul { list-style: none; padding: 0; margin: 14px 0 0; } li { display: flex; justify-content: space-between; gap: 10px; padding: 7px 0; border-top: 1px solid var(--border); font-variant-numeric: tabular-nums; }
  .link { border: 0; background: none; color: var(--accent-ink); font: inherit; cursor: pointer; padding: 0; }
  .fix { display: grid; gap: 8px; margin-top: 10px; } .fix label { display: flex; justify-content: space-between; align-items: center; gap: 10px; } .row { display: flex; gap: 8px; }
  .line { display: flex; justify-content: space-between; align-items: center; gap: 10px; width: 100%; padding: 9px 4px; border: 0; border-top: 1px solid var(--border); background: none; color: inherit; font: inherit; text-align: left; cursor: pointer; }
  .line small { display: block; color: var(--muted); } .line b { font-variant-numeric: tabular-nums; } .line.on { background: var(--card-2); }
  .ghost { position: fixed; z-index: 1000; pointer-events: none; transform: translate(-50%, -50%) scale(1.05); display: flex; align-items: center; gap: 8px; padding: 6px 14px 6px 6px; border-radius: 30px; background: var(--card); color: var(--text); border: 2px solid var(--accent); box-shadow: 0 10px 28px rgb(0 0 0 / .3); font-weight: 600; white-space: nowrap; }
  .ghost b { display: grid; place-items: center; width: 34px; height: 34px; border-radius: 50%; background: var(--accent); color: var(--card); }
  @media (max-width: 1100px) { .grid { grid-template-columns: minmax(0, 1fr); } }
  @media (prefers-reduced-motion: reduce) { .halo { animation: none; } }
</style>
