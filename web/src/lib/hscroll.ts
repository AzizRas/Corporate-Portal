// Горизонтальная лента (вкладки, аватары): колесо мыши листает вбок, можно тянуть мышью.
// После перетаскивания щелчок по кнопке под курсором гасится, чтобы не переключить вкладку случайно.
export function hscroll(el: HTMLElement) {
  const wheel = (e: WheelEvent) => {
    if (el.scrollWidth <= el.clientWidth) return;
    const d = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY;
    if (!d) return;
    e.preventDefault(); el.scrollLeft += d;
  };
  let drag: { x: number; left: number; moved: boolean } | null = null, swallow = false;
  const move = (e: PointerEvent) => {
    if (!drag) return;
    const dx = e.clientX - drag.x;
    if (Math.abs(dx) > 4) drag.moved = true;
    if (drag.moved) el.scrollLeft = drag.left - dx;
  };
  const up = () => {
    if (drag?.moved) { swallow = true; setTimeout(() => (swallow = false), 0); }
    drag = null; window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up);
  };
  const down = (e: PointerEvent) => {
    if (e.pointerType !== 'mouse' || e.button !== 0 || el.scrollWidth <= el.clientWidth) return;
    drag = { x: e.clientX, left: el.scrollLeft, moved: false };
    window.addEventListener('pointermove', move); window.addEventListener('pointerup', up);
  };
  const click = (e: MouseEvent) => { if (swallow) { swallow = false; e.preventDefault(); e.stopPropagation(); } };
  const nodrag = (e: DragEvent) => e.preventDefault();
  el.addEventListener('wheel', wheel, { passive: false });
  el.addEventListener('pointerdown', down);
  el.addEventListener('click', click, true);
  el.addEventListener('dragstart', nodrag);
  return { destroy: () => { up(); el.removeEventListener('wheel', wheel); el.removeEventListener('pointerdown', down); el.removeEventListener('click', click, true); el.removeEventListener('dragstart', nodrag); } };
}
