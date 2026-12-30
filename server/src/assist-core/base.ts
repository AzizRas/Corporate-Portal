// Общее для интерфейса помощника и сервера: данные выпуска, расшифровка модели, сервисный центр по телефону.
/* eslint-disable @typescript-eslint/no-explicit-any */
export type D = Record<string, any>;

export function scByPhone(D: D, raw: string) {
  const d = String(raw || '').replace(/\D/g, '').slice(-9);
  if (d.length < 7) return null;
  for (const s of D.SC as any[]) { const p = s.people.find((x: any) => x.tel.endsWith(d) || d.endsWith(x.tel)); if (p) return { s, p }; }
  const e = (D.SC_EXTRA as any[]).find((x) => x.tel.endsWith(d) || d.endsWith(x.tel));
  return e ? { s: null, p: e } : null;
}

export function decodeModel(D: D, raw: string) {
  const m = String(raw || '').toUpperCase().replace(/[\s\-_.]/g, '').replace(/^SEVEN/, '7');
  if (!/^7[A-Z]/.test(m)) return null;
  const hit = (D.MODELS as any[]).find((x) => m.startsWith(x[0]));
  if (!hit) return { model: m, prefix: null as string | null };
  return { model: m, prefix: hit[0] as string, crm: hit[1] as string, app: hit[2] as string, note: (hit[3] || '') as string };
}
