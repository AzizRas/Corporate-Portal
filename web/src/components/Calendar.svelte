<script lang="ts" module>
  /** Что было в эти дни (чат): first — самый первый день, у дня может быть фото. */
  export type Marks = { first: string | null; days: { d: string; photo: number | null }[] };
</script>
<script lang="ts">
  // Календарь портала в духе Telegram. Два вида: окно по центру (чат, телефон) и панель у поля даты (field).
  // Нажатие на месяц открывает барабан «месяц — год».
  import { onMount, tick, untrack } from 'svelte';
  import { app } from '../lib/state.svelte';
  import { dtf } from '../lib/dtf';
  import { addDay, addMonth, cells, clamp, daysIn, daysWord, dayTitle, MONTHS, presets, sameDay, WEEK } from '../lib/cal';
  import Icon from './Icon.svelte';

  let { value = '', min = '', max = '', field, pair, load, onpick, onclose }: {
    value?: string; min?: string; max?: string; /** поле, у которого открыт календарь */ field?: HTMLInputElement;
    /** период: два поля «с — по», выбираются в одном календаре; значения календарь пишет через onpick(с, по) */ pair?: { from: HTMLInputElement; to: HTMLInputElement };
    load?: (from: string, to: string) => Promise<Marks>; onpick: (v: string, to?: string) => void; onclose: () => void;
  } = $props();

  const kind = untrack(() => field?.type ?? 'date'), timed = kind === 'datetime-local', monthly = kind === 'month';
  const t = (ru: string, uz: string) => (app.lang === 'uz' ? uz : ru);
  const months = $derived(app.lang === 'uz' ? MONTHS.uz : MONTHS.ru), week = $derived(app.lang === 'uz' ? WEEK.uz : WEEK.ru);
  const today = dtf('en-CA', { timeZone: 'Asia/Tashkent' }).format(new Date());
  // 9999 — технический предел из date-year.ts, для календаря это «без предела»
  const lim = (v: string, tail: string) => (!v || v.startsWith('9999') ? '' : v.length === 7 ? v + tail : v.slice(0, 10));
  let first = $state('');
  const lo = $derived(lim(pair?.from.min ?? field?.min ?? min, '-01') || first), hi = $derived(lim(pair?.to.max ?? field?.max ?? max, '-31'));
  const near = untrack(() => !!field && innerWidth > 600);   // панель у поля; на узком экране — окно

  let raw = $state(untrack(() => field?.value ?? value));
  const picked = $derived(raw.slice(0, 10));
  const start = untrack(() => clamp(raw ? (raw.length === 7 ? `${raw}-01` : raw.slice(0, 10)) : today, lo, hi));
  // период: сначала начало, потом конец; открыли поле «по» при готовом начале — сразу конец
  let a = $state(untrack(() => pair?.from.value ?? '')), b = $state(untrack(() => pair?.to.value ?? '')), over = $state('');
  let step: 'from' | 'to' = $state(untrack(() => (pair && field === pair.to && pair.from.value ? 'to' : 'from')));
  const end = $derived(step === 'to' && over && a && over >= a ? over : b);
  const isOn = (d: string) => (pair ? d === a || (!!end && d === end) : d === picked);
  const sum = $derived(a && end ? `${dayTitle(a, today, app.lang === 'uz')} – ${dayTitle(end, today, app.lang === 'uz')} · ${daysIn(a, end)} ${t(daysWord(daysIn(a, end)), 'kun')}` : step === 'to' && a ? t(`С ${dayTitle(a, today, false)} — выберите конец`, `${dayTitle(a, today, true)}dan — oxirini tanlang`) : t('Выберите начало периода', 'Davr boshini tanlang'));
  const ready = $derived(presets(today).map((p) => ({ ...p, from: clamp(p.from, lo, hi), to: clamp(p.to, lo, hi) })));
  let cur = $state(start), ym = $state(start.slice(0, 7)), wheel = $state(monthly);
  let time = $state(untrack(() => raw.slice(11, 16)) || '09:00');
  const days = $derived(cells(ym));
  /* Месяцы — одна лента недель: при листании она едет, а не подменяется. top — какая неделя (дробно) сейчас у верхнего края;
     каждый кадр проходит долю остатка, поэтому быстрые повторные прокрутки сливаются в одно движение. */
  const weekOf = (d: string) => Math.round((Date.parse(d) / 864e5 + 3) / 7), aim = $derived(weekOf(days[0]));
  let top = $state(untrack(() => aim)), raf = 0;
  const w0 = $derived(Math.min(Math.floor(top), aim)), strip = $derived(Array.from({ length: (Math.max(Math.ceil(top), aim) + 6 - w0) * 7 }, (_, i) => new Date((w0 * 7 - 3 + i) * 864e5).toISOString().slice(0, 10)));
  $effect(() => {
    const to = aim;
    untrack(() => {
      if (matchMedia('(prefers-reduced-motion: reduce)').matches) { top = to; return; }
      if (Math.abs(to - top) > 12) top = to + (to > top ? -6 : 6);   // далёкий месяц: доезжаем только последний экран
      let was = performance.now();
      const step = (now: number) => {
        const left = (to - top) * Math.exp(-Math.max(0, now - was) / 110); was = now;
        top = Math.abs(left) < .01 ? to : to - left;
        if (top !== to) raf = requestAnimationFrame(step);
      };
      if (top !== to) raf = requestAnimationFrame(step);
    });
    return () => cancelAnimationFrame(raf);
  });
  const off = (d: string) => (!!lo && d < lo) || (!!hi && d > hi);
  const canPrev = $derived(!lo || ym > lo.slice(0, 7)), canNext = $derived(!hi || ym < hi.slice(0, 7));

  let marks: Record<string, number | null> = $state({});
  const asked = new Set<string>();
  let loaded: Record<string, boolean> = $state({});
  $effect(() => {
    const m = ym, d = days;
    if (!load || asked.has(m)) return;
    asked.add(m);
    load(d[0], d[41]).then((r) => { if (r.first) first = r.first; for (const x of r.days) marks[x.d] = x.photo; loaded[m] = true; }).catch(() => asked.delete(m));
  });

  function turn(n: number) { if (n < 0 ? !canPrev : !canNext) return; ym = addMonth(ym, n); cur = clamp(sameDay(cur, n), lo, hi); }
  function pick(d: string) {
    if (off(d)) return;
    cur = d; if (d.slice(0, 7) !== ym) ym = d.slice(0, 7);
    if (pair) {
      over = '';
      if (step === 'from' || d < a) { a = d; if (b && (b < d || step === 'to')) b = ''; step = 'to'; onpick(a, b); return; }
      b = d; onpick(a, b); onclose(); return;
    }
    if (timed) { raw = `${d}T${time}`; onpick(raw); return; }
    raw = d; onpick(d); onclose();
  }
  let grid: HTMLElement | undefined = $state();
  function move(d: string) {
    cur = clamp(d, lo, hi);
    if (cur.slice(0, 7) !== ym) ym = cur.slice(0, 7);
    void tick().then(() => grid?.querySelector<HTMLElement>(`[data-d="${cur}"]`)?.focus({ preventScroll: true }));
  }
  function onGrid(e: KeyboardEvent) {
    const to: Record<string, () => string> = { ArrowLeft: () => addDay(cur, -1), ArrowRight: () => addDay(cur, 1), ArrowUp: () => addDay(cur, -7), ArrowDown: () => addDay(cur, 7), PageUp: () => sameDay(cur, -1), PageDown: () => sameDay(cur, 1) };
    const f = to[e.key];
    if (f) { e.preventDefault(); move(f()); }
  }
  let spun = 0;
  function onWheel(e: WheelEvent) {
    e.preventDefault();
    if (Math.abs(e.deltaY) < 8 || e.timeStamp - spun < 220) return;
    spun = e.timeStamp; turn(e.deltaY > 0 ? 1 : -1);
  }
  let ty = 0;
  const onSwipe = (e: TouchEvent) => { const d = e.changedTouches[0].clientY - ty; if (Math.abs(d) > 45) turn(d < 0 ? 1 : -1); };
  const wheelOn = (el: HTMLElement) => { el.addEventListener('wheel', onWheel, { passive: false }); return { destroy: () => el.removeEventListener('wheel', onWheel) }; };

  /* барабан: колонки с прилипанием, выбранное — между линиями */
  const ROW = 48;
  let wm = $state(0), wy = $state(0);
  const y0 = $derived(lo ? Number(lo.slice(0, 4)) : Math.min(Number(today.slice(0, 4)) - 10, Number(ym.slice(0, 4))));
  const y1 = $derived(hi ? Number(hi.slice(0, 4)) : Math.max(Number(today.slice(0, 4)) + 10, Number(ym.slice(0, 4))));
  const years = $derived(Array.from({ length: Math.max(1, y1 - y0 + 1) }, (_, i) => y0 + i));
  const badMonth = (i: number) => { const v = `${years[wy]}-${String(i + 1).padStart(2, '0')}`; return (!!lo && v < lo.slice(0, 7)) || (!!hi && v > hi.slice(0, 7)); };
  const spin = (el: HTMLElement) => { el.scrollTop = (el.dataset.c === 'm' ? wm : wy) * ROW; };
  function openWheel() { wm = Number(ym.slice(5)) - 1; wy = Math.max(0, years.indexOf(Number(ym.slice(0, 4)))); wheel = true; }
  if (monthly) untrack(openWheel);
  function onSpin(e: Event) { const el = e.currentTarget as HTMLElement, i = Math.round(el.scrollTop / ROW); if (el.dataset.c === 'm') wm = Math.min(11, Math.max(0, i)); else wy = Math.min(years.length - 1, Math.max(0, i)); }
  const roll = (el: HTMLElement | null, i: number) => el?.scrollTo({ top: i * ROW, behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
  function spinKey(e: KeyboardEvent) {
    const d = e.key === 'ArrowDown' ? 1 : e.key === 'ArrowUp' ? -1 : 0, el = e.currentTarget as HTMLElement;
    if (d) { e.preventDefault(); roll(el, (el.dataset.c === 'm' ? wm : wy) + d); }
  }
  function show() {
    const v = clamp(`${years[wy]}-${String(wm + 1).padStart(2, '0')}`, lo.slice(0, 7), hi.slice(0, 7));
    if (monthly) { onpick(v); onclose(); return; }
    ym = v; cur = clamp(`${v}-${cur.slice(8)}` > addDay(`${addMonth(v, 1)}-01`, -1) ? `${v}-01` : `${v}-${cur.slice(8)}`, lo, hi); wheel = false;
  }
  function clear() { raw = a = b = ''; onpick('', ''); onclose(); }

  let box: HTMLElement | undefined = $state();
  function place() {
    if (!near || !field || !box) return;
    if (!field.isConnected) { onclose(); return; }
    const r = field.getBoundingClientRect(), w = box.offsetWidth, h = box.offsetHeight;
    const top = r.bottom + 6 + h <= innerHeight - 8 ? r.bottom + 6 : r.top - 6 - h >= 8 ? r.top - 6 - h : Math.max(8, innerHeight - h - 8);
    box.style.left = `${Math.max(8, Math.min(r.left, innerWidth - w - 8))}px`; box.style.top = `${top}px`;
  }
  onMount(() => {
    if (near) { box!.showPopover?.(); place(); }
    else { (box as HTMLDialogElement).showModal(); if (!wheel) grid?.querySelector<HTMLElement>(`[data-d="${cur}"]`)?.focus({ preventScroll: true }); }
    let eat = false;
    // календарь — верхний слой: Esc и нажатие мимо закрывают только его, а не окно под ним
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { e.preventDefault(); e.stopImmediatePropagation(); if (wheel && !monthly) wheel = false; else onclose(); }
      else if (near && (e.key === 'Tab' || e.key === 'Enter') && e.target === field) onclose();
    };
    const down = (e: Event) => {
      const el = e.target as HTMLElement;
      if (e.type === 'pointerdown') {
        eat = false;
        if (near ? box!.contains(el) || el === field : el !== box) return;
        eat = !near || el.matches('.modal-back, dialog'); onclose();
      }
      if (eat) { e.stopPropagation(); e.preventDefault(); }
    };
    const typed = () => { raw = field!.value; if (pair) { a = pair.from.value; b = pair.to.value; } const d = raw.length === 7 ? `${raw}-01` : raw.slice(0, 10); if (d && d >= '1900') { cur = clamp(d, lo, hi); ym = cur.slice(0, 7); } if (raw.length > 11) time = raw.slice(11, 16); };
    addEventListener('keydown', key, true); addEventListener('pointerdown', down, true); addEventListener('mousedown', down, true);
    addEventListener('scroll', place, true); addEventListener('resize', place); addEventListener('hashchange', onclose);
    if (near) field!.addEventListener('input', typed);
    return () => {
      removeEventListener('keydown', key, true); removeEventListener('pointerdown', down, true); setTimeout(() => removeEventListener('mousedown', down, true), 0);
      removeEventListener('scroll', place, true); removeEventListener('resize', place); removeEventListener('hashchange', onclose);
      field?.removeEventListener('input', typed);
    };
  });
</script>

{#snippet body()}
  {#if wheel}
    <div class="cal-wheel" style:--row="{ROW}px">
      <div class="cal-col" role="listbox" tabindex="0" aria-label={t('Месяц', 'Oy')} data-c="m" use:spin onscroll={onSpin} onkeydown={spinKey}>
        {#each months as m, i (m)}<button type="button" role="option" tabindex="-1" aria-selected={wm === i} class:bad={badMonth(i)} onclick={(e) => roll(e.currentTarget.parentElement, i)}>{m}</button>{/each}
      </div>
      <div class="cal-col" role="listbox" tabindex="0" aria-label={t('Год', 'Yil')} data-c="y" use:spin onscroll={onSpin} onkeydown={spinKey}>
        {#each years as y, i (y)}<button type="button" role="option" tabindex="-1" aria-selected={wy === i} onclick={(e) => roll(e.currentTarget.parentElement, i)}>{y}</button>{/each}
      </div>
    </div>
    <div class="cal-foot"><span></span>
      <button type="button" onclick={() => (monthly ? onclose() : (wheel = false))}>{t('Отмена', 'Bekor qilish')}</button>
      <button type="button" onclick={show}>{monthly ? t('Выбрать', 'Tanlash') : t('Показать', 'Ko‘rsatish')}</button></div>
  {:else}
    <div class="cal-head">
      <button type="button" class="cal-ym" onclick={openWheel} aria-label="{months[Number(ym.slice(5)) - 1]} {ym.slice(0, 4)}, {t('выбрать месяц и год', 'oy va yilni tanlash')}"><i aria-hidden="true"></i><span aria-live="polite">{months[Number(ym.slice(5)) - 1]} {ym.slice(0, 4)}</span></button>
      <button type="button" class="cal-ar up" disabled={!canPrev} aria-label={t('Предыдущий месяц', 'Oldingi oy')} onclick={() => turn(-1)}><Icon name="chev" inline /></button>
      <button type="button" class="cal-ar" disabled={!canNext} aria-label={t('Следующий месяц', 'Keyingi oy')} onclick={() => turn(1)}><Icon name="chev" inline /></button>
    </div>
    <div class="cal-week" aria-hidden="true">{#each week as w (w)}<span>{w}</span>{/each}</div>
      <!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
      <div class="cal-view" onpointerleave={() => (over = '')} role="group" aria-label="{months[Number(ym.slice(5)) - 1]} {ym.slice(0, 4)}" bind:this={grid} onkeydown={onGrid} use:wheelOn ontouchstart={(e) => (ty = e.touches[0].clientY)} ontouchend={onSwipe}>
      <div class="cal-grid" class:rng={!!pair && !!a && !!end && end > a} style:--at={top - w0}>
        {#each strip as d (d)}{@const p = marks[d]}
          <button type="button" data-d={d} tabindex={d === cur ? 0 : -1} disabled={off(d)} class:out={d.slice(0, 7) !== ym} class:none={!!load && loaded[ym] && d >= days[0] && d <= days[41] && !(d in marks)} class:now={d === today} class:on={isOn(d)} class:in={!!pair && !!end && d >= a && d <= end} class:a={d === a} class:b={d === end} onpointerenter={(e) => { if (pair && e.pointerType === 'mouse') over = d; }} class:pic={!!p}
            aria-pressed={isOn(d)} aria-current={d === today ? 'date' : undefined} aria-label="{Number(d.slice(8))} {months[Number(d.slice(5, 7)) - 1]} {d.slice(0, 4)}" onclick={() => pick(d)}>
            {#if p}<img src="/api/chat/file/{p}?s=s" alt="" loading="lazy" decoding="async" />{/if}<span>{Number(d.slice(8))}</span></button>
        {/each}
      </div></div>
    {#if timed}<label class="cal-time">{t('Время', 'Vaqt')}<input type="time" bind:value={time} oninput={() => { if (time && raw) { raw = `${picked}T${time}`; onpick(raw); } }} /></label>{/if}
    {#if pair}
      {#if field?.dataset.past != null}<div class="cal-pre">{#each ready as p (p.ru)}<button type="button" class:on={p.from === a && p.to === b} onclick={() => { a = p.from; b = p.to; onpick(a, b); onclose(); }}>{t(p.ru, p.uz)}</button>{/each}</div>{/if}
      <p class="cal-sum" aria-live="polite">{sum}</p>
    {/if}
    <div class="cal-foot">
      {#if !pair}<button type="button" disabled={off(today)} onclick={() => { if (load) move(today); else pick(today); }}>{t('Сегодня', 'Bugun')}</button>{/if}<span></span>
      {#if field && (raw || a || b) && !field.required}<button type="button" onclick={clear}>{t('Очистить', 'Tozalash')}</button>{/if}
      <button type="button" onclick={onclose}>{timed || pair ? t('Готово', 'Tayyor') : t('Закрыть', 'Yopish')}</button>
    </div>
  {/if}
{/snippet}

<!-- svelte-ignore a11y_no_static_element_interactions -->
{#if near}<div class="cal near" popover="manual" role="dialog" aria-label={t('Календарь', 'Kalendar')} tabindex="-1" bind:this={box} onmousedown={(e) => { if (!(e.target as HTMLElement).closest('input')) e.preventDefault(); }}>{@render body()}</div>
{:else}<dialog class="cal" aria-label={t('Календарь', 'Kalendar')} bind:this={box} oncancel={(e) => { e.preventDefault(); onclose(); }}><div class="cal-in">{@render body()}</div></dialog>{/if}

<style>
  .cal { --c: 44px; --g: 8px; box-sizing: border-box; border: 1px solid var(--border); border-radius: 18px; background: var(--card); color: var(--text); box-shadow: 0 24px 60px rgba(0, 0, 0, .35); overflow: hidden; font-weight: 400; text-align: center; letter-spacing: normal; }
  .cal:not(.near) { width: min(420px, calc(100vw - 24px)); margin: auto; padding: 0; } .cal-in { padding: 20px 22px 14px; }
  .cal:not(.near)::backdrop { background: rgba(4, 6, 14, .6); }
  .cal.near { --c: 38px; --g: 3px; position: fixed; inset: auto; z-index: 1000; margin: 0; width: 332px; padding: 14px 16px 10px; animation: cal-pop var(--dur-2) var(--ease-out); }
  .cal button { border: 0; background: none; color: inherit; font: inherit; cursor: pointer; }
  .cal button:focus-visible, .cal-col:focus-visible { outline: 2px solid var(--accent); outline-offset: 1px; }
  .cal-head { display: flex; align-items: center; gap: 6px; }
  .cal .cal-ym { display: flex; align-items: center; gap: 10px; margin-right: auto; padding: 6px 10px 6px 6px; border-radius: 10px; font-size: 18px; font-weight: 700; }
  .cal .cal-ym:hover, .cal .cal-ar:not(:disabled):hover { background: var(--card-2); }
  .cal-ym i { width: 0; height: 0; border: 4px solid transparent; border-left: 6px solid var(--muted); border-right: 0; }
  .cal .cal-ar { display: grid; place-items: center; width: 40px; height: 40px; padding: 0; border-radius: 50%; font-size: 22px; }
  .cal-ar > :global(svg) { rotate: 90deg; } .cal-ar.up > :global(svg) { rotate: -90deg; }
  .cal .cal-ar:disabled { opacity: .35; cursor: default; }
  .cal-week, .cal-grid { display: grid; grid-template-columns: repeat(7, 1fr); justify-items: center; }
  .cal-week { padding: 8px 0 10px; color: var(--muted); font-size: 13.5px; }
  /* окно на шесть недель; поля — чтобы не срезались рамка фокуса и полоса периода */
  .cal-view { height: calc(var(--c) * 6 + var(--g) * 5); margin: -4px -8px; padding: 4px 8px; overflow: hidden; overflow: clip; touch-action: none; }
  .cal-grid { gap: var(--g) 0; transform: translateY(calc((var(--c) + var(--g)) * -1 * var(--at))); }
  .cal .cal-grid button { position: relative; display: grid; place-items: center; width: var(--c); height: var(--c); padding: 0; border-radius: 50%; font-size: 15.5px; font-variant-numeric: tabular-nums; transition: color var(--dur-2); }
  .cal .cal-grid button:not(:disabled):hover { background: var(--card-2); }
  .cal .cal-grid :is(.out, .none) { color: var(--muted); }
  .cal .cal-grid button:disabled { color: var(--muted); opacity: .45; cursor: default; }
  .cal .cal-grid .now { box-shadow: inset 0 0 0 2px var(--accent); font-weight: 700; }
  .cal .cal-grid .on, .cal .cal-grid .on:not(:disabled):hover { background: var(--accent); color: var(--grad-ink); font-weight: 700; }
  /* полоса периода: непрозрачная и под кругами, поэтому стыки соседних дней не видны */
  .cal-grid { isolation: isolate; }
  .cal-grid.rng .in::before { content: ''; position: absolute; z-index: -1; inset: 2px -6px; background: color-mix(in srgb, var(--accent) 18%, var(--card)); }
  .cal-grid.rng .a::before { left: 50%; } .cal-grid.rng .b::before { right: 50%; }
  .cal-grid.rng .in:nth-child(7n + 1):not(.a)::before { left: 0; border-radius: 99px 0 0 99px; } .cal-grid.rng .in:nth-child(7n):not(.b)::before { right: 0; border-radius: 0 99px 99px 0; }
  .cal-pre { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 12px; }
  .cal .cal-pre button { padding: 6px 11px; border-radius: 99px; background: var(--card-2); font-size: 13px; font-weight: 600; } .cal .cal-pre button:hover, .cal .cal-pre .on { background: var(--accent); color: var(--grad-ink); }
  .cal-sum { margin: 10px 0 0; color: var(--muted); font-size: 13.5px; font-weight: 600; text-align: left; }
  .cal .cal-grid .pic { color: #fff; font-weight: 700; }
  .cal-grid img { position: absolute; inset: 0; width: 100%; height: 100%; border-radius: 50%; object-fit: cover; filter: brightness(.6); }
  .cal-grid :is(.now, .on) img { inset: 3px; width: calc(100% - 6px); height: calc(100% - 6px); }
  .cal-grid span { position: relative; } .cal-grid .pic span { text-shadow: 0 1px 3px rgba(0, 0, 0, .8); }
  .cal-time { display: flex; align-items: center; justify-content: space-between; gap: 12px; margin-top: 10px; padding-top: 10px; border-top: 1px solid var(--border); font-size: 14px; font-weight: 600; }
  .cal-time input { width: 130px; padding: 8px 12px; }
  .cal-foot { display: flex; align-items: center; gap: 4px; margin-top: 12px; } .cal-foot span { flex: 1; }
  .cal .cal-foot button { padding: 8px 10px; border-radius: 10px; color: var(--accent-ink, var(--accent)); font-size: 14.5px; font-weight: 700; }
  .cal .cal-foot button:not(:disabled):hover { background: color-mix(in srgb, var(--accent) 12%, transparent); } .cal .cal-foot button:disabled { opacity: .4; cursor: default; }
  .cal-wheel { position: relative; display: flex; gap: 12px; height: calc(var(--row) * 5); }
  .cal-wheel::before { content: ''; position: absolute; left: 0; right: 0; top: calc(var(--row) * 2); height: var(--row); box-sizing: border-box; border-block: 2px solid var(--accent); pointer-events: none; }
  .cal-col { flex: 1; overflow-y: auto; overscroll-behavior: contain; scroll-snap-type: y mandatory; scrollbar-width: none; padding: calc(var(--row) * 2) 0; box-sizing: border-box; border-radius: 10px; mask-image: linear-gradient(transparent, #000 38%, #000 62%, transparent); }
  .cal-col::-webkit-scrollbar { display: none; }
  .cal .cal-col button { display: block; width: 100%; height: var(--row); padding: 0; scroll-snap-align: center; color: var(--muted); font-size: 16px; transition: color var(--dur-1), scale var(--dur-1); }
  .cal .cal-col [aria-selected='true'] { color: var(--text); font-weight: 700; scale: 1.06; } .cal .cal-col .bad { opacity: .35; }
  @keyframes cal-pop { from { opacity: 0; transform: translateY(-6px) scale(.98); } }
  @media (max-width: 400px) { .cal:not(.near) { --c: 40px; } .cal-in { padding: 16px 12px 10px; } }
  @media (prefers-reduced-motion: reduce) { .cal.near { animation: none; } }
</style>
