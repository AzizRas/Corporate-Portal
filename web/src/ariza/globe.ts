// @ts-nocheck — перенос как есть: математика и шейдер, без разметки портала
// Открытие «Отчёта 2026»: ночной земной шар вращается, сквозь облака опускается к Узбекистану и садится на карту.
// Саму карту не трогает: это слой поверх страницы, в конце он убирается. Перенесено из дашборда заявок.
// Снимки (public/globe): NASA Blue Marble и Black Marble, общественное достояние; облака — разница снимков с облаками и без.
import { fmt } from './map-core';
import { SHAPES, SIZE } from './uz-shapes';
import { t } from './core.svelte';

/* ---------- расписание, секунды ---------- */
const START = 6.4; // до этого шар вращается
const END = 10.4; // садится на карту
const DIVE = [START + 1.7, START + 4.4]; // проход сквозь облака

const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v));
const lerp = (a, b, t) => a + (b - a) * t;
const smooth = (a, b, t) => {
  const x = clamp((t - a) / (b - a));
  return x * x * (3 - 2 * x);
};
const ease = (t) => (t < 0.5 ? 4 * t ** 3 : 1 - (-2 * t + 2) ** 3 / 2);
const RAD = Math.PI / 180;

/* ---------- координаты: SVG карты ↔ долгота и широта ---------- */
const LON0 = 55.997, LONW = 17.15, LAT1 = 45.575, LATH = 8.40;
const toGeo = (x, y) => [LON0 + (x / SIZE[0]) * LONW, LAT1 - (y / SIZE[1]) * LATH];
const vec = (lon, lat, r = 1) => [r * Math.cos(lat * RAD) * Math.cos(lon * RAD), r * Math.cos(lat * RAD) * Math.sin(lon * RAD), r * Math.sin(lat * RAD)];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const HOME = toGeo(SIZE[0] / 2, SIZE[1] / 2);
/** Сколько единиц SVG в радиане шара: отсюда размер при посадке. */
const UNITS_PER_RADIAN = SIZE[1] / (LATH * RAD);
const TASHKENT = vec(69.28, 41.31, 1.001);
const rings = () => SHAPES.flatMap((s) => s.d.split(/(?=M)/).map((part) => {
  const n = part.match(/-?[\d.]+/g).map(Number);
  const out = [];
  for (let i = 0; i < n.length; i += 2) out.push(vec(...toGeo(n[i], n[i + 1]), 1.001));
  return out;
}));

/** Точки, которые падают на Узбекистан: по регионам пропорционально заявкам. */
function sparks(regions) {
  const list = regions.filter((r) => r.n && SHAPES.some((s) => s.name === r.name));
  const total = list.reduce((n, r) => n + r.n, 0);
  if (!total) return [];
  return Array.from({ length: 260 }, (_, i) => {
    let n = (i * 7919) % total, k = 0;
    while (n >= list[k].n) n -= list[k++].n;
    const s = SHAPES.find((x) => x.name === list[k].name);
    const j = (m) => ((i * m) % 101) / 101 - 0.5;
    return { at: vec(...toGeo(s.at[0] + j(37) * s.box[2] * 0.5, s.at[1] + j(53) * s.box[3] * 0.5), 1.001), when: 2 + (i / 260) * 3 };
  });
}

