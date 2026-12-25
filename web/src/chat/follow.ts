/** use:grown={fn} — высота ленты или её содержимого изменилась: догрузились фото, видео, карточка ссылки, появилась полоса закреплённого. */
export function grown(node: HTMLElement, fn: () => void) {
  const ro = new ResizeObserver(() => fn());
  const mo = new MutationObserver((list) => {
    for (const m of list) {
      for (const n of m.removedNodes) if (n instanceof Element) ro.unobserve(n);
      for (const n of m.addedNodes) if (n instanceof Element && n.parentNode === node) ro.observe(n);
    }
  });
  ro.observe(node);
  for (const n of node.children) ro.observe(n);
  mo.observe(node, { childList: true });
  return { destroy() { mo.disconnect(); ro.disconnect(); } };
}
