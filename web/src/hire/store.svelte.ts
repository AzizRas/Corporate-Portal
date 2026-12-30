// Найм: общие данные (справочники), уведомления-«тосты» и помощники.
import { api, ApiError } from '../lib/api';
import { app } from '../lib/state.svelte';
import { ht, hg } from './h18n';

export interface Meta {
  role: 'admin' | 'recruiter' | 'hm' | 'none';
  statuses: any[]; reasons: any[]; sources: any[]; tags: any[]; fields: any[]; templates: any[]; holidays: any[]; team: any[];
  positions: { code: string; ru: string; uz: string }[]; departments: any[]; nodes?: { id: number; name: string; head_id: number | null }[];
  settings: { tz: string; workdays: number[]; hm_contacts: boolean; sla?: Record<string, number | null> };
}

export const hs = $state({ meta: null as Meta | null, toasts: [] as Toast[] });
export interface ToastAction { label: string; run: () => void }
export interface Toast { id: number; text: string; bad: boolean; actions?: ToastAction[] }
let seq = 0;

export async function loadMeta(): Promise<boolean> {
  try { hs.meta = await api.get<Meta>('/api/hire/meta'); return true; } catch { hs.meta = null; return false; }
}
export const isRec = () => hs.meta?.role === 'admin' || hs.meta?.role === 'recruiter';
export const isAdm = () => hs.meta?.role === 'admin';

/** A toast; with actions (e.g. «Отменить») it stays for `ms` and a click on an action closes it. */
export function toast(text: string, bad = false, actions?: ToastAction[], ms = 3500) {
  // the same message again replaces the old one; errors stay longer but also go away by themselves
  hs.toasts = hs.toasts.filter((t) => t.text !== text);
  const id = ++seq;
  hs.toasts.push({ id, text, bad, actions });
  setTimeout(() => { hs.toasts = hs.toasts.filter((t) => t.id !== id); }, bad && !actions ? Math.max(ms, 6000) : ms);
  if (hs.toasts.length > 3) hs.toasts = hs.toasts.slice(-3);
  return id;
}
export const dismiss = (id: number) => { hs.toasts = hs.toasts.filter((t) => t.id !== id); };

/** Сообщение об ошибке запроса на языке пользователя. */
export const errText = (e: unknown) => (e instanceof ApiError ? hg('hErr', e.code) : hg('hErr', 'x'));

// числовая дата одинакова в обоих языках: 30.12.2026 (узбекская запись браузера — 30/12/2026)
export const fmtDT = (d: string | Date) => new Date(d).toLocaleString('ru-RU', { timeZone: 'Asia/Tashkent', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });
export const fmtD = (d: string | Date) => new Date(d).toLocaleDateString('ru-RU', { timeZone: 'Asia/Tashkent' });
export const fullName = (a: { first_name?: string; last_name?: string }) => [a.last_name, a.first_name].filter(Boolean).join(' ') || '—';
export const posName = (code: string | null | undefined) => {
  const p = hs.meta?.positions.find((x) => x.code === code);
  return p ? (app.lang === 'uz' ? p.uz : p.ru) : '';
};
export type HireAiFailure = { provider: string; model: string; reason: string; status?: number; retry_at?: number };

export function hireAiFailureLines(failures: HireAiFailure[] = []) {
  const names: Record<string, string> = { openai: 'OpenAI', gemini: 'Gemini', anthropic: 'Claude', openrouter: 'OpenRouter', ollama: 'Ollama' };
  return failures.map((f) => {
    const model = [names[f.provider] ?? f.provider, f.model].filter(Boolean).join(' ');
    const status = f.status ? ` (HTTP ${f.status})` : '';
    const retry = f.retry_at ? ` · ${ht('aiRetryAfter')} ${fmtDT(new Date(f.retry_at))}` : '';
    return `${model} — ${ht(`aiFailure_${f.reason}`)}${status}${retry}`;
  });
}

export { ht, hg };

// доп. данные кандидата: подписи и ссылки (только http, tel и mailto — чужой текст в href не попадает)
export const EXTRA_KINDS = ['telegram', 'whatsapp', 'instagram', 'linkedin', 'website', 'phone2', 'email2', 'city', 'workplace', 'education', 'skills', 'languages', 'salary', 'other'] as const;
export const extraLabel = (k: string) => ht(`x_${k}`);
const web = (v: string) => (/^https?:\/\//i.test(v) ? v : `https://${v.replace(/^\/+/, '')}`);
export function extraHref(kind: string, value: string): string | null {
  const v = value.trim();
  const handle = v.replace(/^@/, '').replace(/^(?:https?:\/\/)?(?:www\.)?(?:t\.me|instagram\.com)\//i, '').replace(/[/?#].*$/, '');
  if (kind === 'telegram') return /^[A-Za-z0-9_]{4,32}$/.test(handle) ? `https://t.me/${handle}` : null;
  if (kind === 'instagram') return /^[A-Za-z0-9_.]{2,40}$/.test(handle) ? `https://instagram.com/${handle}` : null;
  if (kind === 'whatsapp') { if (/^(https?:\/\/)?(wa\.me|api\.whatsapp\.com|chat\.whatsapp\.com)/i.test(v)) return web(v); const d = v.replace(/\D/g, ''); return d.length >= 9 ? `https://wa.me/${d}` : null; }
  if (kind === 'linkedin' || kind === 'website') return /^[^\s]+\.[^\s]+$/.test(v) ? web(v) : null;
  if (kind === 'phone2') { const d = v.replace(/[^\d+]/g, ''); return d.length >= 7 ? `tel:${d}` : null; }
  if (kind === 'email2') return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v) ? `mailto:${v}` : null;
  return null;
}

// why a vacancy opens: a fixed list (HR form and a head's request), so reports can count replacements
export const OPENING_REASONS = [
  { ru: 'Новое место', uz: 'Yangi o‘rin', key: 'new' }, { ru: 'Замена ушедшего сотрудника', uz: 'Ketgan xodim o‘rniga', key: 'replace' },
  { ru: 'Сезонная / временная работа', uz: 'Mavsumiy / vaqtinchalik ish', key: 'season' }, { ru: 'Другое', uz: 'Boshqa', key: 'other' },
] as const;