/* ---------- WebGL: шар, атмосфера, звёзды и облака ---------- */
const VERTEX = `#version 300 es
void main(){gl_Position=vec4(vec2((gl_VertexID<<1)&2,gl_VertexID&2)*2.-1.,0,1);}`;
const FRAGMENT = `#version 300 es
precision highp float;
uniform sampler2D world,uzt,night,clouds;
uniform vec3 F,R,U,S; uniform vec2 res,ctr; uniform float f,d,spin,globeA,dive,time,light;
out vec4 o;
const float PI=3.14159265359;
float h(vec2 p){p=fract(p*vec2(123.34,456.21));p+=dot(p,p+45.32);return fract(p.x*p.y);}
float nz(vec2 p){vec2 i=floor(p),k=fract(p);k=k*k*(3.-2.*k);return mix(mix(h(i),h(i+vec2(1,0)),k.x),mix(h(i+vec2(0,1)),h(i+vec2(1,1)),k.x),k.y);}
float fbm(vec2 p){float s=0.,a=.5;for(int i=0;i<6;i++){s+=a*nz(p);p=mat2(1.6,1.2,-1.2,1.6)*p;a*=.5;}return s;}
/* производная выбирается вручную, чтобы на меридиане 180° не было шва */
vec4 wrap(sampler2D t,vec2 uv){float u2=fract(uv.x+.5)-.5;bool alt=fwidth(uv.x)>fwidth(u2)+1e-6;
  return textureGrad(t,uv,vec2(alt?dFdx(u2):dFdx(uv.x),dFdx(uv.y)),vec2(alt?dFdy(u2):dFdy(uv.x),dFdy(uv.y)));}
float hit(vec3 ro,vec3 rd,float r){float b=dot(ro,rd),c=dot(ro,ro)-r*r,D=b*b-c;return D<0.?-1.:-b-sqrt(D);}
void main(){
  vec2 px=vec2(gl_FragCoord.x,res.y-gl_FragCoord.y);
  vec3 rd=normalize(R*(px.x-ctr.x)/f+U*(ctr.y-px.y)/f-F), ro=F*d;
  float t=hit(ro,rd,1.), near=length(ro-rd*dot(ro,rd));
  vec3 p=normalize(ro+rd*(t<0.?-dot(ro,rd):t));
  float lon=atan(p.y,p.x), lat=asin(clamp(p.z,-1.,1.));
  vec2 uv=vec2(lon/(2.*PI)+.5,.5-lat/PI);
  vec3 day=wrap(world,uv).rgb;
  /* окрестности Узбекистана — из более подробного снимка */
  vec2 q=vec2((lon*180./PI-44.)/42.,(54.-lat*180./PI)/26.);
  float in_=smoothstep(0.,.14,min(min(q.x,1.-q.x),min(q.y,1.-q.y)));
  day=mix(day,texture(uzt,q).rgb,in_);
  vec3 lights=wrap(night,uv).rgb;
  float tc=hit(ro,rd,1.012);
  vec3 pc=normalize(ro+rd*(tc<0.?-dot(ro,rd):tc));
  vec2 cuv=vec2((atan(pc.y,pc.x)+spin)/(2.*PI)+.5,.5-asin(clamp(pc.z,-1.,1.))/PI);
  float cl=wrap(clouds,cuv).r;
  float sh=wrap(clouds,cuv+vec2(.0025,-.0035)).r;
  float det=fbm(cuv*vec2(520.,260.));
  float close_=1.-smoothstep(.35,1.6,d-1.);
  cl=clamp(cl*mix(1.,.45+1.1*det,close_),0.,1.)*(1.-.45*close_);
  vec3 col=vec3(0); float a=0.;
  if(t>0.){
    float ndl=dot(p,S), sun=smoothstep(-.12,.55,ndl);
    float sea=smoothstep(.01,.09,day.b-day.r);
    vec3 surf=pow(day,vec3(.92))*(.18+1.08*sun)*(1.-sh*.35*(1.-close_));
    surf+=vec3(.9,.85,.7)*pow(max(dot(reflect(-S,p),-rd),0.),48.)*sea*.55*(1.-cl);
    vec3 dark=day*vec3(.11,.17,.34)+pow(lights,vec3(1.25))*vec3(1.6,1.22,.72)*1.5*(1.-cl*.6);
    surf=mix(dark,surf,smoothstep(.05,.6,ndl));
    col=mix(surf,vec3(.06+.9*sun),cl*.93);
    float rim=pow(1.-max(dot(p,-rd),0.),2.6);
    col=mix(col,vec3(.35,.62,1.)*(.35+sun),rim*.85);
    a=1.;
  }else{
    float glow=exp(-(near-1.)*22.)*.95;
    col=vec3(.25,.55,1.)*glow; a=glow;
    vec2 g=floor(px/2.2);
    float s=step(.9975,h(g))*(.35+.65*h(g+7.))*(.75+.25*sin(time*2.+h(g+3.)*30.));
    col+=s*(1.-glow); a=max(a,s);
  }
  col*=globeA; a*=globeA;
  /* погружение сквозь облака */
  if(dive>0.&&dive<1.){
    vec2 w=(px-ctr)/res.y; float ca=0.; vec3 cc=vec3(0);
    /* в светлой теме облака светлеют и плавно переходят в белую страницу */
    float dawn=light*smoothstep(.3,.6,dive);
    for(int i=0;i<4;i++){
      float k=fract(dive*1.9+float(i)*.25), sc=mix(7.,.7,pow(k,.7));
      float n=fbm(w*sc+float(i)*13.7);
      float al=smoothstep(.42,.78,n)*sin(PI*k);
      vec3 tint=mix(vec3(.66,.74,.86),vec3(1.),smoothstep(.45,.85,fbm(w*sc+float(i)*13.7+vec2(.06,-.08))));
      tint*=mix(vec3(.3,.42,.68),vec3(1),dawn);
      cc=mix(cc,tint,al); ca=ca+al*(1.-ca);
    }
    float env=sin(PI*dive);
    ca=clamp(ca*env*1.5+pow(env,6.)*.75,0.,1.);
    vec3 fog=mix(vec3(.13,.2,.36),vec3(.93,.95,.99),dawn);
    cc=mix(cc/max(.35,ca),fog,pow(env,6.)*.6);
    col=col*(1.-ca)+min(cc,vec3(1.))*ca; a=a+ca*(1.-a);
  }
  o=vec4(col,a);
}`;

