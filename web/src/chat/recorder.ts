// Запись голосового: микрофон → MediaRecorder; заодно меряем громкость, чтобы нарисовать волну, как в Telegram.
import { audioMs } from './music';
export type VoiceResult = { blob: Blob; ext: string; duration_ms: number; waveform: string };
export type Recording = { stop: () => Promise<VoiceResult | null>; cancel: () => void; level: () => number; elapsed: () => number };

const pickType = (): { mime: string; ext: string } => {
  const can = (t: string) => typeof MediaRecorder !== 'undefined' && MediaRecorder.isTypeSupported?.(t);
  if (can('audio/webm;codecs=opus')) return { mime: 'audio/webm;codecs=opus', ext: 'webm' };
  if (can('audio/ogg;codecs=opus')) return { mime: 'audio/ogg;codecs=opus', ext: 'ogg' };
  if (can('audio/mp4')) return { mime: 'audio/mp4', ext: 'm4a' };
  return { mime: '', ext: 'webm' };
};

export const canRecord = () => typeof navigator !== 'undefined' && !!navigator.mediaDevices?.getUserMedia && typeof MediaRecorder !== 'undefined';

/** Волна: до 64 столбиков 0..31, нормированных по самому громкому месту */
export function toWaveform(levels: number[], n = 64): string {
  if (!levels.length) return '';
  const out: number[] = [];
  for (let i = 0; i < Math.min(n, levels.length); i++) {
    const from = Math.floor((i * levels.length) / Math.min(n, levels.length)), to = Math.max(from + 1, Math.floor(((i + 1) * levels.length) / Math.min(n, levels.length)));
    out.push(Math.max(...levels.slice(from, to)));
  }
  const max = Math.max(...out, 0.0001);
  return out.map((v) => Math.round((v / max) * 31)).join(',');
}

export async function startRecording(): Promise<Recording> {
  const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
  const { mime, ext } = pickType();
  const rec = new MediaRecorder(stream, mime ? { mimeType: mime } : undefined);
  const chunks: Blob[] = [], levels: number[] = [];
  const ctx = new AudioContext();
  const an = ctx.createAnalyser(); an.fftSize = 512;
  ctx.createMediaStreamSource(stream).connect(an);
  const buf = new Uint8Array(an.fftSize);
  let cur = 0;
  const tick = setInterval(() => {
    an.getByteTimeDomainData(buf);
    let sum = 0; for (const v of buf) sum += ((v - 128) / 128) ** 2;
    cur = Math.sqrt(sum / buf.length); levels.push(cur);
  }, 100);
  const started = performance.now();
  rec.ondataavailable = (e) => { if (e.data.size) chunks.push(e.data); };
  rec.start(250);
  const release = () => { clearInterval(tick); stream.getTracks().forEach((t) => t.stop()); void ctx.close().catch(() => {}); };
  return {
    level: () => cur,
    elapsed: () => performance.now() - started,
    cancel: () => { try { rec.stop(); } catch { /* уже остановлен */ } release(); },
    stop: () => new Promise((resolve) => {
      const duration_ms = Math.round(performance.now() - started);
      rec.onstop = () => {
        release();
        if (duration_ms < 700 || !chunks.length) return resolve(null);   // случайное нажатие — не отправляем
        resolve({ blob: new Blob(chunks, { type: (mime || 'audio/webm').split(';')[0] }), ext, duration_ms, waveform: toWaveform(levels) });
      };
      try { rec.stop(); } catch { release(); resolve(null); }
    })
  };
}

/** Загрузка с ходом выполнения (fetch его не даёт); у песен вместе с файлом уходит длительность */
export async function uploadWithProgress(url: string, fd: FormData, onPct: (p: number) => void): Promise<any> {
  const ms = fd.has('voice') ? null : await audioMs(fd.getAll('file').filter((f): f is File => f instanceof File));
  if (ms) fd.append('audio_ms', ms);
  return new Promise((resolve, reject) => {
    const x = new XMLHttpRequest();
    x.open('POST', url); x.withCredentials = true; x.responseType = 'json';
    x.upload.onprogress = (e) => { if (e.lengthComputable) onPct(Math.round((e.loaded / e.total) * 100)); };
    x.onload = () => (x.status >= 200 && x.status < 300 ? resolve(x.response) : reject(Object.assign(new Error('upload'), { status: x.status, code: x.response?.error ?? 'error', body: x.response })));
    x.onerror = () => reject(Object.assign(new Error('network'), { status: 0, code: 'network' }));
    x.send(fd);
  });
}
