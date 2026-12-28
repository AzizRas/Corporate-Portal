// Фото и видео под спойлером: размыты (класс .spoil в chat.css, песок — spoiler-fx.ts), пока по ним не нажмут. Открытое остаётся открытым во всех окнах чата до перезагрузки.
type F = { id: number; spoiler?: boolean };
const shown: Record<number, boolean> = $state({});
export const hid = (f: F) => !!f.spoiler && !shown[f.id];
/** Как в Telegram, нажатие открывает весь альбом сразу */
export function reveal(files: F[]) { for (const f of files) if (f.spoiler) shown[f.id] = true; }
/** Адрес фото: пока оно скрыто, просим только размытое пятно — сам снимок до нажатия в браузер не попадает */
export const picSrc = (f: F, size: 's' | 'm', hidden = hid(f)) => `/api/chat/file/${f.id}?s=${hidden ? 'b' : size}`;
