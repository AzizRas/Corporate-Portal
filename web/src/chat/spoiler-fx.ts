// «Песок» спойлера, как в Telegram: частицы рождаются, дрейфуют и гаснут каждая сама по себе; при открытии разлетаются от места нажатия.
// Все холсты рисует один общий цикл (~30 кадров/с) и только те, что видны на экране; при «меньше движения» — неподвижный кадр.
type P = { x: number; y: number; vx: number; vy: number; t: number; life: number; s: number };
type Box = { x: number; y: number; w: number; h: number };
type Fx = { node: HTMLElement; cv: HTMLCanvasElement; ps: P[]; boxes: Box[]; w: number; h: number; seen: boolean; color: string; text: boolean; burst: { x: number; y: number; at: number } | null };

const BURST = 480, FRAME = 32, LEVELS = 4;
const reduced = () => !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
const live = new Set<Fx>();
let raf = 0, before = 0;
let press = { x: 0, y: 0, at: 0 };
if (typeof document !== 'undefined') document.addEventListener('pointerdown', (e) => { press = { x: e.clientX, y: e.clientY, at: performance.now() }; }, { capture: true, passive: true });

const io = typeof IntersectionObserver === 'undefined' ? null : new IntersectionObserver((list) => {
  for (const e of list) for (const f of live) if (f.node === e.target) f.seen = e.isIntersecting;
  wake();
});
const ro = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver((list) => {
  for (const e of list) for (const f of live) if (f.node === e.target || (f.text && e.target.contains(f.node))) measure(f);
});

function wake() { if (!raf && !reduced() && [...live].some((f) => f.seen)) raf = requestAnimationFrame(loop); }
function loop(now: number) {
  raf = 0;
  const dt = now - before;
  if (dt >= FRAME - 4) { before = now; for (const f of [...live]) if (f.seen) draw(f, Math.min(dt, 80), now); }
  wake();
}

function born(f: Fx, fresh: boolean): P {
  // строка текста выбирается по ширине, чтобы песок ложился ровно
  let r = Math.random() * f.boxes.reduce((n, b) => n + b.w * b.h, 0), b = f.boxes[0];
  for (const x of f.boxes) { b = x; if ((r -= x.w * x.h) <= 0) break; }
  const a = Math.random() * Math.PI * 2, v = 3 + Math.random() * 9, life = 600 + Math.random() * 1300;
  return { x: b.x + Math.random() * b.w, y: b.y + Math.random() * b.h, vx: Math.cos(a) * v, vy: Math.sin(a) * v, life, t: fresh ? 0 : Math.random() * life, s: 0.8 + Math.random() * (f.w < 60 ? 0.4 : 0.9) };
}

function measure(f: Fx) {
  if (f.burst) return;
  const { node, cv } = f;
  if (f.text) {
    // строчный элемент может занимать несколько строк: холст кладём на их общий прямоугольник, а песок — только на сами строки
    const rs = [...node.getClientRects()].filter((r) => r.width > 0);
    if (!rs.length) return;
    const l = Math.min(...rs.map((r) => r.left)), t = Math.min(...rs.map((r) => r.top));
    f.w = Math.max(...rs.map((r) => r.right)) - l; f.h = Math.max(...rs.map((r) => r.bottom)) - t;
    f.boxes = rs.map((r) => ({ x: r.left - l, y: r.top - t, w: r.width, h: r.height }));
    cv.style.left = cv.style.top = '0';
    const c = cv.getBoundingClientRect();
    cv.style.left = `${l - c.left}px`; cv.style.top = `${t - c.top}px`;
    f.color = getComputedStyle(node).getPropertyValue('--text').trim() || '#fff';
  } else {
    f.w = node.clientWidth; f.h = node.clientHeight; f.boxes = [{ x: 0, y: 0, w: f.w, h: f.h }];
  }
  if (!f.w || !f.h) return;
  const k = Math.min(window.devicePixelRatio || 1, 2);
  cv.width = Math.round(f.w * k); cv.height = Math.round(f.h * k); cv.style.width = `${f.w}px`; cv.style.height = `${f.h}px`;
  cv.getContext('2d')?.setTransform(k, 0, 0, k, 0, 0);
  const area = f.boxes.reduce((n, b) => n + b.w * b.h, 0);
  const n = Math.min(2400, Math.round(area / (f.text || area < 4000 ? 16 : 75)));
  f.ps = Array.from({ length: n }, () => born(f, false));
  draw(f, 0, performance.now());
}

