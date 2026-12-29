// Вложения, ждущие отправки: общее для поля чата и комментариев к посту канала.
import type { Edit } from './image-edit';

/** src и edit — исходник и правки: повторное «Редактировать» продолжает с того же места, а не с готовой картинки */
export type Pending = { file: File; url: string | null; spoiler?: boolean; src?: File; edit?: Edit };
export const MAX_FILES = 10;

export const isMedia = (x: Pending) => /^(image|video)\//.test(x.file.type);
/** GIF не правим — пропала бы анимация */
export const canEdit = (x: Pending) => /^image\/(jpeg|png|webp)$/.test(x.file.type);
export const toPending = (file: File): Pending => ({ file, url: /^image\//.test(file.type) ? URL.createObjectURL(file) : null });
export const dropPending = (list: Pending[]) => { for (const x of list) if (x.url) URL.revokeObjectURL(x.url); };
export function patchPending(list: Pending[], i: number, p: Partial<Pending>): Pending[] {
  return list.map((x, k) => {
    if (k !== i) return x;
    if (!p.file) return { ...x, ...p };
    dropPending([x]);
    return { ...x, ...p, url: toPending(p.file).url };
  });
}
/** Что принимает сервер (chat.ts: ALLOWED_EXT, 10 МБ на файл, 40 МБ вместе): лишнее отсеиваем до загрузки и сразу называем причину. */
export const FILE_ACCEPT = '.jpg,.jpeg,.png,.gif,.webp,.pdf,.doc,.docx,.xls,.xlsx,.ppt,.pptx,.txt,.csv,.zip,.mp3,.ogg,.wav,.mp4,.webm,.m4a';
const EXT = new Set(FILE_ACCEPT.split(','));
const MB = 1024 * 1024;
export type Refused = 'type' | 'size' | 'count' | null;
export function takeFiles(list: File[], now: { file: File }[]): { ok: File[]; why: Refused; name: string } {
  let total = now.reduce((n, x) => n + x.file.size, 0), why: Refused = null, name = '';
  const ok: File[] = [];
  for (const f of list) {
    const bad: Refused = !EXT.has('.' + (f.name.split('.').pop() ?? '').toLowerCase()) ? 'type'
      : f.size > 10 * MB || total + f.size > 40 * MB ? 'size' : now.length + ok.length >= MAX_FILES ? 'count' : null;
    if (bad) { if (!why) { why = bad; name = f.name; } continue; }
    ok.push(f); total += f.size;
  }
  return { ok, why, name };
}
/** Текст отказа: ключ словаря и имя файла. */
export const REFUSED = { type: 'ch_bad_type', size: 'ch_big_file', count: 'ch_max_files' } as const;
export const pastedFiles = (e: ClipboardEvent) => [...(e.clipboardData?.items ?? [])].filter((it) => it.kind === 'file').map((it) => it.getAsFile()).filter((f): f is File => !!f);

export type SendOpts = { caption: string; group: boolean; asDoc: boolean };
/** Формы для загрузки: альбомом — одна, без группировки — по одной на файл (подпись у первой). Поля ставим раньше файлов. */
export function mediaForms(list: Pending[], o: SendOpts, replyTo?: number, quote?: string): FormData[] {
  const mk = (files: Pending[], cap: string) => {
    const fd = new FormData(); fd.append('body', cap);
    if (replyTo) { fd.append('reply_to', String(replyTo)); if (quote) fd.append('reply_quote', quote); }
    if (o.asDoc) fd.append('as_doc', '1');
    const hidden = files.flatMap((x, i) => (x.spoiler && isMedia(x) ? [i] : []));
    if (hidden.length && !o.asDoc) fd.append('spoiler', hidden.join(','));
    for (const x of files) fd.append('file', x.file, x.file.name);
    return fd;
  };
  return o.group || list.length === 1 ? [mk(list, o.caption)] : list.map((x, i) => mk([x], i === 0 ? o.caption : ''));
}
