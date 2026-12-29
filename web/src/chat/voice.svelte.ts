// Один плеер голосовых и музыки на весь чат, как в Telegram: сверху полоса с «назад / пауза / вперёд», автором и временем;
// по окончании сам включается следующее голосовое из очереди (те, что видны в чате).
export type VoiceItem = { id: number; msgId: number; channel: string; author: string; at: string; duration_ms?: number | null; waveform?: string | null; /** песня: в полосе сверху — название и исполнитель вместо автора */ music?: { title: string; performer: string } };

export const vp = $state({
  item: null as VoiceItem | null, queue: [] as VoiceItem[],
  playing: false, pos: 0, dur: 0, rate: 1, muted: false
});
let audio: HTMLAudioElement | null = null;
// скорость голосовых не переходит на музыку и обратно
const rates = { voice: 1, music: 1 };
const kindOf = (it: VoiceItem) => (it.music ? 'music' : 'voice');

function ensure(): HTMLAudioElement {
  if (audio) return audio;
  audio = new Audio();
  audio.preload = 'auto';
  audio.addEventListener('play', () => (vp.playing = true));
  audio.addEventListener('pause', () => (vp.playing = false));
  audio.addEventListener('timeupdate', () => (vp.pos = audio!.currentTime));
  audio.addEventListener('loadedmetadata', () => { if (Number.isFinite(audio!.duration)) vp.dur = audio!.duration; });
  audio.addEventListener('ended', () => { vp.playing = false; vp.pos = 0; if (!next()) close(); });
  return audio;
}
const durOf = (it: VoiceItem) => Math.max(0.1, (it.duration_ms ?? 0) / 1000 || 1);

export async function play(item: VoiceItem, queue?: VoiceItem[]) {
  const a = ensure();
  if (queue) vp.queue = queue;
  if (vp.item?.id === item.id) { if (a.paused) await a.play().catch(() => {}); else a.pause(); return; }
  vp.item = item; vp.pos = 0; vp.dur = item.music ? (item.duration_ms ?? 0) / 1000 : durOf(item); vp.rate = rates[kindOf(item)];
  a.src = `/api/chat/file/${item.id}`;
  a.playbackRate = vp.rate; a.muted = vp.muted;
  await a.play().catch(() => (vp.playing = false));
}
export function toggle() { if (!audio || !vp.item) return; if (audio.paused) void audio.play().catch(() => {}); else audio.pause(); }
export function seek(frac: number) {
  if (!audio || !vp.item) return;
  const t = Math.max(0, Math.min(1, frac)) * (vp.dur || durOf(vp.item));
  try { audio.currentTime = t; vp.pos = t; } catch { /* у файла нет индекса — перемотка недоступна */ }
}
function step(d: number): boolean {
  if (!vp.item) return false;
  const i = vp.queue.findIndex((x) => x.id === vp.item!.id);
  const nx = i < 0 ? null : vp.queue[i + d];
  if (!nx) return false;
  void play(nx);
  return true;
}
export const next = () => step(1);
export const prev = () => { if (audio && audio.currentTime > 2) { audio.currentTime = 0; return true; } return step(-1); };
export function cycleRate() { vp.rate = vp.rate === 1 ? 1.5 : vp.rate === 1.5 ? 2 : 1; if (vp.item) rates[kindOf(vp.item)] = vp.rate; if (audio) audio.playbackRate = vp.rate; }
export function toggleMute() { vp.muted = !vp.muted; if (audio) audio.muted = vp.muted; }
export function close() { audio?.pause(); if (audio) audio.removeAttribute('src'); vp.item = null; vp.playing = false; vp.pos = 0; }
