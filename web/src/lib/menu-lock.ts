// Пока открыто меню, всё за ним неподвижно, как в Telegram: колесо, тачпад, палец и клавиши прокрутки не двигают страницу,
// длинное меню прокручивается само и дальше прокрутку не передаёт. Ставится рядом с fitMenu: use:menuLock={() => (menu = null)}.
// С обработчиком закрытия щелчок мимо меню только закрывает его и не нажимает то, что под ним;
// без обработчика щелчки не трогаем (у меню своя подложка).
// Обработчик получает щелчок, которым меню закрыли: кнопка, открывшая меню наведением, может сразу выполнить своё действие.
type Close = ((e?: MouseEvent) => void) | undefined;
const open = new Map<HTMLElement, Close>();
const queued = new Set<() => void>();
let touchY = 0;

/** Выполнить сразу или, если открыто меню, после его закрытия (одну и ту же функцию — один раз). */
export function afterMenus(fn: () => void) { if (open.size) queued.add(fn); else fn(); }

const menuOf = (t: EventTarget | null) => { for (const m of open.keys()) if (t instanceof Node && m.contains(t)) return m; return null; };
const stop = (e: Event) => { if (e.cancelable) e.preventDefault(); e.stopPropagation(); };

function canScroll(t: EventTarget | null, dy: number) {
  const menu = menuOf(t);
  if (!menu) return false;
  for (let el = t instanceof Element ? t : (t as Node).parentElement; el; el = el.parentElement) {
    if (el.scrollHeight > el.clientHeight && /(auto|scroll)/.test(getComputedStyle(el).overflowY)
      && (dy < 0 ? el.scrollTop > 0 : el.scrollTop + el.clientHeight < el.scrollHeight - 1)) return true;
    if (el === menu) return false;
  }
  return false;
}
function onWheel(e: WheelEvent) {
  if (e.ctrlKey) return;   // масштаб страницы
  if (!e.deltaY || !canScroll(e.target, e.deltaY)) stop(e);
}
function onTouchStart(e: TouchEvent) { touchY = e.touches[0].clientY; }
function onTouchMove(e: TouchEvent) {
  if (e.touches.length > 1) return;
  const y = e.touches[0].clientY, dy = touchY - y;
  touchY = y;
  if (dy ? !canScroll(e.target, dy) : !menuOf(e.target)) stop(e);
}
const KEYS: Record<string, number> = { PageUp: -1, PageDown: 1, Home: -1, End: 1, ArrowUp: -1, ArrowDown: 1, ' ': 1 };
function onKey(e: KeyboardEvent) {
  const dir = KEYS[e.key], t = e.target as HTMLElement | null;
  if (!dir || (e.key === ' ' && t?.closest?.('button,a,summary'))) return;
  // в поле ввода стрелки, пробел, Home и End — это текст; PageUp/PageDown прокрутили бы переписку
  if (t?.closest?.('input,textarea,select,[contenteditable="true"]') && !e.key.startsWith('Page')) return;
  if (!canScroll(t, dir) && e.cancelable) e.preventDefault();   // только прокрутка: свои обработчики клавиш у меню работают
}
const closers = () => [...open.values()].filter((c) => !!c);
function onPress(e: MouseEvent) {
  if (!closers().length || menuOf(e.target)) return;
  // нажатие на полосу прокрутки щелчка не даёт — закрываем сразу
  const t = e.target;
  if (e.type === 'mousedown' && t instanceof HTMLElement && t.clientWidth && e.offsetX >= t.clientWidth && t.scrollHeight > t.clientHeight) closeAll();
  if (e.type === 'mousedown') stop(e); else e.stopPropagation();
}
function onClick(e: MouseEvent) {
  if (!closers().length || menuOf(e.target)) return;
  stop(e); closeAll(e);
}
// правая кнопка мимо меню: старое закрывается, а новое, если оно там есть, откроет сам элемент
function onContext(e: MouseEvent) { if (!menuOf(e.target)) closeAll(); }
function closeAll(e?: MouseEvent) { for (const c of closers()) c!(e); }

const EVENTS: [string, (e: any) => void][] = [['wheel', onWheel], ['touchstart', onTouchStart], ['touchmove', onTouchMove], ['keydown', onKey],
  ['pointerdown', onPress], ['mousedown', onPress], ['click', onClick], ['contextmenu', onContext]];
const OPTS = { capture: true, passive: false };

export function menuLock(el: HTMLElement, close?: Close) {
  if (!open.size) for (const [n, f] of EVENTS) window.addEventListener(n, f, OPTS);
  open.set(el, close);
  return {
    update(c?: Close) { open.set(el, c); },
    destroy() {
      open.delete(el);
      if (open.size) return;
      for (const [n, f] of EVENTS) window.removeEventListener(n, f, OPTS);
      const fns = [...queued]; queued.clear(); for (const fn of fns) fn();
    },
  };
}
