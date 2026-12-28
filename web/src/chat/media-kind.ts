// Чем является сообщение без текста — «Фото», «Видео», «Альбом»… — одинаково для цитаты, панели ответа и закреплённого.
import { wt } from '../lib/w18n';
import { plainText } from './rich';

type F = { id: number; name?: string; mime?: string; voice?: boolean; as_doc?: boolean; spoiler?: boolean; mini?: string | null; w?: number | null; h?: number | null };
type Src = { body?: string | null; sticker?: unknown; poll?: unknown; file?: F | null; files?: F[] | null; n?: number };
export type Brief = { text: string; icon: string; label: string; thumb: F | null };

const img = (f?: F | null) => !!f && !f.as_doc && /^image\//.test(f.mime ?? '');
const vid = (f?: F | null) => !!f && !f.as_doc && /^video\//.test(f.mime ?? '');
/** Только фото и видео, показанные в ленте: такой пузырь — сам снимок, без полей */
export const isVisual = (files: F[]) => files.length > 0 && files.every((f) => img(f) || vid(f));

/** text — слова сообщения, label — вид вложения (когда слов нет), thumb — фото для миниатюры */
export function brief(m: Src | null | undefined): Brief {
  const f = m?.files?.[0] ?? m?.file ?? null, n = Number(m?.files?.length ?? m?.n ?? 1), text = plainText(String(m?.body ?? '')).replace(/\s+/g, ' ').trim();
  if (m?.sticker) return { text: '', icon: 'image', label: wt('ch_pv_sticker'), thumb: null };
  if (m?.poll) return { text: '', icon: 'chart', label: text ? `${wt('ch_pv_poll')}: ${text}` : wt('ch_pv_poll'), thumb: null };
  if (!f) return { text, icon: '', label: '', thumb: null };
  if (f.voice) return { text, icon: 'mic', label: wt('ch_pv_voice'), thumb: null };
  const thumb = img(f) ? f : null;
  if (n > 1 && (img(f) || vid(f))) return { text, icon: 'image', label: wt('ch_pv_album', { n }), thumb };
  if (img(f)) return { text, icon: 'image', label: wt('ch_pv_photo'), thumb };
  if (vid(f)) return { text, icon: 'video', label: wt('ch_pv_video'), thumb: null };
  if (/^audio\//.test(f.mime ?? '')) return { text, icon: 'audio', label: f.name ?? wt('ch_pv_audio'), thumb: null };
  return { text, icon: 'clip', label: f.name ?? wt('ch_pv_file'), thumb: null };
}

/** Свой цвет у каждого человека: имя, черта и фон цитаты (классы .nc0–.nc6 в chat.css) */
export const nameColor = (id: unknown) => `nc${Math.abs(Number(id) || 0) % 7}`;

const BOX = 430;
/** Место под фото до загрузки: вписываем в 430×430, узкие и мелкие чуть расширяем, чтобы поместились время и подпись */
export function photoBox(f: F, wide: boolean): string {
  if (!f.w || !f.h) return '';
  const w = Math.round(Math.max(Math.min(BOX, f.w, (BOX * f.w) / f.h), wide ? 260 : 140));
  const h = Math.round(Math.min(BOX, Math.max((w * f.h) / f.w, 72)));
  return `width:${w}px;aspect-ratio:${w}/${h}`;
}
/** Размытая копия под ещё не загруженным фото */
export const miniBg = (f: F) => (f.mini && /^data:image\/webp;base64,[\w+/=]+$/.test(f.mini) ? `background-image:url(${f.mini})` : '');