function draw(f: Fx, dt: number, now: number) {
  const g = f.cv.getContext('2d');
  if (!g || !f.w) return;
  g.clearRect(0, 0, f.w, f.h);
  const out = f.burst ? Math.min(1, (now - f.burst.at) / BURST) : 0;
  if (out >= 1) { drop(f); return; }
  const lv: P[][] = Array.from({ length: LEVELS }, () => []);
  for (let i = 0; i < f.ps.length; i++) {
    let p = f.ps[i];
    p.t += dt;
    if (f.burst) {
      const dx = p.x - f.burst.x, dy = p.y - f.burst.y, d = Math.hypot(dx, dy) || 1, push = (dt / 1000) * (260 + 9000 / (d + 20)) * (1 - out);
      p.x += (dx / d) * push; p.y += (dy / d) * push;
      if (p.t >= p.life) continue;
    } else {
      if (p.t >= p.life) p = f.ps[i] = born(f, true);
      p.x += (p.vx * dt) / 1000; p.y += (p.vy * dt) / 1000;
    }
    const a = Math.sin((Math.PI * p.t) / p.life) * (1 - out);
    lv[Math.min(LEVELS - 1, Math.floor(a * LEVELS))].push(p);
  }
  g.fillStyle = f.color;
  lv.forEach((list, i) => { g.globalAlpha = (i + 0.7) / LEVELS; for (const p of list) g.fillRect(p.x, p.y, p.s, p.s); });
}

function add(node: HTMLElement, text: boolean): Fx {
  const cv = document.createElement('canvas');
  cv.className = 'spfx'; cv.setAttribute('aria-hidden', 'true'); node.append(cv);
  const f: Fx = { node, cv, ps: [], boxes: [], w: 0, h: 0, seen: !io, color: '#fff', text, burst: null };
  live.add(f); io?.observe(node);
  // у строчного элемента своего размера для наблюдателя нет — следим за блоком, в котором он стоит
  const block = text ? node.closest<HTMLElement>('.ch-body,.tp-body') : node;
  if (block) ro?.observe(block);
  measure(f);
  return f;
}
function drop(f: Fx) { live.delete(f); f.cv.remove(); if (![...live].some((x) => x.node === f.node)) { io?.unobserve(f.node); if (!f.text) ro?.unobserve(f.node); } }
function open(f: Fx) {
  if (reduced() || !f.w) { drop(f); return; }
  const r = f.cv.getBoundingClientRect(), now = performance.now(), hit = now - press.at < 900;
  f.burst = { x: hit ? press.x - r.left : f.w / 2, y: hit ? press.y - r.top : f.h / 2, at: now };
  // вкладка или экран могли уйти, и цикл не дорисует — снимаем холст в любом случае
  setTimeout(() => { if (live.has(f)) drop(f); }, BURST + 200);
  wake();
}

/** use:sand={скрыто} — песок поверх фото или видео; стало false — разлетается */
export function sand(node: HTMLElement, on: boolean) {
  let f: Fx | null = on ? add(node, false) : null;
  return {
    update(next: boolean) { if (next && !f) f = add(node, false); else if (!next && f) { open(f); f = null; } },
    destroy() { for (const x of [...live]) if (x.node === node) drop(x); io?.unobserve(node); ro?.unobserve(node); }
  };
}

/** use:sandText — скрытый текст: песок по строкам, нажатие или Enter открывает */
export function sandText(node: HTMLElement) {
  let f: Fx | null = add(node, true);
  const show = (e: Event) => {
    if (!f || (e instanceof KeyboardEvent && e.key !== 'Enter' && e.key !== ' ')) return;
    e.preventDefault(); e.stopPropagation();   // ссылка под спойлером первым нажатием не открывается
    node.classList.add('open'); open(f); f = null;
  };
  node.addEventListener('click', show, true); node.addEventListener('keydown', show, true);
  return { destroy() { node.removeEventListener('click', show, true); node.removeEventListener('keydown', show, true); for (const x of [...live]) if (x.node === node) drop(x); io?.unobserve(node); } };
}
