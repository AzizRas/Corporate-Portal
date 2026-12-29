// Esc закрывает верхнее окно или панель: use:esc={() => (open = false)} на самом окне.
// Окна складываются в стопку: одно нажатие закрывает одно, последнее открытое.
// Своего onkeydown с Escape у окна быть не должно: такие обработчики не знают друг о друге и закрывают всё сразу.
type Item = { node: HTMLElement; close: () => void; below: Set<Element> };
const stack: Item[] = [];
const OVER = 'dialog[open], [popover]:popover-open, [aria-modal="true"], [role="menu"], .modal-back, .sr-box, .np-pop';
const overlays = () => [...document.querySelectorAll(OVER)];
// окно, которое доигрывает анимацию закрытия, Svelte помечает inert — оно уже не в счёт
const leaving = (n: Element) => !!n.closest('[inert]');

function onKey(e: KeyboardEvent) {
  if (e.key !== 'Escape' || e.defaultPrevented || e.isComposing) return;
  const top = stack.findLast((i) => !leaving(i.node));
  if (!top) return;
  // поверх открыто окно со своим Esc (меню, фото, календарь) — закроется оно, а это останется
  const above = (n: Element) => !n.contains(top.node) && !top.below.has(n) && !stack.some((i) => n.contains(i.node)) && !leaving(n) && n.getClientRects().length > 0;
  if (overlays().some(above)) return;
  e.preventDefault(); e.stopPropagation();
  if (!e.repeat) top.close();   // удержание клавиши не закрывает окна одно за другим
}

export function esc(node: HTMLElement, close: () => void) {
  // что уже открыто к этому моменту, лежит под новым окном
  const item: Item = { node, close, below: new Set(overlays()) };
  // на захвате: иначе верхнее окно успело бы исчезнуть раньше проверки, и одно нажатие закрыло бы оба
  if (!stack.length) window.addEventListener('keydown', onKey, true);
  stack.push(item);
  return {
    update(next: () => void) { item.close = next; },
    destroy() { stack.splice(stack.indexOf(item), 1); if (!stack.length) window.removeEventListener('keydown', onKey, true); },
  };
}
