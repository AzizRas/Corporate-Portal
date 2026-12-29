// Сами сигналы (выбраны 2026-12-29): в чате — «Puls», короткий мягкий щелчок; в уведомлениях — «Imzo», дерево с лёгким колокольчиком.
// Файлов нет: каждый сигнал один раз собирается из слоёв в память. Модуль грузится отдельно, чтобы не утяжелять старт.
import type { Sound } from './sound';
const SR = 44100;
type Voice = (c: BaseAudioContext, out: AudioNode, f: number, at: number, len: number, g: number) => void;

function env(c: BaseAudioContext, at: number, attack: number, len: number, g: number) {
  const n = c.createGain();
  n.gain.setValueAtTime(0.0001, at);
  n.gain.exponentialRampToValueAtTime(Math.max(g, 0.0002), at + attack);
  n.gain.exponentialRampToValueAtTime(0.0001, at + Math.max(len, attack + 0.01));
  return n;
}
function osc(c: BaseAudioContext, out: AudioNode, f: number, at: number, attack: number, len: number, g: number) {
  const s = c.createOscillator();
  s.frequency.value = f; s.connect(env(c, at, attack, len, g)).connect(out);
  s.start(at); s.stop(at + len + 0.05);
  return s;
}
/** Шум с постоянным зерном: сигнал всегда одинаковый. */
function grain(n: number, seed: number) {
  const x = new Float32Array(n);
  for (let i = 0; i < n; i++) { seed = (seed * 16807) % 2147483647; x[i] = seed / 1073741823.5 - 1; }
  return x;
}
/** Короткий щелчок удара. */
function tap(c: BaseAudioContext, out: AudioNode, at: number, len: number, g: number, from: number, to: number, q: number) {
  const n = Math.ceil((len + 0.05) * SR), b = c.createBuffer(1, n, SR), s = c.createBufferSource(), l = c.createBiquadFilter();
  b.copyToChannel(grain(n, 4242), 0); s.buffer = b;
  l.type = 'bandpass'; l.Q.value = q; l.frequency.setValueAtTime(from, at); l.frequency.exponentialRampToValueAtTime(to, at + len);
  s.connect(l).connect(env(c, at, 0.001, len, g)).connect(out); s.start(at);
}
const imzo: Voice = (c, out, f, at, len, g) => {
  osc(c, out, f, at, 0.004, len, g);
  osc(c, out, f * 4, at, 0.002, len * 0.18, g * 0.16);
  osc(c, out, f / 2, at, 0.008, len * 0.5, g * 0.22);
  const bell = osc(c, out, f * 2, at, 0.004, len * 0.7, g * 0.12), m = c.createOscillator(), depth = c.createGain();
  m.frequency.value = f * 7; depth.gain.setValueAtTime(f * 5.6, at); depth.gain.exponentialRampToValueAtTime(0.01, at + 0.15);
  m.connect(depth).connect(bell.frequency); m.start(at); m.stop(at + len + 0.05);
  tap(c, out, at, 0.018, g * 0.25, 2600, 1800, 1.2);
};
const puls: Voice = (c, out, f, at, len, g) => {
  const s = osc(c, out, f, at, 0.003, len, g);
  s.frequency.setValueAtTime(f * 1.8, at); s.frequency.exponentialRampToValueAtTime(f, at + 0.045);
  osc(c, out, f / 2, at, 0.005, len * 0.7, g * 0.3);
  tap(c, out, at, 0.01, g * 0.18, 3200, 2400, 1);
};

// room — длина отзвука, wet — его доля, lp — срез верхов, level — громкость (chat тише уведомлений); нота: [частота, начало, длина, сила, панорама]
type Spec = { voice: Voice; room: number; wet: number; lp: number; level: number; notes: [number, number, number, number, number][] };
const SPECS: Record<Sound, Spec> = {
  sent: { voice: puls, room: 0.4, wet: 0.072, lp: 7000, level: 0.08, notes: [[640, 0, 0.09, 0.8, 0]] },
  in: { voice: puls, room: 0.4, wet: 0.072, lp: 7000, level: 0.1, notes: [[400, 0, 0.13, 0.8, 0]] },
  msg: { voice: imzo, room: 0.7, wet: 0.35, lp: 9000, level: 0.2, notes: [[659.3, 0, 0.4, 0.75, -0.15], [987.8, 0.12, 0.6, 0.85, 0.15]] },
  urgent: { voice: imzo, room: 0.7, wet: 0.35, lp: 9000, level: 0.3, notes: [[440, 0, 0.35, 0.8, -0.2], [659.3, 0.13, 0.35, 0.8, 0], [987.8, 0.26, 0.4, 0.9, 0.2], [659.3, 0.52, 0.35, 0.8, 0], [987.8, 0.65, 0.4, 0.9, 0.1], [1318.5, 0.78, 0.8, 0.9, 0]] },
};

function room(c: BaseAudioContext, len: number) {
  const n = Math.ceil(len * SR), ir = c.createBuffer(2, n, SR);
  for (let h = 0; h < 2; h++) {
    const x = grain(n, h ? 991 : 177);
    let y = 0;
    for (let j = 0; j < n; j++) { const u = j / n; y += (x[j] - y) * (0.55 - 0.4 * u); x[j] = y * (1 - u) ** 3 * Math.min(1, j / 300); }
    ir.copyToChannel(x, h);
  }
  return ir;
}
async function build(kind: Sound): Promise<AudioBuffer> {
  const s = SPECS[kind], len = Math.max(...s.notes.map((n) => n[1] + n[2])) + 0.2 + s.room;
  const c = new OfflineAudioContext(2, Math.ceil(len * SR), SR);
  const lp = c.createBiquadFilter(), bus = c.createGain(), echo = c.createConvolver(), wet = c.createGain();
  lp.type = 'lowpass'; lp.frequency.value = s.lp; lp.Q.value = 0.5; lp.connect(c.destination);
  echo.buffer = room(c, s.room); wet.gain.value = s.wet;
  bus.connect(lp); bus.connect(echo).connect(wet).connect(lp);
  for (const [f, at, d, g, pan] of s.notes) { const p = c.createStereoPanner(); p.pan.value = pan; p.connect(bus); s.voice(c, p, f, at + 0.005, d, g); }
  const b = await c.startRendering(), ch = [b.getChannelData(0), b.getChannelData(1)], win = 2205;
  // выравниваем громкость по самому громкому отрезку в 50 мс
  let loud = 1e-6, peak = 1e-6;
  for (let p = 0; p < b.length; p += win) {
    let e = 0;
    for (const x of ch) for (let j = p; j < Math.min(b.length, p + win); j++) { e += (x[j] * x[j]) / 2; peak = Math.max(peak, Math.abs(x[j])); }
    loud = Math.max(loud, Math.sqrt(e / win));
  }
  const k = Math.min(s.level / loud, 0.95 / peak);
  for (const x of ch) for (let j = 0; j < x.length; j++) x[j] *= k;
  return b;
}
const ready: Partial<Record<Sound, Promise<AudioBuffer>>> = {};
export const soundBuffer = (kind: Sound) => (ready[kind] ??= build(kind).catch((e) => { delete ready[kind]; throw e; }));
/** Собрать заранее, чтобы первый сигнал не опоздал. */
export const warm = () => Promise.all((Object.keys(SPECS) as Sound[]).map(soundBuffer));