const TEXTURES = [['world', 'world'], ['uzt', 'uz'], ['night', 'night'], ['clouds', 'clouds']];
const loadImage = async (name) => {
  const img = new Image();
  img.src = `/globe/${name}.jpg`;
  await img.decode();
  return img;
};

/** Без WebGL2 бросает ошибку: карта откроется без заставки. */
function renderer(canvas, images) {
  const gl = canvas.getContext('webgl2', { premultipliedAlpha: true });
  if (!gl) throw new Error('нет WebGL2');
  const program = gl.createProgram();
  for (const [type, source] of [[gl.VERTEX_SHADER, VERTEX], [gl.FRAGMENT_SHADER, FRAGMENT]]) {
    const shader = gl.createShader(type);
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(shader));
    gl.attachShader(program, shader);
  }
  gl.linkProgram(program);
  gl.useProgram(program);
  const at = Object.fromEntries(['F', 'R', 'U', 'S', 'res', 'ctr', 'f', 'd', 'spin', 'globeA', 'dive', 'time', 'light'].map((n) => [n, gl.getUniformLocation(program, n)]));
  TEXTURES.forEach(([uniform, file], unit) => {
    gl.activeTexture(gl.TEXTURE0 + unit);
    gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB, gl.RGB, gl.UNSIGNED_BYTE, images[unit]);
    gl.generateMipmap(gl.TEXTURE_2D);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, file === 'uz' ? gl.CLAMP_TO_EDGE : gl.REPEAT);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.uniform1i(gl.getUniformLocation(program, uniform), unit);
  });
  return {
    draw(c, t, dpr, light) {
      const sun = [0, 1, 2].map((i) => c.R[i] * -0.85 + c.U[i] * 0.25 + c.F[i] * 0.2);
      const length = Math.hypot(...sun);
      gl.viewport(0, 0, canvas.width, canvas.height);
      gl.uniform3fv(at.F, c.F);
      gl.uniform3fv(at.R, c.R);
      gl.uniform3fv(at.U, c.U);
      gl.uniform3fv(at.S, sun.map((x) => x / length));
      gl.uniform2f(at.res, canvas.width, canvas.height);
      gl.uniform2f(at.ctr, c.cx * dpr, c.cy * dpr);
      gl.uniform1f(at.f, c.f * dpr);
      gl.uniform1f(at.d, c.d);
      gl.uniform1f(at.spin, -t * 0.006);
      gl.uniform1f(at.globeA, 1 - smooth(END - 0.5, END + 0.5, t));
      gl.uniform1f(at.dive, clamp((t - DIVE[0]) / (DIVE[1] - DIVE[0])));
      gl.uniform1f(at.time, t);
      gl.uniform1f(at.light, light);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    },
    free: () => gl.getExtension('WEBGL_lose_context')?.loseContext(),
  };
}

