// Esc закрывает верхнее окно или панель: use:esc={() => (open = false)} на самом окне.
// Окна складываются в стопку: одно нажатие закрывает одно, последнее открытое.
type Item = { node: HTMLElement; close: () => void };
const stack: Item[] = [];
const OVER = 'dialog[open], [aria-modal="true"], [role="menu"], .modal-back, .sr-box, .np-pop';

function onKey(e: KeyboardEvent) {
  const top = stack[stack.length - 1];
  if (e.key !== 'Escape' || e.defaultPrevented || e.isComposing || !top) return;
  // поверх открыто окно со своим Esc (подтверждение, фото, поиск) — закроется оно, а это останется
  if ([...document.querySelectorAll(OVER)].some((n) => !n.contains(top.node))) return;
  e.preventDefault(); e.stopPropagation(); top.close();
}

export function esc(node: HTMLElement, close: () => void) {
  const item: Item = { node, close };
  // на захвате: иначе верхнее окно успело бы исчезнуть раньше проверки, и одно нажатие закрыло бы оба
  if (!stack.length) window.addEventListener('keydown', onKey, true);
  stack.push(item);
  return {
    update(next: () => void) { item.close = next; },
    destroy() { stack.splice(stack.indexOf(item), 1); if (!stack.length) window.removeEventListener('keydown', onKey, true); },
  };
}
