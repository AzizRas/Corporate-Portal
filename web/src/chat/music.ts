// Песня в чате: исполнитель и название — из имени файла («Исполнитель - Название.mp3»), длительность измеряет браузер отправителя.
export function trackOf(name: string): { title: string; performer: string } {
  const s = name.replace(/\.[a-z0-9]{2,4}$/i, '').replace(/_/g, ' ').replace(/\s+/g, ' ').trim();
  const m = /^(.+?)\s+[-–—]\s+(.+)$/.exec(s);
  return m ? { performer: m[1], title: m[2] } : { performer: '', title: s || name };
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
