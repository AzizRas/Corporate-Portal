// Один плеер голосовых и музыки на весь чат, как в Telegram: сверху полоса с «назад / пауза / вперёд», автором и временем;
// по окончании сам включается следующее голосовое из очереди (те, что видны в чате).
import { neighbour, shuffled, type Order, type Repeat } from './music';
export type VoiceItem = { id: number; msgId: number; channel: string; author: string; at: string; duration_ms?: number | null; waveform?: string | null; /** песня: в полосе сверху — название и исполнитель вместо автора */ music?: { title: string; performer: string } };

// громкость, порядок и повтор помним на этом устройстве
const KEY = 'chat-player';
const saved: { volume?: number; order?: Order; repeat?: Repeat } = (() => { try { return JSON.parse(localStorage.getItem(KEY) ?? '{}') ?? {}; } catch { return {}; } })();

export const vp = $state({
  item: null as VoiceItem | null, queue: [] as VoiceItem[],
  playing: false, pos: 0, dur: 0, rate: 1, muted: false,
  volume: typeof saved.volume === 'number' && saved.volume >= 0 && saved.volume <= 1 ? saved.volume : 1,
  order: (['normal', 'reverse', 'shuffle'].includes(saved.order!) ? saved.order : 'normal') as Order,
  repeat: (['off', 'one', 'all'].includes(saved.repeat!) ? saved.repeat : 'off') as Repeat,
  mixed: [] as number[]   // порядок «вперемешку»: номера файлов
});
let audio: HTMLAudioElement | null = null;
// скорость голосовых не переходит на музыку и обратно
const rates = { voice: 1, music: 1 }, lastRate = { voice: 1.5, music: 1.5 };
const remember = () => { try { localStorage.setItem(KEY, JSON.stringify({ volume: vp.volume, order: vp.order, repeat: vp.repeat })); } catch { /* приватный режим */ } };
const kindOf = (it: VoiceItem) => (it.music ? 'music' : 'voice');

function ensure(): HTMLAudioElement {
  if (audio) return audio;
  audio = new Audio();
  audio.preload = 'auto';
  audio.addEventListener('play', () => (vp.playing = true));
  audio.addEventListener('pause', () => (vp.playing = false));
  audio.addEventListener('timeupdate', () => (vp.pos = audio!.currentTime));
  audio.addEventListener('loadedmetadata', () => { if (Number.isFinite(audio!.duration)) vp.dur = audio!.duration; });
  audio.addEventListener('ended', () => { 
    vp.pos = 0;
    // повтор одной песни; «весь список» из одной песни — то же самое
    if (vp.item?.music && (vp.repeat === 'one' || (vp.repeat === 'all' && vp.queue.length < 2))) { audio!.currentTime = 0; void audio!.play().catch(() => {}); return; }
    vp.playing = false;
    if (!next()) close();
  });
  return audio;
}
const durOf = (it: VoiceItem) => Math.max(0.1, (it.duration_ms ?? 0) / 1000 || 1);

export async function play(item: VoiceItem, queue?: VoiceItem[]) {
  const a = ensure();
  if (queue) setQueue(queue, item.id);
  if (vp.item?.id === item.id) { if (a.paused) await a.play().catch(() => {}); else a.pause(); return; }
  vp.item = item; vp.pos = 0; vp.dur = item.music ? (item.duration_ms ?? 0) / 1000 : durOf(item); vp.rate = rates[kindOf(item)];
  a.src = `/api/chat/file/${item.id}`;
  a.playbackRate = vp.rate; a.muted = vp.muted; a.volume = vp.volume;
  await a.play().catch(() => (vp.playing = false));
}
export function toggle() { if (!audio || !vp.item) return; if (audio.paused) void audio.play().catch(() => {}); else audio.pause(); }
export function seek(frac: number) {
  if (!audio || !vp.item) return;
  const t = Math.max(0, Math.min(1, frac)) * (vp.dur || durOf(vp.item));
  try { audio.currentTime = t; vp.pos = t; } catch { /* у файла нет индекса — перемотка недоступна */ }
}
/** Очередь меняется — «вперемешку» собираем заново, начиная с играющей песни. */
export function setQueue(list: VoiceItem[], cur: number) {
  const same = list.length === vp.mixed.length && list.every((x) => vp.mixed.includes(x.id));
  vp.queue = list;
  if (!same) vp.mixed = shuffled(list.map((x) => x.id), cur);
}
/** Кто заиграет после «вперёд» или «назад»; порядок и повтор действуют только на музыку. */
export function beside(d: 1 | -1): VoiceItem | null {
  const it = vp.item;
  if (!it) return null;
  const id = neighbour(vp.queue.map((x) => x.id), it.id, d, it.music ? vp.order : 'normal', it.music ? vp.repeat : 'off', vp.mixed);
  return id == null ? null : vp.queue.find((x) => x.id === id) ?? null;
}
function step(d: 1 | -1): boolean {
  if (!vp.item) return false;
  const nx = beside(d);
  if (!nx || nx.id === vp.item.id) return false;
  void play(nx);
  return true;
}
export const next = () => step(1);
export const prev = () => { if (audio && audio.currentTime > 2) { audio.currentTime = 0; return true; } return step(-1); };
export function setRate(r: number) {
  vp.rate = Math.round(Math.max(0.5, Math.min(2.5, r)) * 10) / 10;
  if (vp.item) { const k = kindOf(vp.item); rates[k] = vp.rate; if (vp.rate !== 1) lastRate[k] = vp.rate; }
  if (audio) audio.playbackRate = vp.rate;
}
export const cycleRate = () => setRate(vp.rate === 1 ? 1.5 : vp.rate === 1.5 ? 2 : 1);
/** Кнопка в полосе: обычная скорость и последняя выбранная — по очереди. */
export const toggleRate = () => setRate(vp.rate === 1 && vp.item ? lastRate[kindOf(vp.item)] : 1);
export function setVolume(v: number) {
  vp.volume = Math.max(0, Math.min(1, v)); vp.muted = false;
  if (audio) { audio.volume = vp.volume; audio.muted = false; }
  remember();
}
export function setOrder(o: Order) {
  vp.order = vp.order === o ? 'normal' : o;   // повторный выбор возвращает обычный порядок
  if (vp.order === 'shuffle' && vp.item) vp.mixed = shuffled(vp.queue.map((x) => x.id), vp.item.id);
  remember();
}
export function cycleRepeat() { vp.repeat = vp.repeat === 'off' ? 'all' : vp.repeat === 'all' ? 'one' : 'off'; remember(); }
export function toggleMute() { if (!vp.volume) { setVolume(1); return; } vp.muted = !vp.muted; if (audio) audio.muted = vp.muted; }
export function close() { audio?.pause(); if (audio) audio.removeAttribute('src'); vp.item = null; vp.playing = false; vp.pos = 0; }
