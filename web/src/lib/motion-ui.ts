// Движение для экранов, которые грузятся лениво (чат): отдельный модуль, чтобы не утяжелять стартовый бандл.
import { play } from './motion';

/** use:replay={{ v: key, cls }} — содержимое сменилось (поиск открыт, другая вкладка или папка, другой чат) — проиграть появление заново */
export function replay(node: HTMLElement, p: { v: unknown; cls: string }) {
  let v = p.v;
  return { update(n: { v: unknown; cls: string }) { if (n.v !== v) { v = n.v; play(node, n.cls); } } };
}

/** use:tabInk={activeKey} на ряду вкладок: полоска под активной вкладкой переезжает к новой (как в Telegram), а не перескакивает */
export function tabInk(node: HTMLElement, _key: unknown) {
  const ink = document.createElement('i');
  ink.className = 'tab-ink';
  node.appendChild(ink);
  let first = true;
  const place = () => {
    const on = node.querySelector<HTMLElement>(':scope > .on');
    if (!on) { ink.style.opacity = '0'; return; }
    ro.observe(on);   // ширина вкладки меняется со счётчиком непрочитанных
    if (first) ink.style.transition = 'none';
    Object.assign(ink.style, { opacity: '1', width: `${on.offsetWidth}px`, translate: `${on.offsetLeft}px 0` });
    if (first) { void ink.offsetWidth; ink.style.transition = ''; first = false; }
  };
  const ro = new ResizeObserver(place);
  ro.observe(node);
  requestAnimationFrame(place);
  return { update() { requestAnimationFrame(place); }, destroy() { ro.disconnect(); ink.remove(); } };
}
