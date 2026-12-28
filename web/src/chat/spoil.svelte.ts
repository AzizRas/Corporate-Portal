// Фото и видео под спойлером: размыты (класс .spoil в chat.css, песок — spoiler-fx.ts), пока по ним не нажмут. Открытое остаётся открытым, пока не вышли из этого чата.
type F = { id: number; spoiler?: boolean };
const shown: Record<number, boolean> = $state({});
export const hid = (f: F) => !!f.spoiler && !shown[f.id];
/** Как в Telegram, нажатие открывает весь альбом сразу */
export function reveal(files: F[]) { for (const f of files) if (f.spoiler) shown[f.id] = true; }
/** Вышли из чата — всё открытое снова скрыто, как в Telegram */
export function hideAll() { for (const id of Object.keys(shown)) delete shown[Number(id)]; }
/** Адрес фото: пока оно скрыто, просим только размытое пятно — сам снимок до нажатия в браузер не попадает */
export const picSrc = (f: F, size: 's' | 'm', hidden = hid(f)) => `/api/chat/file/${f.id}?s=${hidden ? 'b' : size}`;
