// Личный фон шапки на главной: уменьшаем изображение прямо в браузере и отправляем JPEG.
import { api } from './api';

const MAX_W = 1920, MAX_H = 1440, MAX_CHARS = 900_000;   // data URL вместе с JSON должен пройти лимит тела запроса в 1 МБ

export async function uploadCover(file: File): Promise<void> {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = url; });
    let k = Math.min(1, MAX_W / img.width, MAX_H / img.height), data = '';
    for (const quality of [0.85, 0.75, 0.65, 0.55, 0.5]) {
      const c = document.createElement('canvas'); c.width = Math.max(1, Math.round(img.width * k)); c.height = Math.max(1, Math.round(img.height * k));
      const g = c.getContext('2d')!;
      g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height);      // прозрачный PNG в JPEG иначе станет чёрным
      g.drawImage(img, 0, 0, c.width, c.height);
      data = c.toDataURL('image/jpeg', quality);
      if (data.length <= MAX_CHARS) break;
      k *= 0.85;
    }
    await api.post('/api/me/cover', { data });
  } finally { URL.revokeObjectURL(url); }
}
