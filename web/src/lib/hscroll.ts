import { reduced } from './motion';
// Горизонтальная лента (вкладки, аватары): колесо мыши плавно листает вбок, можно тянуть мышью — после броска лента едет по инерции.
// После перетаскивания щелчок по кнопке под курсором гасится, чтобы не переключить вкладку случайно.
const WHEEL = 90, FLING = 325;   // за сколько мс затухает ход: от колеса и после броска
export function hscroll(el: HTMLElement) {
  const max = () => el.scrollWidth - el.clientWidth;
  // Доезд: каждый кадр проходим долю оставшегося пути — одинаково на 60 и 144 Гц
  let raf = 0, pos = 0, to = 0, tau = WHEEL, last = 0;
  const stop = () => { cancelAnimationFrame(raf); raf = 0; };
  const step = (now: number) => {
    // ленту подвинул кто-то ещё (стрелка, scrollIntoView) или она стала короче — не спорим
    if (Math.abs(el.scrollLeft - pos) > 2) { raf = 0; return; }
    pos += (to - pos) * (1 - Math.exp(-Math.max(0, now - last) / tau)); last = now;
    if (Math.abs(to - pos) < 0.5) { el.scrollLeft = to; raf = 0; return; }
    el.scrollLeft = pos; raf = requestAnimationFrame(step);
  };
  const glide = (target: number, t: number) => {
    to = Math.max(0, Math.min(max(), target)); tau = t;
    if (reduced()) { stop(); el.scrollLeft = to; return; }
    if (!raf) { pos = el.scrollLeft; last = performance.now(); raf = requestAnimationFrame(step); }
  };
  const wheel = (e: WheelEvent) => {
    if (e.ctrlKey || max() <= 0) return;
    const raw = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY;
    if (!raw) return;
    e.preventDefault();
    if (drag) return;
    const d = e.deltaMode === 1 ? raw * 32 : e.deltaMode === 2 ? raw * el.clientWidth : raw;
    // тачпад сам шлёт мелкие плавные шаги — сглаживание их только задержит
    if (!raf && e.deltaMode === 0 && Math.abs(d) < 40) { el.scrollLeft += d; return; }
    const same = raf && Math.sign(to - pos) === Math.sign(d);
    glide((same ? to : el.scrollLeft) + d, WHEEL);
  };
  let drag: { x: number; left: number; moved: boolean; trail: { x: number; t: number }[] } | null = null, swallow = false;
  const move = (e: PointerEvent) => {
    if (!drag) return;
    if (!(e.buttons & 1)) { up(); return; }   // кнопку отпустили за пределами окна
    const dx = e.clientX - drag.x;
    if (!drag.moved && Math.abs(dx) > 4) { drag.moved = true; drag.x = e.clientX; drag.left = el.scrollLeft; return; }   // без рывка на порог
    if (!drag.moved) return;
    el.scrollLeft = drag.left - dx;
    drag.trail.push({ x: e.clientX, t: e.timeStamp });
    while (drag.trail.length > 2 && e.timeStamp - drag.trail[0].t > 80) drag.trail.shift();
  };
  const up = (e?: PointerEvent) => {
    const d = drag;
    drag = null;
    window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up); window.removeEventListener('pointercancel', up);
    if (!d?.moved) return;
    swallow = true; setTimeout(() => (swallow = false), 0);
    const a = d.trail[0], b = d.trail[d.trail.length - 1];
    if (e?.type !== 'pointerup' || !a || b.t - a.t < 5 || e.timeStamp - b.t > 60) return;   // придержал перед тем, как отпустить, — без броска
    const v = (a.x - b.x) / (b.t - a.t);
    if (Math.abs(v) > 0.1 && !reduced()) glide(el.scrollLeft + v * FLING, FLING);
  };
  const down = (e: PointerEvent) => {
    stop();
    if (e.pointerType !== 'mouse' || e.button !== 0 || max() <= 0) return;
    drag = { x: e.clientX, left: el.scrollLeft, moved: false, trail: [] };
    window.addEventListener('pointermove', move); window.addEventListener('pointerup', up); window.addEventListener('pointercancel', up);
  };
  const click = (e: MouseEvent) => { if (swallow) { swallow = false; e.preventDefault(); e.stopPropagation(); } };
  const nodrag = (e: DragEvent) => e.preventDefault();
  el.addEventListener('wheel', wheel, { passive: false });
  el.addEventListener('pointerdown', down);
  el.addEventListener('click', click, true);
  el.addEventListener('dragstart', nodrag);
  return { destroy: () => { stop(); up(); el.removeEventListener('wheel', wheel); el.removeEventListener('pointerdown', down); el.removeEventListener('click', click, true); el.removeEventListener('dragstart', nodrag); } };
}
