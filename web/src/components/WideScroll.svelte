<script lang="ts">
  // Широкая таблица для работы мышью: полоса прокрутки всегда видна у низа экрана, по краям — ‹ ›.
  // Щелчок по стрелке — к следующим столбцам; навести и подержать — таблица едет сама, пока указатель на стрелке. С клавиатуры — ← →.
  import type { Snippet } from 'svelte';
  import { app } from '../lib/state.svelte';
  import Icon from './Icon.svelte';
  import { autoSpeed, stepTarget } from '../lib/wide-scroll';

  /** class — классы прокручиваемой области; head — строка, по ячейкам которой шагают стрелки (у сеток без <table> — своя). full — таблица занимает всю высоту родителя (вид «на весь экран»): стрелки клавиатуры работают без щелчка по ней. */
  let { label, class: cls = '', head = 'thead tr:last-child', full = false, children }: { label?: string; class?: string; head?: string; full?: boolean; children: Snippet } = $props();
  const WAIT = 300;
  let root: HTMLElement, box: HTMLElement, bar: HTMLElement;
  let max = $state(0), left = $state(0), pinned = $state(0), tail = $state(0), gutter = $state(0), low = $state(false), flat = $state(true);
  const tx = (ru: string, uz: string) => (app.lang === 'uz' ? uz : ru);

  const heads = () => [...(box.querySelector(head)?.children ?? [])] as HTMLElement[];
  function measure() {
    // раскрытая таблица (overflow: visible) прокручивается вместе со страницей
    max = getComputedStyle(box).overflowX === 'visible' ? 0 : box.scrollWidth - box.clientWidth;
    gutter = box.offsetWidth - box.clientWidth; low = box.clientHeight < 150; flat = box.scrollHeight <= box.clientHeight + 1;
    // закреплённые столбцы слева и справа: стрелки встают рядом с ними, а не поверх
    const hs = heads(), held = (c: HTMLElement | undefined, side: 'left' | 'right') => { const st = c && getComputedStyle(c); return st && st.position === 'sticky' && st[side] === '0px' ? c.offsetWidth : 0; };
    pinned = held(hs[0], 'left'); tail = hs.length > 1 ? held(hs[hs.length - 1], 'right') : 0;
    follow();
  }
  // полоса и таблица ведут друг друга; своё же эхо пропускаем, иначе оно обрывало бы плавную прокрутку
  let echo = -1;
  function follow() { left = box.scrollLeft; if (bar && Math.abs(bar.scrollLeft - left) > 1) { bar.scrollLeft = left; echo = bar.scrollLeft; } }
  function lead() { if (Math.abs(bar.scrollLeft - echo) < 1) return; echo = -1; box.scrollLeft = bar.scrollLeft; }

  function step(dir: 1 | -1) {
    const zero = box.getBoundingClientRect().left + box.clientLeft - box.scrollLeft;
    const cols = heads().slice(pinned ? 1 : 0, tail ? -1 : undefined).map((c): [number, number] => { const r = c.getBoundingClientRect(); return [r.left - zero, r.right - zero]; });
    const to = stepTarget(cols, { left: box.scrollLeft, view: box.clientWidth - tail, pinned, max }, dir);
    box.scrollTo({ left: to, behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
  }

  let timer: ReturnType<typeof setTimeout> | undefined, frame = 0, going = false;
  function stop() { clearTimeout(timer); cancelAnimationFrame(frame); going = false; }
  function hover(e: PointerEvent, dir: 1 | -1) {
    if (e.pointerType !== 'mouse') return;
    stop();
    timer = setTimeout(() => {
      going = true;
      let at = box.scrollLeft, prev = performance.now(); const start = prev;
      const run = (now: number) => {
        at += dir * autoSpeed(now - start) * Math.min(Math.max(now - prev, 0), 50) / 1000; prev = now;
        box.scrollLeft = at;
        if (dir > 0 ? at >= max : at <= 0) return stop();
        frame = requestAnimationFrame(run);
      };
      frame = requestAnimationFrame(run);
    }, WAIT);
  }
  // щелчок по едущей таблице останавливает её; снова поедет, когда указатель вернётся на стрелку
  function click(dir: 1 | -1) { const was = going; stop(); if (!was) step(dir); }

  function key(e: KeyboardEvent) {
    if ((e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') || e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey || max <= 1) return;
    const at = e.target as HTMLElement;
    if (at.closest?.('input, select, textarea, [contenteditable="true"]')) return;
    if (!box.contains(at) && !(full && (at === document.body || root.parentElement?.contains(at)))) return;
    if (document.querySelector('dialog[open], [aria-modal="true"], .modal-back')) return;
    e.preventDefault();
    const dir = e.key === 'ArrowRight' ? 1 : -1;
    if (e.repeat) box.scrollLeft += dir * 60; else step(dir);
  }

  $effect(() => {
    const ro = new ResizeObserver(measure);
    ro.observe(box); if (box.firstElementChild) ro.observe(box.firstElementChild);
    return () => { stop(); ro.disconnect(); };
  });
</script>

<svelte:window onkeydown={key} onblur={stop} />
{#snippet arrow(dir: 1 | -1, on: boolean, name: string)}
  <div class="rail" class:next={dir > 0} class:on style:left={dir < 0 ? `${pinned}px` : undefined} style:right={dir > 0 ? `${gutter + tail}px` : undefined}>
    <button type="button" tabindex="-1" aria-label={name} title={name} onpointerenter={(e) => hover(e, dir)} onpointerleave={stop} onclick={() => click(dir)}><Icon name="chev" inline /></button>
  </div>
{/snippet}
<div class="ws" class:full class:low class:flat bind:this={root}>
  <!-- svelte-ignore a11y_no_noninteractive_tabindex -->
  <div class="scroll-x ws-box {cls}" role={max > 1 ? 'region' : undefined} aria-label={max > 1 ? label ?? tx('Таблица', 'Jadval') : undefined} tabindex={max > 1 ? 0 : undefined} bind:this={box} onscroll={follow}>{@render children()}</div>
  {@render arrow(-1, left > 1, tx('Предыдущие столбцы', 'Oldingi ustunlar'))}
  {@render arrow(1, left < max - 1, tx('Следующие столбцы', 'Keyingi ustunlar'))}
  <div class="bar" class:off={max <= 1} style:margin-right="{gutter}px" aria-hidden="true" bind:this={bar} onscroll={lead}><i style:width="calc(100% + {max}px)"></i></div>
</div>

<style>
  .ws { position: relative; min-width: 0; }
  .ws-box:focus-visible { outline: 2px solid var(--accent); outline-offset: -2px; }
  .rail, .bar { display: none; }
  /* телефон и планшет листают пальцем — там всё как было */
  @media (min-width: 881px) and (any-pointer: fine) {
    .rail { display: block; position: absolute; top: 0; bottom: 14px; width: 44px; z-index: 5; pointer-events: none; opacity: 0; visibility: hidden; transition: opacity .15s, visibility .15s; background: linear-gradient(to right, color-mix(in srgb, var(--text) 14%, transparent), transparent 10px); }
    .rail.next { background: linear-gradient(to left, color-mix(in srgb, var(--card) 85%, transparent), transparent); }
    .rail.on { opacity: 1; visibility: visible; }
    .rail button { position: sticky; top: calc(50vh - 28px); display: grid; place-items: center; width: 36px; height: 56px; margin: 48px 4px 8px; padding: 0; font-size: 20px; border: 1px solid var(--border); border-radius: 12px; background: var(--card-2); color: var(--text); cursor: pointer; pointer-events: auto; box-shadow: 0 4px 14px rgba(0, 0, 0, .25); }
    .low .rail button { height: 36px; margin-block: 4px; }
    .rail:not(.next) button { transform: scaleX(-1); }
    .rail button:hover { background: var(--accent); color: var(--grad-ink); }
    .bar { display: block; position: sticky; bottom: 0; z-index: 6; height: 14px; overflow-x: scroll; overflow-y: hidden; background: var(--card); }
    .bar.off { display: none; }
    .bar i { display: block; height: 1px; }
    .full { flex: 1; min-height: 0; display: flex; flex-direction: column; }
    .full .ws-box.ws-box { flex: 1; min-height: 0; max-height: none; }
    /* Firefox не умеет прятать одну из двух полос: убираем родную там, где вертикальной нет */
    @supports not selector(::-webkit-scrollbar) { .flat .ws-box { scrollbar-width: none; } }
    .bar::-webkit-scrollbar { height: 14px; }
    .ws-box::-webkit-scrollbar { width: 12px; height: 0; }
    .bar::-webkit-scrollbar-button, .ws-box::-webkit-scrollbar-button { display: none; width: 0; height: 0; }
    .bar::-webkit-scrollbar-track, .ws-box::-webkit-scrollbar-track { background: color-mix(in srgb, var(--text) 7%, transparent); border-radius: 7px; }
    .bar::-webkit-scrollbar-thumb, .ws-box::-webkit-scrollbar-thumb { background: color-mix(in srgb, var(--text) 38%, transparent); background-clip: padding-box; border: 2px solid transparent; border-radius: 7px; }
    .bar::-webkit-scrollbar-thumb:hover, .ws-box::-webkit-scrollbar-thumb:hover { background-color: color-mix(in srgb, var(--text) 60%, transparent); }
  }
</style>
