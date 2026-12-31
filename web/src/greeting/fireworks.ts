// Салют на холсте: первый залп собирается в имя сотрудника, дальше залпы идут по краям, на десятой секунде — финал.
type Kind = 'willow' | 'ring' | 'ball';
interface Rocket { x: number; y: number; x0: number; t: number; d: number; big: boolean; col: string }
interface Burst { x: number; y: number; t: number; r: number; col: string; kind: Kind; life: number; dirs: [number, number][] }
interface Spark { x: number; y: number; a: number; s: number; k: number; f: number }

const TAU = Math.PI * 2, rnd = Math.random;
const COLORS = ['#ffd36b', '#ff6f91', '#6fe3f2', '#b9a7ff', '#fff3d0', '#7df0b4'];
const NAME = ['#ffd36b', '#fff3d0', '#ff9db4', '#8fe6f5'];
const pick = () => COLORS[Math.floor(rnd() * COLORS.length)];

export function fireworks(cv: HTMLCanvasElement, nameEl: HTMLElement, quietEl: HTMLElement) {
  const c = cv.getContext('2d')!;
  let W = 0, H = 0, scale = 1, tall = false, next = 1.5, final = false;
  let rockets: Rocket[] = [], bursts: Burst[] = [], queue: number[] = [];
  let pts = { x: 0, y: 0, list: [] as Spark[] }, quiet: [number, number, number, number] = [0, 0, 0, 0];

  /** Размер холста и точки, из которых складывается имя. Вызывается при показе и при смене размера окна. */
  function measure() {
    const s = cv.getBoundingClientRect(), d = scale = Math.min(devicePixelRatio || 1, 2);
    W = s.width; H = s.height; tall = W / H < 1.35;
    cv.width = W * d; cv.height = H * d; c.setTransform(d, 0, 0, d, 0, 0);
    const z = quietEl.getBoundingClientRect(); quiet = [z.left - s.left, z.top - s.top, z.width, z.height];
    const b = nameEl.getBoundingClientRect(), cs = getComputedStyle(nameEl), text = nameEl.textContent ?? '';
    const o = document.createElement('canvas'); o.width = Math.max(1, Math.ceil(W)); o.height = Math.ceil(b.height + 20);
    const x = o.getContext('2d', { willReadFrequently: true })!;
    x.font = `${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`; x.textAlign = 'center';
    const m = x.measureText(text), up = m.fontBoundingBoxAscent, down = m.fontBoundingBoxDescent, top = b.top - s.top;
    x.fillText(text, b.left - s.left + b.width / 2, 10 + (b.height - up - down) / 2 + up);
    const px = x.getImageData(0, 0, o.width, o.height).data, all: [number, number][] = [];
    for (let j = 0; j < o.height; j += 2) for (let i = 0; i < o.width; i += 2) if (px[(j * o.width + i) * 4 + 3] > 128) all.push([i, j + top - 10]);
    const keep = Math.min(1, (tall ? 1100 : 2200) / Math.max(1, all.length));
    pts = { x: W / 2, y: top + b.height / 2, list: all.filter(() => rnd() < keep).map(([px2, py]) => ({ x: px2, y: py, a: rnd() * TAU, s: Math.sqrt(rnd()), k: Math.floor(rnd() * 4), f: rnd() })) };
  }

  function fire(big = false) {
    const x = tall ? W * (.1 + rnd() * .8) : W * (rnd() < .5 ? .05 + rnd() * .23 : .72 + rnd() * .23);
    const y = tall ? H * (rnd() < .6 ? .06 + rnd() * .2 : .74 + rnd() * .14) : H * (.1 + rnd() * .55);
    rockets.push({ x, y, x0: x + (rnd() - .5) * W * .08, t: 0, d: .75 + rnd() * .35, big, col: pick() });
  }

  function burst(p: { x: number; y: number; big: boolean; col: string }) {
    const kind: Kind = rnd() < .3 ? 'willow' : rnd() < .3 ? 'ring' : 'ball', tilt = rnd() * 3;
    const size = Math.min(Math.max(W * .55, H * .8), W * 1.1) * (.17 + rnd() * .1) * (p.big ? 1.35 : 1);
    const make = (n: number, k: number, col: string): Burst => ({
      x: p.x, y: p.y, t: 0, r: size * k, col, kind, life: kind === 'willow' ? 3 : 2.1,
      dirs: Array.from({ length: n }, () => {
        const a = rnd() * TAU;
        if (kind === 'ring') { const u = Math.cos(a), v = Math.sin(a) * .42; return [u * Math.cos(tilt) - v * Math.sin(tilt), u * Math.sin(tilt) + v * Math.cos(tilt)]; }
        const z = rnd() * 2 - 1, s = Math.sqrt(1 - z * z) * (.92 + rnd() * .12);
        return [Math.cos(a) * s, Math.sin(a) * s];
      }),
    });
    bursts.push(make(kind === 'ring' ? 56 : kind === 'willow' ? 70 : 120, 1, kind === 'willow' ? '#ffd98a' : p.col));
    if (kind !== 'willow') bursts.push(make(46, .5, pick()));
  }

  function drawBurst(b: Burst, dt: number): boolean {
    b.t += dt;
    const u = b.t / b.life;
    if (u >= 1) return false;
    const w = b.kind === 'willow', g = b.r * (w ? .2 : .1), t0 = Math.max(0, b.t - (w ? .34 : .13));
    const at = (t: number) => (1 - Math.exp(-(w ? 2 : 3.2) * t)) * b.r;
    const k1 = at(b.t), k0 = at(t0), y1 = g * b.t * b.t, y0 = g * t0 * t0, alpha = u < .45 ? 1 : 1 - (u - .45) / .55;
    if (b.t < .4 && b.dirs.length > 50) {
      const R = b.r * 1.3, glow = c.createRadialGradient(b.x, b.y, 0, b.x, b.y, R);
      glow.addColorStop(0, b.col); glow.addColorStop(1, 'transparent');
      c.globalAlpha = (1 - b.t / .4) * .4; c.fillStyle = glow; c.fillRect(b.x - R, b.y - R, R * 2, R * 2);
    }
    c.beginPath();
    for (const [x, y] of b.dirs) { if (u > .6 && rnd() < .35) continue; c.moveTo(b.x + x * k0, b.y + y * k0 + y0); c.lineTo(b.x + x * k1, b.y + y * k1 + y1); }
    c.strokeStyle = b.col; c.globalAlpha = alpha * .24; c.lineWidth = 6; c.stroke();
    c.globalAlpha = alpha; c.lineWidth = 1.9; c.stroke();
    if (b.t < .6) { c.strokeStyle = '#fff'; c.globalAlpha = (1 - b.t / .6) * .8; c.stroke(); }
    return true;
  }

  function drawRocket(r: Rocket, dt: number): boolean {
    r.t += dt;
    const u = r.t / r.d;
    if (u >= 1) { burst(r); return false; }
    const at = (v: number) => 1 - (1 - v) ** 2, a = at(Math.max(0, u - .09)), b = at(u);
    c.globalAlpha = .9; c.strokeStyle = '#ffe9b8'; c.lineWidth = 2.4; c.beginPath();
    c.moveTo(r.x0 + (r.x - r.x0) * a, H + (r.y - H) * a); c.lineTo(r.x0 + (r.x - r.x0) * b, H + (r.y - H) * b); c.stroke();
    return true;
  }

  function drawName(el: number) {
    const t = el - .95;
    if (t < 0) return;
    const out = 1 - Math.exp(-3.6 * t), m = Math.min(1, Math.max(0, (t - .45) / 1.35)), k = m * m * (3 - 2 * m), R = Math.min(W * .42, H * .55), size = tall ? 1.7 : 2.3;
    for (let n = 0; n < NAME.length; n++) {
      c.fillStyle = NAME[n];
      for (const p of pts.list) {
        if (p.k !== n) continue;
        let x = pts.x + Math.cos(p.a) * p.s * R * out, y = pts.y + Math.sin(p.a) * p.s * R * out + 30 * t * (1 - k), alpha = 1;
        x += (p.x - x) * k; y += (p.y - y) * k;
        if (k === 1) {
          const f = (p.f + t * .45) % 1;
          if (p.f < .3) { y += f * f * H * .11; x += Math.sin(p.a) * f * 16; alpha = 1 - f; }
          else { x += Math.sin(t * 3 + p.a * 5) * 2.4; y += Math.cos(t * 3.4 + p.a * 7) * 2.4; alpha = .45 + .55 * Math.abs(Math.sin(t * 2.4 + p.a)); }
        }
        c.globalAlpha = alpha; c.fillRect(x, y, size, size);
      }
    }
  }

  /** Один кадр: el — секунд с показа, dt — секунд с прошлого кадра, wait — когда финал. */
  function frame(el: number, dt: number, wait: number) {
    c.clearRect(0, 0, W, H); c.lineCap = 'round'; c.globalCompositeOperation = 'lighter';
    if (el >= next) { fire(); if (rnd() < .35) fire(); next = el + (tall ? .6 : .34) + rnd() * .35; }
    if (!final && el >= wait - .8) { final = true; queue = Array.from({ length: tall ? 5 : 9 }, (_, i) => el + i * .13); }
    while (queue.length && el >= queue[0]) { queue.shift(); fire(true); }
    rockets = rockets.filter((r) => drawRocket(r, dt));
    bursts = bursts.filter((b) => drawBurst(b, dt));
    // искры за текстом пожелания гасим: он должен читаться всегда
    c.globalCompositeOperation = 'destination-out'; c.globalAlpha = .9; c.fillStyle = '#000'; c.shadowColor = '#000'; c.shadowBlur = 40 * scale;
    // рисуем только тень (сам прямоугольник — за краем холста), чтобы у пятна не было видимой границы
    c.shadowOffsetX = 9999 * scale; c.fillRect(quiet[0] - 9999 - 14, quiet[1] - 8, quiet[2] + 28, quiet[3] + 16); c.shadowOffsetX = 0; c.shadowBlur = 0;
    c.globalCompositeOperation = 'lighter';
    drawName(el);
    c.globalAlpha = 1; c.globalCompositeOperation = 'source-over';
  }

  /** «Уменьшить движение» в системе: застывший салют без анимации. */
  function still() {
    c.clearRect(0, 0, W, H); c.lineCap = 'round'; c.globalCompositeOperation = 'lighter';
    for (const [x, y] of [[.14, .2], [.86, .18], [.9, .75], [.08, .72]]) { bursts = []; burst({ x: x * W, y: y * H, big: false, col: pick() }); bursts.forEach((b) => drawBurst(b, .7)); }
    c.globalAlpha = 1; c.globalCompositeOperation = 'source-over';
  }

  measure();
  rockets.push({ x: pts.x, y: pts.y, x0: pts.x, t: 0, d: .95, big: true, col: '#ffd36b' });
  return { measure, frame, still };
}