/* ---------- камера и рисунки поверх шара ---------- */
/** map — середина карты на экране и её масштаб: камера садится ровно туда. */
function camera(t, W, H, map) {
  const turn = 1 - (1 - clamp(t / (START + 1.6))) ** 2.4;
  const lon = HOME[0] - 250 * (1 - turn), lat = lerp(12, HOME[1], smooth(1.5, START + 1.2, t));
  const F = vec(lon, lat), R = [-Math.sin(lon * RAD), Math.cos(lon * RAD), 0];
  const U = [F[1] * R[2] - F[2] * R[1], F[2] * R[0] - F[0] * R[2], F[0] * R[1] - F[1] * R[0]];
  const f = 1.6 * H;
  const radius = Math.min(H * 0.3, W * 0.36); // чтобы шар поместился и на узком экране
  const from = Math.sqrt(1 + (f / radius) ** 2) - 1;
  const to = f / (UNITS_PER_RADIAN * map.k);
  const z = ease(clamp((t - START) / (END - START)));
  const altitude = Math.exp(lerp(Math.log(from * lerp(1.12, 1, smooth(0, START, t))), Math.log(to), z));
  return { F, R, U, f, d: 1 + altitude, z, cx: lerp(W / 2, map.x, z), cy: lerp(H * 0.43, map.y, z) };
}

function project(c, P) {
  const v = [P[0] - c.F[0] * c.d, P[1] - c.F[1] * c.d, P[2] - c.F[2] * c.d];
  const depth = -dot(v, c.F);
  return { x: c.cx + (c.f * dot(v, c.R)) / depth, y: c.cy - (c.f * dot(v, c.U)) / depth, front: dot(P, c.F) * c.d > dot(P, P) };
}

/** Границы регионов прорисовываются на шаре. */
function drawBorders(ctx, c, t, borders, alpha) {
  if (alpha <= 0) return;
  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.strokeStyle = '#fff';
  ctx.shadowColor = '#3aa8ff';
  ctx.shadowBlur = 10;
  ctx.lineWidth = lerp(0.8, 1.6, c.z);
  const drawn = clamp((t - 3.4) / 2.4);
  for (const ring of borders) {
    ctx.beginPath();
    const n = Math.ceil(ring.length * drawn);
    for (let i = 0; i < n; i++) {
      const p = project(c, ring[i]);
      if (!p.front) continue;
      if (i) ctx.lineTo(p.x, p.y);
      else ctx.moveTo(p.x, p.y);
    }
    ctx.stroke();
  }
  ctx.restore();
}

function drawSparks(ctx, c, t, list, alpha) {
  if (alpha <= 0) return;
  ctx.save();
  ctx.globalCompositeOperation = 'lighter';
  ctx.fillStyle = '#ffd98a';
  for (const s of list) {
    const k = clamp((t - s.when) / 0.9);
    if (!k) continue;
    const p = project(c, s.at.map((v) => v * (1 + 0.22 * (1 - ease(k)))));
    if (dot(s.at, c.F) < 1 / c.d + 0.12) continue; // у горизонта точки не должны висеть в космосе
    ctx.globalAlpha = alpha * (k < 1 ? 1 : 0.8);
    ctx.beginPath();
    ctx.arc(p.x, p.y, lerp(3, 1.4, k), 0, 7);
    ctx.fill();
  }
  ctx.restore();
}

/** Кольцо с надписью вокруг шара. */
function drawOrbit(ctx, c, t, text, alpha) {
  if (alpha <= 0) return;
  const radius = c.f / Math.sqrt(c.d * c.d - 1), a = radius * 1.5, b = radius * 0.36;
  ctx.save();
  ctx.translate(c.cx, c.cy);
  ctx.rotate(-0.22);
  ctx.globalAlpha = alpha * 0.55;
  ctx.strokeStyle = '#5cc8ff';
  ctx.beginPath();
  ctx.ellipse(0, 0, a, b, 0, 0, Math.PI);
  ctx.stroke();
  ctx.font = '700 15px system-ui';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = '#dff4ff';
  ctx.shadowColor = '#3aa8ff';
  ctx.shadowBlur = 10;
  for (let i = 0; i < text.length; i++) {
    const g = (i / text.length) * Math.PI * 2 - t * 0.28;
    const front = Math.sin(g) > 0, x = a * Math.cos(g), y = b * Math.sin(g);
    if (!front && Math.hypot(x, y) < radius) continue; // за шаром
    ctx.save();
    ctx.translate(x, y);
    ctx.scale(Math.sin(g), 1);
    ctx.globalAlpha = alpha * (front ? 1 : 0.3);
    ctx.fillText(text[text.length - 1 - i], 0, -13);
    ctx.restore();
  }
  ctx.restore();
}

