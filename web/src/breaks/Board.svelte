<script lang="ts">
  import { serverNow, ticking, timed } from './server-clock';
  import { tick } from 'svelte';
  // Доска контролёра: план залов, отметки выхода и возвращения, перестановка людей перетаскиванием (мышь, палец) или кнопкой «Переместить» (клавиатура).
  import { api } from '../lib/api';
  import { fmtTime } from '../lib/format';
  import { useLive } from '../lib/live.svelte';
  import ErrorState from '../components/ErrorState.svelte';
  import Skeleton from '../components/Skeleton.svelte';
  import { esc } from '../lib/esc';
  import { app, go, openColleague } from '../lib/state.svelte';
  import { bt, btErr, seatNo } from './b18n';
  import Kinds from './Kinds.svelte';
  import { PICK_KINDS, canBreak, clock, elapsed, initials, leftOf, onBonus, openOf, shareOf, shortName, toCheck as unchecked, type Item, type Kind, type Person, type Seat } from './core';
  import { sync, type LiveBreaks } from './sync';
  import { SIZE, SPOTS, drawRoom } from './plan';
  import Icon from '../components/Icon.svelte';
  import { KI } from './icons';
  import ClearBox from './ClearBox.svelte';
  import Clears from './Clears.svelte';
  import Face from './Face.svelte';
  import Pots from './Pots.svelte';

  let d: any = $state(null), err: unknown = $state(null), busy = $state(false), msg = $state(''), now = $state(serverNow());
  let sel: { seat?: number; user?: number } = $state({}), ago = $state(0), at = $state(''), clearing: number | null = $state(null), edit = $state(false), moving = $state(false), find = $state('');
  let fix: { id: number; kind: Kind; note: string; from: string; to: string } | null = $state(null);
  /** Телефон: план зала не помещается, поэтому сначала список людей по залам, план — по переключателю. Перестановка мест — всегда на плане. */
  const mq = matchMedia('(max-width: 880px)');
  let narrow = $state(mq.matches), plan = $state(false);
  $effect(() => { const f = () => (narrow = mq.matches); mq.addEventListener('change', f); return () => mq.removeEventListener('change', f); });
  const list = $derived(narrow && !plan && !edit);
  const live = sync<any>((x) => [...x.seats, ...x.pool]);
  const load = () => timed(() => api.get('/api/breaks/board')).then((r) => { d = live.fresh(r, d); err = null; now = serverNow(); }).catch((e) => { if (!d) err = e; });
  load();
  useLive('breaks', (ev) => { if (!live.apply(d, ev)) void load(); });
  $effect(() => { const stop = ticking((t) => (now = t)), r = setInterval(load, 60_000); return () => { stop(); clearInterval(r); }; });

  const seats = $derived((d?.seats ?? []) as Seat[]), pool = $derived((d?.pool ?? []) as Person[]);
  const seatOf = (id?: number) => seats.find((s) => s.id === id);
  const curSeat = $derived(sel.seat ? seatOf(sel.seat) : undefined);
  const cur = $derived((curSeat?.user_id ? curSeat : sel.user ? pool.find((p) => p.user_id === sel.user) : undefined) as Person | undefined);
  const open = $derived(openOf(cur?.items));
  const lim = (p: Partial<Person>) => (p.user_id ? d.limits : null);
  const left = (p: any) => leftOf(p, lim(p), now);
  const out = $derived([...seats, ...pool].filter((p) => openOf(p.items)).sort((a, b) => (left(a) ?? 1e9) - (left(b) ?? 1e9)) as (Person & Partial<Seat>)[]);
  const found = $derived(pool.filter((p) => p.name.toLowerCase().includes(find.trim().toLowerCase())));
  const labels = $derived({ wardrobe: bt('wardrobe'), cooler: bt('cooler'), toRoom2: bt('toRoom2'), screen: bt('screen'), passage: bt('passage'), door: bt('door') });
  const art = $derived({ 1: drawRoom(1, labels), 2: drawRoom(2, labels) } as Record<number, string>);
  const roomName = (r?: number) => bt(r === 1 ? 'room1' : 'room2');
  /** Ждёт проверки контролёра; ушедшего домой проверять уже незачем. */
  const toCheck = (p?: Partial<Person>) => (p?.presence?.state === 'out' ? null : unchecked(p?.items));
  const look = (s: Seat) => { if (s.closed) return 'closed'; if (!s.user_id) return 'vac'; if (openOf(s.items)) { const l = left(s); return l !== null && l < 0 ? 'over' : 'out'; } if (toCheck(s)) return 'chk'; const h = s.presence?.state; return h === 'in' ? 'in' : h === 'out' ? 'left' : s.off ? 'off' : h === 'no' ? 'no' : 'in'; };
  const sub = (s: Seat) => { const o = openOf(s.items); return edit ? `№ ${s.no}` : o ? clock(elapsed(o, now)) : ''; };
  const word = { closed: 'closedSeat', vac: 'freeSeat', over: 'lgOver', out: 'lgOut', off: 'lgOff', in: 'lgIn', chk: 'lgCheck', no: 'wNo', left: 'wLeft' } as const;
  /** Доля оставшегося времени (0…100) для дуги вокруг кружка; null — дуги нет. */
  const share = (s: Seat) => { const l = left(s), m = lim(s); return l === null || l < 0 || !m ? null : shareOf(s as Person, m, now); };
  const tone = (p: any) => { if (!openOf(p.items)) return ''; const l = left(p); return l !== null && l < 0 ? 'over' : 'out'; };
  type Group = 'in' | 'out' | 'over' | 'chk' | 'no' | 'left' | 'off' | 'vac';
  const groups = $derived.by(() => {
    const at = (...st: string[]) => seats.filter((s) => st.includes(look(s))), chk = [...seats, ...pool].filter((p) => toCheck(p));
    return { in: at('in', 'chk'), out, over: out.filter((p) => tone(p) === 'over'), chk, no: at('no'), left: at('left'), off: at('off'), vac: at('vac') } as Record<Group, (Partial<Person> & Partial<Seat>)[]>;
  });
  const kpi = $derived.by(() => {
    return ([['in', 'lgIn'], ['out', 'lgOut'], ['over', 'ofOver'], ['chk', 'lgCheck'], ['no', 'lgNo'], ['left', 'lgLeft'], ['off', 'lgOff'], ['vac', 'lgFree']] as const).map(([c, k]) => [c, groups[c].length, k] as const).filter((x) => (x[0] === 'no' || x[0] === 'left' ? d.linked : x[0] !== 'chk' || x[1] || only === 'chk'));
  });
  /** Плитка счётчика — фильтр: на плане остаются яркими только её места, рядом — список. Число и список берутся из одной группы. */
  let only: Group | null = $state(null), listBox: HTMLElement | undefined = $state();
  const lit = $derived(only ? new Set(groups[only].filter((p) => p.room).map((p) => p.id)) : null);
  function filter(c: Group) { only = only === c ? null : c; pick({}); if (only && !list) void reveal(() => listBox); }
  type Row = Partial<Person> & Partial<Seat>;
  /** Список для телефона: вышедшие сверху, дальше залы и люди без места; выбран счётчик — только его люди; поиск — по всем. */
  const rows = $derived.by((): [string, Row[]][] => {
    if (!list || !d) return [];
    const t = norm(find.trim()), hit = (p: Row) => !t || (!!p.name && norm(p.name).includes(t)), rest = (p: Row) => !!p.user_id && !openOf(p.items);
    const all: [string, Row[]][] = only ? [[bt(kpi.find((k) => k[0] === only)![2]), groups[only]]] : [[bt('nowOut'), out], [roomName(1), seats.filter((s) => s.room === 1 && rest(s))], [roomName(2), seats.filter((s) => s.room === 2 && rest(s))], [bt('pool'), pool.filter(rest)]];
    return all.map(([h, a]) => [h, a.filter(hit)] as [string, Row[]]).filter((x) => x[1].length);
  });
  const isMe = (p: Partial<Person>) => !!p.user_id && p.user_id === app.user?.id;
  /** Себя на доске человек видит словом «(Men)», остальных — «Davron K.». */
  const tag = (p: Partial<Person>) => (isMe(p) ? bt('me') : shortName(p.name ?? ''));
  async function chat(id: number) {
    if (busy) return;
    busy = true; msg = '';
    try { go(`/chat/${encodeURIComponent((await api.post('/api/chat/dm', { user_id: id })).channel)}`); } catch (e) { msg = btErr(e); }
    busy = false;
  }
  const count = (room: number) => { const a = seats.filter((s) => s.room === room); return { in: a.filter((s) => ['in', 'chk'].includes(look(s))).length, out: a.filter((s) => openOf(s.items) && !s.no_limit).length, free: a.filter((s) => look(s) === 'vac').length }; };

  async function act(fn: () => Promise<unknown>) {
    if (busy) return false;
    busy = true; msg = ''; let ok = true;
    let r: { live?: LiveBreaks } | undefined;
    try { r = (await fn()) as typeof r; ago = 0; at = ''; fix = null; } catch (e) { msg = btErr(e); ok = false; }
    if (!live.apply(d, r?.live)) await load();
    busy = false;
    return ok;
  }
  const full = $derived(!!curSeat?.user_id && !curSeat.no_limit && count(curSeat.room).out >= d.max_out[curSeat.room]);   // контролёра предел не держит, но предупреждаем
  /** Точное время, если его ввели, иначе выбранное «N минут назад». */
  const when = () => (at ? { at } : { minutes_ago: ago });
  const goOut = (kind: Kind, note?: string) => act(() => api.post('/api/breaks/control/start', { user_id: cur!.user_id, kind, note, ...when() }));
  const check = (i: Item, ok: boolean) => act(() => api.post(`/api/breaks/${i.id}/check`, { ok }));
  const alarms = $derived([...seats, ...pool].filter((p) => p.can_mark !== false && !isMe(p) && (toCheck(p) || p.items?.some((i) => i.objected))) as (Person & Partial<Seat>)[]);
  const locked = $derived(cur?.can_mark === false);
  const waiting = $derived(toCheck(cur));
  const goBack = () => act(() => api.post('/api/breaks/control/stop', { user_id: cur!.user_id, ...when() }));
  const saveFix = (e: Event) => { e.preventDefault(); const f = fix!; void act(() => api.patch(`/api/breaks/${f.id}`, f)); };
  const pick = (s: { seat?: number; user?: number }) => { sel = s; ago = 0; at = ''; msg = ''; fix = null; moving = false; picker = null; };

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
    const vacant = !s.user_id && !s.closed;
    if (edit && cur && (moving || (vacant && !curSeat))) { drop({ user: cur.user_id, from: curFrom() }, s.id); return; }
    pick({ seat: s.id });
    if (vacant) openPicker(s.id); else if (!narrow) void reveal(() => card);
  }

  /* ---------- окно «Кого посадить?» у свободного места ---------- */
  const PW = 320, PH = 400;
  let picker: { seat: number; x: number; y: number } | null = $state(null), who = $state(''), box: HTMLElement | undefined = $state(), card: HTMLElement | undefined = $state();
  const norm = (x: string) => x.toLowerCase().replace(/[‘’ʻʼ`]/g, "'");
  /** Сначала люди без места; уже сидящие находятся поиском, выбор пересаживает их. */
  const options = $derived.by(() => {
    const t = norm(who.trim()), hit = (p: Partial<Person>) => norm(p.name!).includes(t);
    return [...pool.filter(hit), ...(t || !pool.length ? seats.filter((s) => s.user_id && hit(s)) : [])].slice(0, 30) as (Person & Partial<Seat>)[];
  });
  function openPicker(id: number) { who = ''; picker = { seat: id, x: 0, y: 0 }; follow(); }
  /** Окно держится у своего места при прокрутке и изменении размера. */
  function follow() {
    const r = picker && document.querySelector(`[data-seat="${picker.seat}"] .disc`)?.getBoundingClientRect();
    if (!picker || !r) return;
    picker.x = Math.max(12, Math.min(innerWidth - PW - 12, r.left + r.width / 2 - PW / 2));
    picker.y = Math.max(12, r.bottom + 12 + PH <= innerHeight ? r.bottom + 12 : r.top - 12 - PH >= 0 ? r.top - 12 - PH : innerHeight - PH - 12);
  }
  function closePicker(refocus = false) {
    if (refocus && picker) document.querySelector<SVGGElement>(`[data-seat="${picker.seat}"]`)?.focus();
    picker = null;
  }
  $effect(() => { if (picker?.seat && box && !matchMedia('(pointer: coarse)').matches) box.querySelector('input')?.focus({ preventScroll: true }); });
  function seatHere(p: Person & Partial<Seat>) {
    if (busy || !picker) return;
    const to = picker.seat; closePicker();
    drop({ user: p.user_id, from: p.room ? p.id! : null }, to);
  }
  /** На узком экране карточка стоит под планом: показываем её после выбора. */
  async function reveal(box: () => HTMLElement | undefined) {
    await tick();
    const el = box(), r = el?.getBoundingClientRect();
    if (r && (r.top > innerHeight - 120 || r.bottom < 120)) el!.scrollIntoView({ block: 'center', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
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
    const to = target(e.clientX, e.clientY);
    if (to === (g.from ?? 'pool')) return;   // отпустили там же, где нажали: это обычный выбор
    skipClick = true; setTimeout(() => (skipClick = false));   // click после отпускания не должен выбрать место
    if (to !== null) drop(g, to);
  }
  const stopDrag = () => { press = null; drag = null; };
  const toggleEdit = () => { edit = !edit; only = null; moving = false; picker = null; undo = null; msg = ''; fix = null; stopDrag(); };
  /** Esc возвращает на один шаг: перетаскивание → окно «Кого посадить?» → перемещение → правка времени → поиск → выбранный человек или место → фильтр счётчика → «Изменить места». */
  const sheet = $derived(narrow && !edit && !!cur);   // телефон: карточка человека выезжает снизу
  const canBack = $derived(!!(drag || picker || moving || fix || find || curSeat || cur || only || edit));
  function stepBack() {
    if (drag) stopDrag();
    else if (picker) closePicker(true);
    else if (moving) moving = false;
    else if (fix) fix = null;
    else if (find) find = '';
    else if (curSeat || cur) pick({});
    else if (only) only = null;
    else if (edit) toggleEdit();
  }
  const hm = (iso: string) => new Date(iso).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Tashkent' });
  const startFix = (i: Item) => (fix = { id: i.id, kind: i.kind === 'work' ? 'other' : i.kind, note: i.note ?? '', from: hm(i.started_at), to: hm(i.ended_at!) });
</script>

<svelte:window onpointermove={moveTo} onpointerup={up} onpointercancel={stopDrag} onblur={stopDrag} onresize={follow} onscrollcapture={follow}
  onpointerdown={(e) => { if (picker && !(e.target as Element).closest?.('.picker, [data-seat]')) closePicker(); }} />
{#if canBack}<span hidden use:esc={stepBack}></span>{/if}

{#snippet agoRow(title: string)}
  <div class="q">{title}</div>
  <div class="ago" role="group" aria-label={title}>
    {#each [0, 2, 5, 10, 15, 30] as m}<button class="chip" aria-pressed={!at && ago === m} onclick={() => { ago = m; at = ''; }}>{m ? `${m} ${bt('ago')}` : bt('now')}</button>{/each}
    <label class="other" class:on={!!at}>{bt('otherTime')}<input type="time" bind:value={at} /></label>
  </div>
{/snippet}

{#if err}<section class="card"><ErrorState error={err} retry={load} /></section>
{:else if !d}<section class="card"><Skeleton rows={8} /></section>
{:else}
  <div class="top">
    <div class="kpi">{#each kpi as [c, n, k] (c)}<button class={c} class:on={n > 0} aria-pressed={only === c} disabled={edit} onclick={() => filter(c)}><i></i><b>{n}</b><span>{bt(k)}</span></button>{/each}</div>
    <button class="btn" class:grad={edit} aria-pressed={edit} onclick={toggleEdit}>{bt(edit ? 'editDone' : 'edit')}</button>
    {#if narrow && !edit}<div class="view" role="group" aria-label={bt('view')}><button aria-pressed={!plan} onclick={() => (plan = false)}>{bt('vList')}</button><button aria-pressed={plan} onclick={() => (plan = true)}>{bt('vPlan')}</button></div>{/if}
  </div>
  <div class="grid" class:edit class:aslist={list} class:dragging={!!drag}>
    <div class="rooms">
      {#if list}
        <input type="search" class="lf" placeholder={bt('find')} aria-label={bt('find')} bind:value={find} />
        {#each rows as [h, people] (h)}
          <section class="card box"><h3>{h} · {people.length}</h3>
            {#each people as p (p.user_id ?? `s${p.id}`)}
              {@const o = openOf(p.items)}
              {@const l = o ? left(p) : null}
              {@const st = p.room ? look(p as Seat) : o ? 'out' : p.presence?.state === 'in' ? 'in' : null}
              <button class="line" onclick={() => { if (p.user_id) pick(p.room ? { seat: p.id } : { user: p.user_id }); else { pick({ seat: p.id }); openPicker(p.id!); } }}>
                {#if p.user_id}<Face {p} tone={tone(p)} />{:else}<span class="plus" aria-hidden="true">+</span>{/if}
                <span>{p.user_id ? tag(p) : seatNo(p.no!)}<small>{o ? `${bt(o.kind)}, ` : ''}{p.room ? `${roomName(p.room)}${p.user_id ? `, ${seatNo(p.no!)}` : ''}` : (p.position || bt('pool'))}</small></span>
                {#if o}<b class={l === null ? 'muted' : l < 0 ? 'bad' : 'warn'}>{l === null ? clock(elapsed(o, now)) : `${clock(l)} ${bt(l < 0 ? 'over' : onBonus(p as Person, d.limits, now) ? 'bonusLeft' : 'left')}`}</b>{:else if st && p.user_id}<em class={st}>{bt(word[st])}</em>{/if}</button>
            {/each}
          </section>
        {:else}<section class="card box"><p class="muted">{bt(find ? 'nobody' : 'noneHere')}</p></section>{/each}
      {:else}
      {#each [1, 2] as r}
        {@const c = count(r)}
        <section class="room">
          <div class="rh"><h3>{roomName(r)}</h3><span class="muted">{c.in} {bt('atPlace')} · {c.free} {bt('free')}</span>
            <span class="cap" class:full={c.out >= d.max_out[r]}>{c.out} {bt('outNow')}, {bt('limitN')} {d.max_out[r]}{#each { length: Math.min(12, Math.max(c.out, d.max_out[r])) } as _, i}<i class:on={i < c.out}></i>{/each}</span></div>
          <div class="scroll">
            <svg viewBox="0 0 {SIZE[r][0]} {SIZE[r][1]}" role="group" aria-label={roomName(r)}>
              <defs><clipPath id="face{r}"><circle r="25" /></clipPath></defs>
              {@html art[r]}
              {#each seats.filter((s) => s.room === r) as s (s.id)}
                {@const p = SPOTS[r][s.no - 1]}
                {@const st = look(s)}
                {@const t = sub(s)}
                {@const arc = share(s)}
                <g class="seat {st}" class:me={isMe(s)} class:dim={lit && !lit.has(s.id)} class:sel={sel.seat === s.id} class:target={drag?.over === s.id && drag.from !== s.id && !s.closed} class:src={drag?.from === s.id} data-seat={s.id} transform="translate({p.x} {p.y})" role="button" tabindex="0"
                  aria-label="{roomName(r)}, {seatNo(s.no)}: {s.name ?? ''} {isMe(s) ? bt('me') : ''} {bt(word[st])}" onpointerdown={(e) => down(e, s, s.id)} onclick={() => clickSeat(s)} onkeydown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); clickSeat(s); } }}>
                  {#if s.name}<title>{s.name}{isMe(s) ? ` — ${bt('meTip')}` : ''}</title>{/if}
                  <circle class="hit" r="40" />
                  {#if st === 'over'}<circle class="halo" r="34" />{/if}
                  <circle class="ring" r="35" />
                  {#if s.user_id && !['off', 'no', 'left'].includes(st)}<circle class="sh" cy="4" r="26" />{/if}
                  {#if arc !== null}<circle class="trk" r="30" /><circle class="arc" r="30" pathLength="100" stroke-dasharray="{arc} 200" transform="rotate(-90)" />{/if}
                  <circle class="disc" r="25" />
                  <text class="ini" y="5">{s.name ? initials(s.name) : st === 'closed' ? '×' : '+'}</text>
                  {#if s.avatar_v}{#key s.avatar_v}<image href="/api/avatar/{s.user_id}?v={s.avatar_v}" x="-25" y="-25" width="50" height="50" preserveAspectRatio="xMidYMid slice" clip-path="url(#face{r})" onerror={(e) => e.currentTarget.remove()} />{/key}<circle class="frame" r="25" />{/if}
                  {#if st === 'in'}<circle class="dot" cx="18" cy="18" r="6.5" />{/if}
                  <text class="nm" y={p.up ? (t ? -65 : -41) : 50}>{s.name ? tag(s) : bt(st === 'closed' ? 'closedSeat' : 'freeSeat')}</text>
                  {#if t}<rect class="pill" x="-29" y={p.up ? -58 : 57} width="58" height="19" rx="9.5" /><text class="tm" y={p.up ? -44 : 71}>{t}</text>{/if}
                </g>
              {/each}
            </svg>
          </div>
        </section>
      {/each}
      {/if}
    </div>

    {#if sheet}<div class="shade" role="presentation" onclick={() => pick({})}></div>{/if}
    <aside class:nil={list && !sheet && !msg && !undo && !alarms.length}>
      {#if !list || sheet || msg || undo}
      <section class="card box" class:sheet bind:this={card}>
        {#if sheet}<button class="x shx" aria-label={bt('cancel')} onclick={() => pick({})}><Icon name="close" /></button>{/if}
        {#if msg}<p class="bad" role="alert">{msg}</p>{/if}
        {#if undo}<div class="undo" role="status"><span>{undo.text}</span><button class="btn sm" disabled={busy} onclick={() => place(undo!.back, true)}>{bt('undo')}</button></div>{/if}
        {#if curSeat || cur}
          <div class="who">{#if cur}<button class="pf" aria-label="{bt('profile')}: {cur.name}" title={bt('profile')} onclick={() => openColleague(cur!.user_id)}><Face p={cur} tone={tone(cur)} size={56} /></button>{/if}<div>
            <h3>{#if cur}<button class="nm" title={bt('profile')} onclick={() => openColleague(cur!.user_id)}>{cur.name}{isMe(cur) ? ` ${bt('me')}` : ''}</button>{:else}{bt(curSeat!.closed ? 'closedSeat' : 'freeSeat')}{/if}</h3>
            <p class="muted">{curSeat ? `${roomName(curSeat.room)}, ${seatNo(curSeat.no)}${curSeat.is_head ? `, ${bt('headTag')}` : ''}` : bt('pool')}</p>
          </div></div>
          {#if cur && !edit && !isMe(cur)}<button class="btn wide talk" disabled={busy} onclick={() => chat(cur!.user_id)}><Icon inline name="chat" /> {bt('chat')}</button>{/if}
          {#if edit}
            {#if locked}<p class="muted">{bt('headOnly')}</p>
            {:else if cur}
              <div class="stack">
                <button class="btn" class:grad={!moving} onclick={() => (moving = !moving)}>{bt(moving ? 'cancel' : 'move')}</button>
                {#if moving}<p>{bt('moveHint')}</p>{:else if curSeat}<button class="btn" disabled={busy} onclick={() => drop({ user: cur!.user_id, from: curSeat!.id }, 'pool')}>{bt('unseat')}</button>{/if}
              </div>
            {:else if curSeat && d.admin}<button class="btn" disabled={busy} onclick={() => act(() => api.post(`/api/breaks/seats/${curSeat!.id}/closed`, { closed: !curSeat!.closed }))}>{bt(curSeat.closed ? 'open' : 'close')}</button>{/if}
          {:else if cur}
            {#if open}<div class="state {tone(cur)}"><Icon d={KI[open.kind]} /><div>{bt(open.kind)}{#if open.note}: {open.note}{/if}, {bt('since')} {fmtTime(open.started_at)}{#if open.by_control}<small>{bt('byControl')}</small>{/if}</div></div>{/if}
            {#if cur.presence}<p class="muted">{bt(cur.presence.state === 'in' ? 'here' : cur.presence.state === 'out' ? 'goneAt' : 'notCame')}{#if cur.presence.at}&nbsp;<b>{fmtTime(cur.presence.at)}</b>{/if}</p>{/if}
            <Pots p={cur} limits={lim(cur)} {now} />
            {#if locked}<p class="muted">{bt('headOnly')}</p>
            {:else if isMe(cur) && (waiting || open)}<p class="muted">{bt('ownBreak')}</p>
            {:else if waiting}
              <p>{bt('really')} <span class="muted">{fmtTime(waiting.ended_at!)}</span></p>
              <div class="stack"><button class="btn grad" disabled={busy} onclick={() => check(waiting!, true)}>{bt('yesHere')}</button><button class="btn" disabled={busy} onclick={() => check(waiting!, false)}>{bt('noHere')}</button></div>
            {:else if open}
              {#if open.objected}<p class="warn"><b>{bt('saysNo')}</b></p>{/if}
              {@render agoRow(bt('whenBack'))}
              <button class="btn grad wide" disabled={busy} onclick={goBack}>{bt('back')}</button>
              <button class="btn wide gap" disabled={busy} onclick={() => act(() => api.del(`/api/breaks/${open!.id}`))}>{bt('cancelMark')}</button>
            {:else if !canBreak(cur)}<p class="muted">{bt('needInCtl')}</p>
            {:else}
              {@render agoRow(bt('whenOut'))}
              {#if full}<p class="bad" role="status">{bt('roomOver')}</p>{/if}
              {#key cur.user_id}<Kinds {busy} onpick={goOut} />{/key}
            {/if}
            {#if cur.items.some((i) => i.ended_at)}
              <ul>{#each cur.items.filter((i) => i.ended_at) as i (i.id)}
                <li><span>{fmtTime(i.started_at)}–{fmtTime(i.ended_at!)} {bt(i.kind)}{#if i.note}: {i.note}{/if}{#if i.auto_from}<br /><span class="muted small">{bt('autoLunch')}: {bt(i.auto_from)}</span>{/if}{#if i.auto_closed || i.by_control}<br /><span class="muted small">{bt(i.auto_closed ? 'auto' : 'byControl')}</span>{:else if i.check_state === 'pending' && i !== waiting}<br /><span class="muted small">{bt('unconfirmed')}</span>{/if}</span>{#if !locked && !isMe(cur)}<button class="link" onclick={() => startFix(i)}>{bt('fix')}</button>{/if}</li>
              {/each}</ul>
            {/if}
            {#if cur.clears}<Clears items={cur.clears} can={!!cur.can_clear} onchange={load} />{/if}
            {#if cur.can_clear && (cur.used.lunch || cur.used.rest)}<button class="btn wide gap" disabled={busy} onclick={() => (clearing = cur!.user_id)}>{bt('clear')}</button>{/if}
            {#if fix}
              <form class="fix" onsubmit={saveFix}>
                <label>{bt('reason')}<select bind:value={fix.kind}>{#each fix.kind === 'personal' ? [...PICK_KINDS, fix.kind] : PICK_KINDS as k}<option value={k}>{bt(k)}</option>{/each}</select></label>
                {#if fix.kind === 'other'}<label>{bt('noteAsk')}<input required minlength="3" maxlength="200" bind:value={fix.note} /></label>{/if}
                <label>{bt('from')}<input type="time" required bind:value={fix.from} /></label><label>{bt('to')}<input type="time" required bind:value={fix.to} /></label>
                <div class="row"><button class="btn grad sm" disabled={busy}>{bt('save')}</button><button type="button" class="btn sm" onclick={() => (fix = null)}>{bt('cancel')}</button></div>
              </form>
            {/if}
          {/if}
        {:else}<p class="muted">{bt(edit ? 'pickEdit' : 'pick')}</p>{/if}
      </section>
      {/if}

      {#if !edit && alarms.length}
        <section class="card box alarm">
          <h3>{bt('lgCheck')} · {alarms.length}</h3>
          {#each alarms as p (p.user_id)}{@const o = openOf(p.items)}
            <button class="line" onclick={() => pick(p.room ? { seat: p.id } : { user: p.user_id })}><Face {p} tone={tone(p)} /><span>{tag(p)}<small>{o?.objected ? bt('saysNo') : bt('l_return')}</small></span></button>{/each}
        </section>
      {/if}
      {#if !list}
      {#if only}
        <section class="card box" bind:this={listBox}>
          <div class="ph"><h3>{bt(kpi.find((k) => k[0] === only)![2])} · {groups[only].length}</h3><button class="x" aria-label={bt('showAll')} title={bt('showAll')} onclick={() => (only = null)}><Icon name="close" /></button></div>
          {#each groups[only] as p (p.user_id ?? `s${p.id}`)}
            {@const o = openOf(p.items)}
            {@const l = o ? left(p) : null}
            <button class="line" class:on={p.room ? sel.seat === p.id : sel.user === p.user_id} onclick={() => { if (p.user_id) { pick(p.room ? { seat: p.id } : { user: p.user_id }); void reveal(() => card); } else { pick({ seat: p.id }); openPicker(p.id!); } }}>
              {#if p.user_id}<Face {p} tone={tone(p)} />{:else}<span class="plus" aria-hidden="true">+</span>{/if}
              <span>{p.user_id ? tag(p) : seatNo(p.no!)}<small>{o ? `${bt(o.kind)}, ` : ''}{p.room ? `${roomName(p.room)}${p.user_id ? `, ${seatNo(p.no!)}` : ''}` : bt('pool')}</small></span>
              {#if o}<b class={l === null ? 'muted' : l < 0 ? 'bad' : ''}>{l === null ? clock(elapsed(o, now)) : `${clock(l)} ${bt(l < 0 ? 'over' : onBonus(p as Person, d.limits, now) ? 'bonusLeft' : 'left')}`}</b>{/if}</button>
          {:else}<p class="muted">{bt(only === 'vac' ? 'noSeats' : 'noneHere')}</p>{/each}
        </section>
      {:else if !edit}
        <section class="card box">
          <h3>{bt('nowOut')}</h3>
          {#each out as p (p.user_id)}
            {@const l = left(p)}
            <button class="line" onclick={() => pick(p.room ? { seat: p.id } : { user: p.user_id })}><Face {p} tone={tone(p)} /><span>{tag(p)}<small>{bt(openOf(p.items)!.kind)}, {p.room ? roomName(p.room) : bt('pool')}</small></span>
              <b class={l === null ? 'muted' : l < 0 ? 'bad' : ''}>{l === null ? bt(openOf(p.items)!.kind === 'work' ? 'notCounted' : 'noLimit') : `${clock(l)} ${bt(l < 0 ? 'over' : onBonus(p as Person, d.limits, now) ? 'bonusLeft' : 'left')}`}</b></button>
          {:else}<p class="muted">{bt('allIn')}</p>{/each}
        </section>
      {/if}
      <section class="card box" class:target={drag?.over === 'pool' && drag.from !== null} data-pool>
        <h3>{bt('pool')} · {pool.length}</h3>
        {#if edit}<p class="muted small">{bt('poolHint')}</p>{/if}
        {#if pool.length > 8}<input type="search" placeholder={bt('find')} aria-label={bt('find')} bind:value={find} />{/if}
        {#each found.slice(0, 30) as p (p.user_id)}
          <button class="line grab" class:on={!curSeat && sel.user === p.user_id} onpointerdown={(e) => down(e, p, null)} onclick={() => { if (skipClick) return; if (edit && curSeat && !curSeat.user_id && !curSeat.closed) drop({ user: p.user_id, from: null }, curSeat.id); else pick({ user: p.user_id }); }}>
            <Face {p} tone={tone(p)} /><span>{p.name}{isMe(p) ? ` ${bt('me')}` : ''}<small>{p.position}</small></span>{#if edit && curSeat && !curSeat.user_id && !curSeat.closed}<b class="good">{bt('seatHere')}</b>{/if}</button>
        {:else}<p class="muted">{bt('poolEmpty')}</p>{/each}
        {#if found.length > 30}<p class="muted small">{bt('more')} 30</p>{/if}
      </section>
      {/if}
    </aside>
  </div>
{/if}

{#if picker}
  {@const z = seatOf(picker.seat)}
  <div class="picker" bind:this={box} role="dialog" aria-label={bt('seatWho')} style:left="{picker.x}px" style:top="{picker.y}px">
    <div class="ph"><h3>{bt('seatWho')}<small>{roomName(z?.room)}, {seatNo(z?.no ?? 0)}</small></h3><button class="x" aria-label={bt('cancel')} onclick={() => closePicker(true)}><Icon name="close" /></button></div>
    <input type="search" placeholder={bt('find')} aria-label={bt('find')} bind:value={who} onkeydown={(e) => { if (e.key === 'Enter' && options[0]) { e.preventDefault(); seatHere(options[0]); } }} />
    <div class="opts">
      {#each options as p, i (p.user_id)}
        <button class="line" class:on={i === 0 && !!who.trim()} disabled={busy} onclick={() => seatHere(p)}><Face {p} /><span>{p.name}<small>{p.room ? `${roomName(p.room)}, ${seatNo(p.no!)}` : (p.position ?? '')}</small></span></button>
      {:else}<p class="muted">{bt('nobody')}</p>{/each}
    </div>
  </div>
{/if}
{#if clearing && cur?.user_id === clearing}<ClearBox id={cur.user_id} name={cur.name} used={cur.used} clears={cur.clears ?? []} max={d.clear_max} onclose={() => (clearing = null)} ondone={load} />{/if}
{#if drag}<div class="ghost" style:left="{drag.x}px" style:top="{drag.y}px"><b>{initials(drag.name)}</b>{shortName(drag.name)}</div>{/if}

<style>
  .top { display: flex; flex-wrap: wrap; align-items: stretch; gap: 8px; margin-bottom: 14px; } .top > .btn { justify-content: center; }
  .kpi { flex: 1 1 560px; display: grid; grid-template-columns: repeat(auto-fit, minmax(118px, 1fr)); gap: 8px; }
  .kpi button { display: grid; grid-template-columns: auto 1fr; border: 1px solid var(--border); border-radius: 14px; font: inherit; font-size: 13px; text-align: left; cursor: pointer; align-items: center; align-content: start; gap: 4px 8px; padding: 10px 12px; background: var(--card); color: var(--muted); font-weight: 600; line-height: 1.2; } .kpi span { grid-column: 1 / -1; }
  .kpi b { font-size: 26px; font-weight: 800; line-height: 1; letter-spacing: -.03em; color: var(--text); font-variant-numeric: tabular-nums; }
  .kpi .out.on, .kpi .over.on, .kpi .chk { color: var(--tone); background: color-mix(in srgb, var(--tone) 12%, var(--card)); } .kpi .on b, .kpi .chk b { color: inherit; }
  .kpi button:hover:not(:disabled) { color: var(--text); background: var(--card-2); } .kpi button:disabled { cursor: default; opacity: 1; } .kpi button[aria-pressed='true'] { box-shadow: inset 0 0 0 2px var(--accent); color: var(--text); } .kpi button:focus-visible { outline: none; box-shadow: inset 0 0 0 3px var(--accent); }
  .kpi .out { --tone: var(--warn); } .kpi .over { --tone: var(--bad); } .kpi .chk { --tone: var(--accent-ink); }
  .kpi i { flex: none; width: 11px; height: 11px; border-radius: 50%; border: 2px solid var(--muted); } .kpi .in i { border-color: var(--good); background: var(--good); } .kpi .out i { border-color: var(--warn); background: var(--warn); } .kpi .over i { border-color: var(--bad); background: var(--bad); } .kpi .vac i, .kpi .chk i { border-style: dashed; } .kpi .chk i { border-color: currentColor; }
  .grid { display: grid; grid-template-columns: minmax(0, 1fr) clamp(290px, 22vw, 400px); gap: 18px; align-items: start;
    --floor: #f8f8fc; --tile: #ecebf4; --desk: #efe2cd; --deskl: #d9c5a3; --wall: #3b3c55; --pot: #fff; --potl: #d5d4e2; --leaf1: #3f7d4b; --leaf2: #5d9f63; --leaf3: #8cc183; --shade: rgb(43 42 80 / .08); }
  :global([data-theme='dark']) .grid { --floor: #1f1d37; --tile: #282644; --desk: #51453f; --deskl: #6d5d52; --wall: #0a0a16; --pot: #3f3c62; --potl: #524f7a; --leaf1: #2f6440; --leaf2: #438456; --leaf3: #62a56c; --shade: rgb(0 0 0 / .25); }
  .rooms { display: grid; gap: 18px; min-width: 0; align-items: start; }
  /* широкий монитор: оба зала рядом, видно всё без прокрутки */
  @media (min-width: 2200px) { .rooms { grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); } }
  .room { overflow: hidden; border: 1px solid var(--border); border-radius: 18px; background: var(--card); } .edit .room { border-color: var(--accent); }
  .rh { display: flex; flex-wrap: wrap; align-items: center; gap: 4px 14px; padding: 12px 18px; } .rh h3 { margin: 0; font-size: 17px; font-weight: 800; }
  .cap { display: flex; align-items: center; gap: 6px; margin-left: auto; font-weight: 700; } .cap i { width: 18px; height: 7px; border-radius: 4px; background: var(--border); } .cap i.on { background: var(--warn); } .cap.full { color: var(--bad); } .cap.full i.on { background: var(--bad); }
  .scroll { overflow-x: auto; background: var(--floor); border-top: 1px solid var(--border); }
  svg { display: block; width: 100%; min-width: 600px; user-select: none; -webkit-user-select: none; }
  svg :global(.p-tile) { fill: none; stroke: var(--tile); } svg :global(.p-dark) { fill: var(--wall); } svg :global(.p-glow) { fill: #8f86ea; } svg :global(.p-white) { fill: var(--pot); stroke: var(--potl); } svg :global(.p-water) { fill: #5aa9e6; } svg :global(.p-pass) { fill: var(--card-2); } svg :global(.p-door) { fill: var(--deskl); }
  svg :global(.p-desk) { fill: var(--desk); stroke: var(--deskl); stroke-linejoin: round; } svg :global(.p-seam) { stroke: var(--deskl); } svg :global(.p-shade) { fill: var(--shade); }
  svg :global(.p-leaf1) { fill: var(--leaf1); } svg :global(.p-leaf2) { fill: var(--leaf2); } svg :global(.p-leaf3) { fill: var(--leaf3); }
  svg :global(.p-line) { fill: none; stroke-linejoin: round; stroke-linecap: round; } svg :global(.p-under) { stroke: var(--shade); stroke-width: 27; } svg :global(.p-edge) { stroke: var(--potl); stroke-width: 26; } svg :global(.p-pot) { stroke: var(--pot); stroke-width: 23; } svg :global(.p-soil) { stroke: var(--leaf1); stroke-width: 14; }
  svg :global(.p-text) { fill: var(--muted); font-size: 13px; font-weight: 600; } svg :global(.p-mid) { text-anchor: middle; } svg :global(.p-end) { text-anchor: end; } svg :global(.p-dash) { stroke: var(--muted); stroke-width: 1.5; stroke-dasharray: 6 7; }
  svg :global(.p-arrow) { fill: none; stroke: var(--accent); stroke-width: 3.5; stroke-linecap: round; stroke-linejoin: round; }
  .seat { cursor: pointer; outline: none; }
  .seat text { text-anchor: middle; } .nm { fill: var(--text); font-size: 13px; font-weight: 700; paint-order: stroke; stroke: var(--floor); stroke-width: 4px; stroke-linejoin: round; } .ini { fill: var(--text); font-size: 14px; font-weight: 800; }
  .tm { fill: var(--card); font-size: 12.5px; font-weight: 800; font-variant-numeric: tabular-nums; } .pill { fill: var(--muted); }
  .hit, .ring { fill: transparent; } .sh { fill: var(--shade); }
  .disc { fill: var(--card); stroke: var(--border); stroke-width: 1.5; } .seat:hover .disc { stroke: var(--accent); }
  .dot { fill: var(--good); stroke: var(--card); stroke-width: 2.5; } .trk, .arc { fill: none; stroke-width: 4; stroke: var(--border); } .arc { stroke: var(--warn); stroke-linecap: round; }
  .out .disc { fill: var(--warn); stroke: none; } .over .disc { fill: var(--bad); stroke: none; } .out .pill { fill: var(--warn); } .over .pill { fill: var(--bad); } .seat.out .ini, .seat.over .ini { fill: var(--card); }
  .chk .disc { stroke: var(--accent); stroke-width: 4; stroke-dasharray: 7 5; }
  .off .disc, .no .disc, .left .disc, .vac .disc, .closed .disc { fill: var(--floor); stroke: var(--muted); stroke-dasharray: 4 4; } .seat:is(.off, .no, .left) :is(.ini, .nm), .seat.vac :is(.ini, .nm), .seat.closed :is(.ini, .nm) { fill: var(--muted); }
  .sel .ring, .seat:focus-visible .ring { stroke: var(--accent); stroke-width: 3; }
  .frame { fill: none; stroke: var(--card); stroke-width: 2; } .out .frame { stroke: var(--warn); stroke-width: 4; } .over .frame { stroke: var(--bad); stroke-width: 4; } .chk .frame { stroke: var(--accent); stroke-width: 4; stroke-dasharray: 7 5; } .seat:hover .frame { stroke: var(--accent); } .seat:is(.off, .no, .left) image { opacity: .45; filter: grayscale(1); }
  .seat.me .nm { fill: var(--accent-ink); font-size: 14.5px; font-weight: 800; } .seat.me:not(.sel) .ring { stroke: var(--accent); stroke-width: 2; stroke-dasharray: 3 4; }
  .seat { transition: opacity .15s; } .seat.dim { opacity: .16; }
  .halo { fill: var(--bad); opacity: .2; animation: halo 2s ease-out infinite; }
  @keyframes halo { from { opacity: .4; transform: scale(.8); } to { opacity: 0; transform: scale(1.35); } }
  .edit .seat.in, .edit .seat.chk, .edit .seat.out, .edit .seat.over, .edit .seat:is(.off, .no, .left), .edit .grab { cursor: grab; touch-action: none; }
  .edit .seat .pill { fill: var(--accent); }
  .dragging, .dragging .seat { cursor: grabbing !important; }
  .seat.src { opacity: .35; }
  .seat.target .ring { stroke: var(--accent); stroke-width: 5; } .seat.target .hit { fill: color-mix(in srgb, var(--accent) 28%, transparent); }
  aside { display: grid; gap: 18px; min-width: 0; }
  .box { padding: 18px; border-radius: 18px; } .box h3 { margin: 0 0 6px; font-size: 17px; font-weight: 800; line-height: 1.25; color: var(--text); } .box p { margin: 0 0 10px; } .box.target { outline: 3px solid var(--accent); } .alarm { border-color: var(--accent); }
  .box input[type='search'] { width: 100%; margin-bottom: 6px; }
  .bad { color: var(--bad); } .warn { color: var(--warn); } .good { color: var(--good); } .gap { margin-top: 8px; }
  .who { display: flex; align-items: center; gap: 12px; margin-bottom: 16px; } .who > div { min-width: 0; overflow-wrap: anywhere; } .who h3, .who p { margin: 0; }
  .pf { flex: none; padding: 0; border: 0; border-radius: 50%; background: none; font: inherit; cursor: pointer; } .pf:hover { filter: brightness(1.08); } .talk { margin-bottom: 16px; }
  .plus { flex: none; display: grid; place-items: center; width: 38px; height: 38px; border: 1.5px dashed var(--muted); border-radius: 50%; color: var(--muted); font-size: 18px; }
  .state { --tone: var(--warn); display: flex; align-items: center; gap: 10px; padding: 11px 14px; margin-bottom: 16px; border-radius: 12px; font-weight: 700; color: var(--tone); background: color-mix(in srgb, var(--tone) 12%, var(--card)); } .state.over { --tone: var(--bad); } .state small { display: block; font-size: 13px; font-weight: 600; }
  .state :global(svg) { flex: none; width: 20px; height: 20px; fill: none; stroke: currentColor; stroke-width: 1.8; stroke-linecap: round; stroke-linejoin: round; }
  .undo { display: flex; justify-content: space-between; align-items: center; gap: 10px; padding: 10px 12px; margin-bottom: 12px; border-radius: 12px; background: var(--card-2); }
  .ago { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 4px; padding: 4px; margin-bottom: 12px; border-radius: 12px; background: var(--card-2); } .q { margin-bottom: 8px; font-weight: 700; }
  .chip { justify-content: center; min-height: 38px; padding: 0 2px; text-align: center; border: 0; border-radius: 9px; background: none; color: var(--muted); font: inherit; font-size: 13px; font-weight: 700; cursor: pointer; } .chip[aria-pressed='true'] { background: var(--card); color: var(--text); box-shadow: 0 0 0 1px var(--border); }
  .stack .btn, .wide { justify-content: center; min-height: 46px; } .wide { width: 100%; }
  .stack { display: grid; gap: 8px; }
  ul { list-style: none; padding: 0; margin: 14px 0 0; } li { display: flex; justify-content: space-between; gap: 10px; padding: 7px 0; border-top: 1px solid var(--border); font-variant-numeric: tabular-nums; }
  .link { border: 0; background: none; color: var(--accent-ink); font: inherit; cursor: pointer; padding: 0; }
  .other { grid-column: 1 / -1; display: flex; justify-content: space-between; align-items: center; gap: 10px; padding: 4px 4px 4px 10px; border-radius: 9px; color: var(--muted); font-size: 13px; font-weight: 700; } .other input { width: auto; min-width: 120px; } .other.on { background: var(--card); color: var(--text); box-shadow: 0 0 0 1px var(--border); }
  .fix { display: grid; gap: 8px; margin-top: 10px; } .fix label { display: flex; justify-content: space-between; align-items: center; gap: 10px; } .row { display: flex; gap: 8px; }
  .line { display: flex; align-items: center; gap: 12px; width: calc(100% + 16px); margin-inline: -8px; padding: 8px; border: 0; border-radius: 12px; background: none; color: inherit; font: inherit; font-weight: 700; text-align: left; cursor: pointer; } .line > span:nth-child(2) { flex: 1; min-width: 0; }
  .line small { display: block; color: var(--muted); font-weight: 600; } .line b { font-variant-numeric: tabular-nums; white-space: nowrap; } .line:hover, .line.on { background: var(--card-2); }
  aside { position: sticky; top: 90px; max-height: calc(100vh - 106px); overflow-y: auto; overscroll-behavior: contain; border-radius: 18px; } aside > * { min-width: 0; }
  /* колонка прокручивается без видимой полосы: что ниже есть ещё, показывает плавное затухание у края; запас снизу — под кнопку «Спросить ИИ» */
  @media (min-width: 1241px) { aside { padding-bottom: 76px; scrollbar-width: none; mask-image: linear-gradient(#000 calc(100% - 56px), transparent); } aside::-webkit-scrollbar { display: none; } }
  .vac:hover .disc { stroke-width: 2.5; } .seat.vac:hover .ini { fill: var(--accent); }
  .picker { position: fixed; z-index: 900; display: flex; flex-direction: column; width: 320px; height: 400px; max-width: calc(100vw - 24px); max-height: calc(100dvh - 24px); padding: 16px; border: 1px solid var(--border); border-radius: 18px; background: var(--card); box-shadow: 0 18px 50px rgb(0 0 0 / .3); }
  .ph { display: flex; justify-content: space-between; align-items: flex-start; gap: 10px; margin-bottom: 10px; } .ph h3 { margin: 0; font-size: 17px; font-weight: 800; line-height: 1.25; } .ph small { display: block; font-size: 13px; font-weight: 600; color: var(--muted); }
  .x { display: grid; place-items: center; flex: none; width: 36px; height: 36px; border: 0; border-radius: 10px; background: var(--card-2); color: var(--muted); cursor: pointer; } .x :global(svg) { width: 18px; height: 18px; fill: none; stroke: currentColor; stroke-width: 2; stroke-linecap: round; }
  .picker input { flex: none; width: 100%; } .opts { flex: 1; min-height: 0; margin-top: 8px; padding-inline: 8px; overflow-y: auto; overscroll-behavior: contain; }
  .ghost { position: fixed; z-index: 1000; pointer-events: none; transform: translate(-50%, -50%) scale(1.05); display: flex; align-items: center; gap: 8px; padding: 6px 14px 6px 6px; border-radius: 30px; background: var(--card); color: var(--text); border: 2px solid var(--accent); box-shadow: 0 10px 28px rgb(0 0 0 / .3); font-weight: 600; white-space: nowrap; }
  .ghost b { display: grid; place-items: center; width: 34px; height: 34px; border-radius: 50%; background: var(--accent); color: var(--card); }
  @media (max-width: 1240px) { .grid { grid-template-columns: minmax(0, 1fr); } aside { position: static; max-height: none; overflow: visible; } }
  .view { display: flex; gap: 4px; padding: 4px; margin-left: auto; border: 1px solid var(--border); border-radius: 14px; background: var(--card); } .view button { min-height: 40px; padding: 0 16px; border: 0; border-radius: 10px; background: none; color: var(--muted); font: inherit; font-weight: 700; cursor: pointer; } .view button[aria-pressed='true'] { background: var(--nav-on); color: var(--accent-ink); }
  .line em { flex: none; font-style: normal; font-size: 12.5px; font-weight: 700; color: var(--muted); } .line em.in { color: var(--good); } .line em.chk { color: var(--accent-ink); }
  .lf { width: 100%; min-height: 48px; }
  @media (max-width: 880px) {
    .top > .btn { min-height: 48px; } .kpi { flex-basis: 100%; grid-template-columns: repeat(3, minmax(0, 1fr)); } .kpi button { padding: 10px; font-size: 12.5px; } .kpi b { font-size: 23px; }
    .grid, .rooms, aside { gap: 12px; } .grid.aslist aside { order: -1; } aside.nil { display: none; } .box { padding: 16px; }
    .line { min-height: 56px; } svg { min-width: 820px; }
    .shade { position: fixed; inset: 0; z-index: 60; background: rgb(0 0 0 / .5); animation: fade .2s; }
    .sheet { position: fixed; z-index: 61; left: 0; right: 0; bottom: 0; max-height: 86dvh; overflow-y: auto; overscroll-behavior: contain; padding: 20px 16px calc(20px + env(safe-area-inset-bottom)); border-radius: 22px 22px 0 0; animation: up .24s var(--ease-out); }
    .sheet .who { padding-right: 44px; } .shx { position: absolute; top: 14px; right: 14px; width: 44px; height: 44px; }
    .sheet .chip { min-height: 44px; }
    .picker { left: 8px !important; right: 8px; top: auto !important; bottom: calc(8px + env(safe-area-inset-bottom)); width: auto; height: min(460px, 70dvh); }
  }
  @keyframes up { from { transform: translateY(40%); opacity: 0; } } @keyframes fade { from { opacity: 0; } }
  @media (prefers-reduced-motion: reduce) { .halo, .sheet, .shade { animation: none; } }
  .nm { padding: 0; border: 0; background: none; color: inherit; font: inherit; text-align: left; cursor: pointer; } .nm:hover { color: var(--accent-ink); text-decoration: underline; text-underline-offset: 3px; }
</style>
