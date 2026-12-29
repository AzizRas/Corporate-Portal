// Песня в чате: исполнитель и название — из имени файла («Исполнитель - Название.mp3»), длительность измеряет браузер отправителя.
export function trackOf(name: string): { title: string; performer: string } {
  const s = name.replace(/\.[a-z0-9]{2,4}$/i, '').replace(/_/g, ' ').replace(/\s+/g, ' ').trim();
  const m = /^(.+?)\s+[-–—]\s+(.+)$/.exec(s);
  return m ? { performer: m[1], title: m[2] } : { performer: '', title: s || name };
}

/* Порядок воспроизведения музыки, как в Telegram: обычный, обратный, вперемешку; повтор — нет, одна песня, весь список */
export type Order = 'normal' | 'reverse' | 'shuffle';
export type Repeat = 'off' | 'one' | 'all';
/** Перемешанный список: текущая песня первая, остальные в случайном порядке. */
export function shuffled(ids: number[], first: number, rnd: () => number = Math.random): number[] {
  const rest = ids.filter((x) => x !== first);
  for (let i = rest.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [rest[i], rest[j]] = [rest[j], rest[i]]; }
  return ids.includes(first) ? [first, ...rest] : rest;
}
/** Соседняя песня: d = 1 — следующая, −1 — предыдущая; null — идти некуда. «Весь список» замыкает его в круг. */
export function neighbour(ids: number[], cur: number, d: 1 | -1, order: Order, repeat: Repeat, mixed: number[]): number | null {
  const seq = order === 'reverse' ? [...ids].reverse() : order === 'shuffle' ? mixed : ids;
  const i = seq.indexOf(cur);
  if (i < 0) return null;
  return seq[i + d] ?? (repeat === 'all' ? seq[(i + d + seq.length) % seq.length] : null);
}

/** Длительность аудиофайла в мс; 0 — браузер не смог её узнать (отправке это не мешает). */
function msOf(f: File): Promise<number> {
  return new Promise((done) => {
    const url = URL.createObjectURL(f), a = new Audio();
    const end = (ms: number) => { clearTimeout(t); a.onloadedmetadata = a.onerror = null; a.removeAttribute('src'); URL.revokeObjectURL(url); done(ms); };
    const t = setTimeout(() => end(0), 3000);
    a.preload = 'metadata';
    a.onloadedmetadata = () => end(Number.isFinite(a.duration) ? Math.round(a.duration * 1000) : 0);
    a.onerror = () => end(0);
    a.src = url;
  });
}
/** Значение поля audio_ms: длительности по порядку файлов через запятую; null — музыки среди файлов нет. */
export async function audioMs(files: File[]): Promise<string | null> {
  const isAudio = (f: File) => /\.(mp3|m4a|ogg|wav)$/i.test(f.name);
  if (!files.some(isAudio)) return null;
  return (await Promise.all(files.map((f) => (isAudio(f) ? msOf(f) : 0)))).join(',');
}