/** Пунктир от числа к Узбекистану и сигнал в Ташкенте. */
function drawLink(ctx, c, t, box, alpha) {
  const pin = project(c, TASHKENT);
  if (alpha <= 0 || !pin.front) return;
  const from = [box.x + box.width / 2, box.y - 4];
  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.strokeStyle = ctx.fillStyle = '#7fd4ff';
  ctx.lineWidth = 1.6;
  ctx.setLineDash([5, 6]);
  ctx.lineDashOffset = -t * 30;
  ctx.beginPath();
  ctx.moveTo(...from);
  ctx.quadraticCurveTo(lerp(from[0], pin.x, 0.2), pin.y, pin.x, pin.y);
  ctx.stroke();
  ctx.setLineDash([]);
  ctx.beginPath();
  ctx.arc(pin.x, pin.y, 4, 0, 7);
  ctx.fill();
  for (let i = 0; i < 3; i++) {
    const k = (t * 0.8 + i / 3) % 1;
    ctx.globalAlpha = alpha * (1 - k);
    ctx.beginPath();
    ctx.ellipse(pin.x, pin.y, 6 + 34 * k, (6 + 34 * k) * 0.75, 0, 0, 7);
    ctx.stroke();
  }
  ctx.restore();
}

/* ---------- показ ---------- */
const still = matchMedia('(prefers-reduced-motion: reduce)');
const isLight = () => document.documentElement.dataset.theme === 'light';
let running = null;

/** При посадке запускается обычное появление карты. */
const reveal = () => document.querySelector('.mapcard.m-year')?.classList.add('intro');

function overlay() {
  const root = document.createElement('div');
  root.className = 'globe';
  root.setAttribute('role', 'dialog');
  root.setAttribute('aria-label', t('Открытие отчёта 2026', 'Hisobot 2026 ochilishi'));
  root.innerHTML = `<div class="globe-sky"></div><canvas class="globe-earth" aria-hidden="true"></canvas><canvas class="globe-marks" aria-hidden="true"></canvas>
    <div class="globe-total" aria-hidden="true"><span>${t('Узбекистан', 'O‘zbekiston')} · 2026</span><b></b><span>${t('заявок за год', 'yillik arizalar soni')}</span></div>
    <button type="button" class="globe-skip">${t('Пропустить', 'O‘tkazib yuborish')}</button>`;
  document.body.append(root);
  document.body.classList.add('globe-open');
  root.querySelector('button').focus({ preventScroll: true });
  return root;
}

/**
 * page — обещание: после отрисовки страницы даёт { total, regions: [{ name, n }] }, null — показывать нечего.
 * Если движение отключено или устройство не тянет шар, карта открывается как обычно.
 * landed — вызывается один раз, когда карта показалась.
 */
export function playGlobe(page, landed = () => {}) {
  if (running) return running;
  if (still.matches || document.hidden) return page.then(reveal);
  running = run(page, landed).finally(() => { running = null; });
  return running;
}

