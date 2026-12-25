// Движение раздела «Заявки» — то же, что в дашборде заявок: длительности и кривые взяты оттуда.
import { cubicInOut, quintOut } from 'svelte/easing';

const calm = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

/** use:enter — блоки страницы появляются друг за другом; use:enter={ключ} — при смене ключа столбцы графиков вырастают заново. */
export function enter(node: HTMLElement, key?: unknown) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  // класс снимается: последующие обновления данных проходят тихо
  const play = (cls: string) => { clearTimeout(timer); node.classList.remove('az-enter', 'az-grow'); void node.offsetWidth; node.classList.add(cls); timer = setTimeout(() => node.classList.remove(cls), 1100); };
  play('az-enter');
  return { update(next: unknown) { if (next !== key) { key = next; play('az-grow'); } }, destroy: () => clearTimeout(timer) };
}

/** use:count={значение} — число отсчитывается от прежнего к новому; «12 дн.» сохраняет хвост. */
export function count(node: HTMLElement, value: string | number) {
  let last = 0, frame = 0;
  const run = (v: string | number) => {
    const text = String(v), m = text.match(/^(\d+)(.*)$/), from = last, to = Number(m?.[1] ?? 0);
    last = to;
    cancelAnimationFrame(frame);
    if (!m || from === to || calm() || document.hidden) { node.textContent = text; return; }
    let start: number | undefined;
    const step = (now: number) => {
      start ??= now;
      const p = Math.min(1, (now - start) / 700);
      node.textContent = p < 1 ? `${Math.round(from + (to - from) * (1 - (1 - p) ** 3))}${m[2]}` : text;
      if (p < 1) frame = requestAnimationFrame(step);
    };
    node.textContent = `${from}${m[2]}`;
    frame = requestAnimationFrame(step);
  };
  run(value);
  return { update: run, destroy: () => cancelAnimationFrame(frame) };
}

/** use:pin={'--azg'} — высота закреплённого блока для тех, кто прилипает под ним: у имени менеджера и фильтров она разная. */
export function pin(node: HTMLElement, name: string) {
  const parent = node.parentElement!;
  // offsetHeight не зависит от движения окна; на пиксель меньше — иначе между блоками просвечивает строка таблицы
  const ro = new ResizeObserver(() => parent.style.setProperty(name, `${node.offsetHeight - 1}px`));
  ro.observe(node);
  return { destroy: () => ro.disconnect() };
}

/** Строки таблицы переезжают на новые места. */
export const slide = () => ({ duration: calm() ? 0 : 450, easing: quintOut });
export const appear = () => ({ duration: calm() ? 0 : 300 });

/** Рейтинг: поднявшийся проходит поверх остальных, опустившийся отступает назад. */
export function overtake(_node: Element, { from, to }: { from: DOMRect; to: DOMRect }) {
  const dy = from.top - to.top;
  if (calm() || Math.abs(dy) < 1) return { duration: 0 };
  const up = dy > 0;
  return {
    duration: 1400, easing: cubicInOut,
    css: (p: number) => { const mid = 1 - Math.abs(2 * p - 1); return `z-index: ${up ? 2 : 0}; transform: translateY(${dy * (1 - p)}px) scale(${1 + (up ? .05 : -.05) * mid});${up ? ` box-shadow: 0 24px 48px rgba(0, 0, 0, ${.33 * mid});` : ''}`; },
  };
}

/** Затемнение под панелью: меняется фон, а не прозрачность — сама панель внутри него. */
export const shade = (_node: Element) => ({ duration: calm() ? 0 : 300, css: (p: number) => `background-color: rgba(0, 0, 0, ${.55 * p})` });
export const drawer = () => ({ x: '100%', opacity: 1, duration: calm() ? 0 : 400, easing: quintOut });

export type Point = { x: number; y: number } | null;
/** Середина области на экране: окно выходит из неё и в неё же уходит. */
export function regionPoint(id: number | null): Point {
  const b = document.querySelector(`#uzmap .area[data-region="${id}"]`)?.getBoundingClientRect();
  const within = (v: number, max: number) => Math.min(max, Math.max(0, v));
  return b ? { x: within(b.x + b.width / 2, innerWidth), y: within(b.y + b.height / 2, innerHeight) } : null;
}

const smooth = (x: number) => x * x * (3 - 2 * x);
const part = (p: number, from: number, to: number) => smooth(Math.min(1, Math.max(0, (p - from) / (to - from))));
const mix = (a: number, b: number, p: number) => a + (b - a) * p;
/** «Джинн», как в macOS: дальний край раскрывается первым, ближний к точке тянется тонким хвостом. */
export function genie(node: HTMLElement, { at, out = false }: { at: () => Point; out?: boolean }) {
  if (calm() || document.hidden) return { duration: 0 };
  const { offsetLeft: left, offsetTop: top, offsetWidth: width, offsetHeight: height } = node;
  const middle = left + width / 2, to = at() ?? { x: middle, y: top + height / 2 };
  const down = to.y >= top + height / 2;   // хвост снизу или сверху
  return {
    duration: out ? 520 : 650,
    css: (p: number) => {
      const far = part(p, 0, .65), near = part(p, .3, 1);
      const yFar = mix(to.y, down ? top : top + height, far), yNear = mix(to.y, down ? top + height : top, near);
      const wFar = mix(28, width, far), wNear = mix(28, width, near), xFar = mix(to.x, middle, far), xNear = mix(to.x, middle, near);
      const lefts: string[] = [], rights: string[] = [];
      for (let j = 0; j <= 12; j++) {
        const k = smooth(j / 12), w = mix(wFar, wNear, k), shift = mix(xFar, xNear, k) - xFar, y = ((down ? j : 12 - j) / 12) * 100;
        lefts.push(`${50 + ((shift - w / 2) / wFar) * 100}% ${y}%`);
        rights.unshift(`${50 + ((shift + w / 2) / wFar) * 100}% ${y}%`);
      }
      // в покое без обрезки: иначе у окна пропала бы тень
      return p === 1 ? '' : `transform-origin: 0 0; transform: translate(${xFar - wFar / 2 - left}px, ${Math.min(yFar, yNear) - top}px) scale(${wFar / width}, ${Math.max(.01, Math.abs(yNear - yFar) / height)}); clip-path: polygon(${[...lefts, ...rights].join(',')}); opacity: ${Math.min(1, p * 6)};`;
    },
  };
}
