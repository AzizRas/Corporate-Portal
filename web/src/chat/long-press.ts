// Долгое нажатие на телефоне открывает меню сообщения. iOS событие contextmenu не шлёт, Android шлёт, но заодно выделяет слово, —
// поэтому считаем время сами и посылаем обычный contextmenu: дальше работает то же меню, что и по правой кнопке.
const HOLD = 420, MOVE = 10;

export function longPress(rows: string, skip: string): () => void {
  let timer: ReturnType<typeof setTimeout> | undefined, row: HTMLElement | null = null, x = 0, y = 0, firedAt = -1e9, fired = false;
  const stop = () => { clearTimeout(timer); row?.classList.remove('pressing'); row = null; };
  const start = (e: TouchEvent) => {
    stop(); fired = false;
    const t = e.target as HTMLElement | null;
    if (e.touches.length !== 1 || !t?.closest) return;
    row = t.closest<HTMLElement>(rows);
    if (!row || t.closest(skip)) { row = null; return; }
    x = e.touches[0].clientX; y = e.touches[0].clientY;
    row.classList.add('pressing');
    timer = setTimeout(() => {
      stop(); fired = true; firedAt = performance.now();
      navigator.vibrate?.(12);
      t.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: x, clientY: y }));
    }, HOLD);
  };
  const move = (e: TouchEvent) => { if (row && Math.hypot(e.touches[0].clientX - x, e.touches[0].clientY - y) > MOVE) stop(); };
  // палец отпустили после меню: щелчок закрыл бы его или открыл фото под пальцем
  const end = (e: TouchEvent) => { stop(); if (fired) { fired = false; firedAt = performance.now(); if (e.cancelable) e.preventDefault(); } };
  // «родной» contextmenu Android приходит следом за нашим — второй раз меню не открываем
  const native = (e: MouseEvent) => { if (e.isTrusted && (fired || performance.now() - firedAt < 700)) { e.preventDefault(); e.stopImmediatePropagation(); } };
  const opt = { capture: true, passive: true } as const;
  document.addEventListener('touchstart', start, opt); document.addEventListener('touchmove', move, opt);
  document.addEventListener('touchend', end, { capture: true, passive: false }); document.addEventListener('touchcancel', stop, opt);
  window.addEventListener('contextmenu', native, true);
  return () => {
    stop();
    document.removeEventListener('touchstart', start, opt); document.removeEventListener('touchmove', move, opt);
    document.removeEventListener('touchend', end, true); document.removeEventListener('touchcancel', stop, opt);
    window.removeEventListener('contextmenu', native, true);
  };
}