async function run(page, landed) {
  let shown = false;
  const land = () => {
    if (shown) return;
    shown = true;
    reveal();
    landed();
  };
  const root = overlay();
  const [sky, earth, marks, total, skip] = root.children;
  const number = total.querySelector('b');
  let skipped = false, jump = () => { skipped = true; };
  const press = () => jump();
  const key = (e) => { if (e.key === 'Escape') press(); };
  skip.addEventListener('click', press);
  addEventListener('keydown', key);
  let globe = null;
  try {
    let data, images;
    try {
      // «Пропустить» работает и пока грузятся снимки
      [data, images] = await Promise.all([page, Promise.race([
        Promise.all(TEXTURES.map(([, file]) => loadImage(file))),
        new Promise((resolve) => { jump = () => { skipped = true; resolve(null); }; }),
      ])]);
      if (!data || !images || skipped) return;
      globe = renderer(earth, images);
    } catch (e) {
      console.warn('Заставка не открылась:', e);
      return;
    }
    document.querySelector('#uzmap')?.scrollIntoView({ block: 'center' });
    const borders = rings(), dots = sparks(data.regions);
    const ring = `${t('УЗБЕКИСТАН', 'O‘ZBEKISTON')}  •  ${fmt(data.total)} ${t('ЗАЯВОК', 'ARIZA')}  •  2026  •  `.repeat(2);
    const ctx = marks.getContext('2d');
    let t0, from;
    jump = () => { t0 = Math.min(t0, performance.now() / 1000 - END + 0.4); };
    await new Promise((done, fail) => {
      const frame = (ms) => {
        const map = document.getElementById('uzmap');
        if (!map || !root.isConnected) return done();
        const now = ms / 1000;
        t0 ??= now;
        const t = now - t0;
        if (t >= END + 0.8) return done();
        const W = innerWidth, H = innerHeight, dpr = Math.min(devicePixelRatio || 1, 1.5);
        for (const c of [earth, marks]) {
          if (c.width !== Math.round(W * dpr)) c.width = Math.round(W * dpr);
          if (c.height !== Math.round(H * dpr)) c.height = Math.round(H * dpr);
        }
        const m = map.getScreenCTM();
        const c = camera(t, W, H, { x: m.e + (m.a * SIZE[0]) / 2, y: m.f + (m.d * SIZE[1]) / 2, k: m.a });
        globe.draw(c, t, dpr, isLight() ? 1 : 0);
        sky.style.opacity = 1 - smooth(END - 0.5, END + 0.4, t);

        // число считается, потом летит к кнопке «Все бренды»
        number.textContent = fmt(Math.round(data.total * ease(clamp((t - 0.8) / 3.6))));
        total.style.opacity = smooth(0.5, 1.4, t) * (1 - smooth(END - 0.2, END + 0.2, t));
        const target = document.querySelector('.brandbar button small')?.getBoundingClientRect();
        if (t > START && target) {
          if (!from) {
            const r = total.getBoundingClientRect();
            from = { x: r.x + r.width / 2, y: r.y + r.height / 2 };
          }
          const k = ease(clamp((t - START) / (END - START)));
          Object.assign(total.style, {
            left: `${lerp(from.x, target.x + target.width / 2, k)}px`,
            top: `${lerp(from.y, Math.max(20, target.y + target.height / 2), k)}px`,
            bottom: 'auto',
            translate: '-50% -50%',
            scale: lerp(1, 0.13, k),
          });
        }

        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        ctx.clearRect(0, 0, W, H);
        const veil = 1 - 0.85 * Math.sin(Math.PI * clamp((t - DIVE[0]) / (DIVE[1] - DIVE[0])));
        drawBorders(ctx, c, t, borders, smooth(3.4, 4, t) * (1 - smooth(END - 0.2, END + 0.6, t)) * veil);
        drawSparks(ctx, c, t, dots, smooth(2, 2.4, t) * (1 - smooth(START + 1, START + 2.2, t)));
        drawOrbit(ctx, c, t, ring, smooth(1, 2, t) * (1 - smooth(START, START + 1.2, t)));
        drawLink(ctx, c, t, total.getBoundingClientRect(), smooth(1.6, 2.4, t) * (1 - smooth(START, START + 0.6, t)));

        if (t > END - 0.4) land();
        requestAnimationFrame(next);
      };
      const next = (ms) => {
        try {
          frame(ms);
        } catch (e) {
          fail(e);
        }
      };
      requestAnimationFrame(next);
    });
  } finally {
    removeEventListener('keydown', key);
    globe?.free();
    root.remove();
    document.body.classList.remove('globe-open');
    // после пропуска страница открывается как обычно; ошибка данных уходит вызвавшему
    if (await page) land();
  }
}
