// @ts-nocheck — перенос как есть, рисует прямо в SVG карты
// «Отчёт 2026»: после посадки из Ташкента к каждому региону летит луч, регион загорается, число считается.
// В конце карта возвращается к обычному виду; при выборе региона или бренда всё сразу останавливается.
import { fmt } from './map-core';

const NS = 'http://www.w3.org/2000/svg';
/** Текстовый узел с числом: меняем его содержимое, а не сам узел — им управляет Svelte. */
const digits = (label) => [...label.querySelector('.v').childNodes].find((n) => n.nodeType === 3 && n.data.trim());
const clamp = (v) => Math.min(1, Math.max(0, v));
const out = (t) => 1 - (1 - t) ** 3;
const still = matchMedia('(prefers-reduced-motion: reduce)');
let job = null;

const make = (tag, attrs, parent) => {
  const el = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
  parent.append(el);
  return el;
};

/** fn(0..1) в течение ms. */
const tween = (mine, ms, fn) => new Promise((done) => {
  let start;
  const step = (now) => {
    if (mine.stopped) return done();
    start ??= now;
    const t = clamp((now - start) / ms);
    fn(t);
    if (t < 1) requestAnimationFrame(step);
    else done();
  };
  requestAnimationFrame(step);
});

export function stopRegions() {
  job?.stop();
}

/** stats — yearStats(): { id, name, open }. Лучи начинаются, когда прорисованы границы (delay). */
export async function playRegions(stats, delay = 1400) {
  stopRegions();
  const svg = document.getElementById('uzmap');
  if (!svg || still.matches || document.hidden) return;
  const items = stats.flatMap((s) => {
    const area = svg.querySelector(`.area[data-region="${s.id}"]`);
    const city = s.name === 'Toshkent shahri';
    const label = city ? svg.querySelector('.inset .lbl') : svg.querySelector(`.lbl[data-spot="${s.name}"]`);
    if (!area || !label) return [];
    // город Ташкент — середина увеличенного окна
    const circle = city && svg.querySelector('.inset circle');
    const at = circle ? { x: Number(circle.getAttribute('cx')), y: Number(circle.getAttribute('cy')) }
      : { x: Number(label.getAttribute('x')), y: Number(label.getAttribute('y')) + 8 };
    return [{ open: s.open, city, area, label, number: digits(label), at }];
  });
  const hub = items.find((r) => r.city)?.at;
  if (!hub) return;

  const layer = make('g', { class: 'comets', 'aria-hidden': 'true' }, svg);
  const show = (r, k) => {
    r.area.style.opacity = 0.16 + 0.84 * k;
    r.label.style.opacity = k;
    if (r.number) r.number.data = fmt(Math.round(r.open * out(k)));
  };
  const mine = { stopped: false };
  mine.stop = () => {
    if (mine.stopped) return;
    mine.stopped = true;
    for (const r of items) {
      show(r, 1);
      r.area.style.opacity = r.area.style.filter = r.label.style.opacity = '';
    }
    layer.remove();
    svg.classList.remove('comets-on');
    if (job === mine) job = null;
  };
  job = mine;
  svg.classList.add('comets-on');
  for (const r of items) show(r, 0);

  const ripple = (at) => {
    const ring = make('circle', { cx: at.x, cy: at.y, r: 6, class: 'ripple' }, layer);
    return tween(mine, 700, (t) => {
      ring.setAttribute('r', 6 + 46 * out(t));
      ring.setAttribute('opacity', 1 - t);
      if (t === 1) ring.remove();
    });
  };
  const flash = (r) => tween(mine, 900, (t) => {
    const k = Math.sin(Math.PI * t);
    r.area.style.filter = t < 1 ? `brightness(${1 + 0.5 * k}) drop-shadow(0 0 ${14 * k}px #5cc8ff)` : '';
  });
  const fly = async (to) => {
    const d = `M${hub.x} ${hub.y}Q${(hub.x + to.x) / 2} ${Math.min(hub.y, to.y) - 90} ${to.x} ${to.y}`;
    const trail = make('path', { d, class: 'trail', pathLength: 1, 'stroke-dasharray': '0.28 2', 'stroke-dashoffset': 0.28 }, layer);
    const head = make('circle', { cx: hub.x, cy: hub.y, r: 6, class: 'head' }, layer);
    const length = trail.getTotalLength();
    await tween(mine, 800, (t) => {
      const p = trail.getPointAtLength(length * t);
      head.setAttribute('cx', p.x);
      head.setAttribute('cy', p.y);
      trail.setAttribute('stroke-dashoffset', 0.28 - t);
    });
    trail.remove();
    head.remove();
  };

  await tween(mine, delay, () => {});
  // от ближних регионов к дальним
  const order = [...items].sort((a, b) => Math.hypot(a.at.x - hub.x, a.at.y - hub.y) - Math.hypot(b.at.x - hub.x, b.at.y - hub.y));
  await Promise.all(order.map(async (r, i) => {
    await tween(mine, i * 230, () => {});
    if (!r.city) await fly(r.at);
    if (mine.stopped) return;
    ripple(r.at);
    flash(r);
    await tween(mine, 800, (t) => show(r, t));
  }));
  await tween(mine, 500, () => {});
  mine.stop();
}
