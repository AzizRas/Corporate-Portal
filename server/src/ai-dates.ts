// Даты в живой речи: «ertaga», «juma kuni», «25-yanvar», «с 1 по 10 января», «до пятницы», «3 kunga». Без модели.
import { flat } from './ai-actions.js';

const MONTHS: RegExp[] = [/^yanv/, /^fevr/, /^mart(?!in)/, /^apr/, /^may(?:a|da|ga|dan|gacha|ning)?$/, /^iyun/, /^iyul/, /^avg/, /^sent/, /^okt/, /^noy/, /^dek/];
const DAYS: RegExp[] = [/^(?:dushanba|ponedelnik)/, /^(?:seshanba|vtornik)/, /^(?:chorshanba|sred[aeu]$)/, /^(?:payshanba|chetverg)/, /^(?:juma(?:da|ga|ni|gacha|dan)?$|pyatni)/, /^(?:shanba|subot)/, /^(?:yakshanba|voskresen)/];
const REL: [RegExp, number][] = [[/^(?:bugun|segodnya)/, 0], [/^(?:ertaga|ertadan|zavtra)/, 1], [/^(?:indin|poslezavtra)/, 2]];
const TILL_BEFORE = new Set(['do', 'k', 'ko', 'na', 'v', 'vo', 's', 'so', 'po']);

export const addDays = (day: string, n: number) => new Date(Date.parse(day + 'T00:00:00Z') + n * 86_400_000).toISOString().slice(0, 10);
export interface Found { day: string; at: number; end: number; till: boolean }

export function findDates(text: string, today: string): { dates: Found[]; days: number } {
  const t = [...text.matchAll(/\d{1,2}\.\d{1,2}(?:\.\d{4})?|\d+|\p{L}[\p{L}'’‘ʻʼ`]*/gu)].map((m) => ({ s: m[0], w: flat(m[0]), at: m.index, end: m.index + m[0].length }));
  const out: Found[] = [], y = Number(today.slice(0, 4)), dow = new Date(today + 'T00:00:00Z').getUTCDay() || 7;
  let days = 0;
  const make = (d: number, m: number, year?: number): string | null => {
    for (const yy of year ? [year] : [y, y + 1]) {
      const day = `${yy}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`, ok = new Date(day + 'T00:00:00Z');
      if (Number.isNaN(ok.getTime()) || ok.toISOString().slice(0, 10) !== day) return null;
      if (year || day >= today) return day;
    }
    return null;
  };
  const push = (day: string | null, a: number, b: number) => {
    if (!day) return;
    let at = t[a].at, end = t[b].end, till = /gacha$/.test(t[b].w);
    if (t[b + 1] && /^(?:gacha|kun|kuni|kunga|kunigacha|chislo|goda)$/.test(t[b + 1].w)) { till ||= /gacha$/.test(t[b + 1].w); end = t[b + 1].end; }
    if (a && TILL_BEFORE.has(t[a - 1].w)) { till ||= ['do', 'k', 'ko', 'po'].includes(t[a - 1].w); at = t[a - 1].at; }
    out.push({ day, at, end, till });
  };
  t.forEach((x, i) => {
    const dot = /^(\d{1,2})\.(\d{1,2})(?:\.(\d{4}))?$/.exec(x.s);
    if (dot) return push(make(+dot[1], +dot[2], dot[3] ? +dot[3] : undefined), i, i);
    if (/^\d{1,2}$/.test(x.s)) {
      if (t[i + 1] && /^(?:kunga|kunlik|dney|dnya|den)$/.test(t[i + 1].w)) { days = +x.s; return; }
      // «1-10 yanvar», «с 1 по 10 января», «1 dan 10 yanvargacha»: у первого числа месяц стоит дальше
      const j = [1, 2, 3].find((k) => t[i + k] && MONTHS.some((r) => r.test(t[i + k].w)) && t.slice(i + 1, i + k).every((z, n) => (/^\d{1,2}$/.test(z.s) && n === k - 2) || ['po', 'dan', 'do'].includes(z.w)));
      if (j) push(make(+x.s, MONTHS.findIndex((r) => r.test(t[i + j].w)) + 1), i, j === 1 ? i + 1 : i);
      return;
    }
    const rel = REL.find(([r]) => r.test(x.w));
    if (rel) return push(addDays(today, rel[1]), i, i);
    const d = DAYS.findIndex((r) => r.test(x.w));
    if (d >= 0) push(addDays(today, ((d + 1 - dow + 6) % 7) + 1), i, i);      // ближайший такой день, но не сегодня
  });
  return { dates: out, days };
}
