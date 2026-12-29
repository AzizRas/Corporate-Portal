// Что ждёт решения руководителя: отпуска, выходные, отметки прихода и их исправления — одним списком (главная, «Входящие», «Моя команда»).
// Решает по-прежнему сервер: сюда попадает только то, что этому человеку можно согласовать.
import { api, ApiError } from './api';
import { app } from './state.svelte';
import { fmtDate, fmtDay, fmtTime } from './format';
import { navHubs } from './nav';

export interface Ask { key: string; kind: 'leave' | 'off' | 'mark' | 'fix' | 'early'; uid: number | null; name: string; title: string; sub: string; text: string; icon: string; tone: number; day: string; facts: [string, string][]; photo?: string; decide: (yes: boolean) => Promise<unknown> }

const T = (ru: string, uz: string) => (app.lang === 'uz' ? uz : ru);
const day = (d: string) => fmtDate(`${d.slice(0, 10)}T12:00:00Z`);
const dm = (d: string) => fmtDay(`${d.slice(0, 10)}T12:00:00Z`);
const shift = (n: number) => new Date(Date.now() + n * 864e5).toLocaleDateString('sv-SE');
const WHY: Record<string, [string, string]> = { health: ['Плохо себя чувствует', 'Sog‘lig‘i yomon'], family: ['Семейные обстоятельства', 'Oilaviy sabab'], work: ['По работе вне офиса', 'Ish bilan ofisdan tashqarida'], boss: ['Говорит, что вы разрешили', 'Siz ruxsat berganingizni aytyapti'], other: ['Другое', 'Boshqa'] };
const leads = () => navHubs().some((h) => h.id === 'team');
// админ без своей команды решает за тех, у кого нет руководителя
export const canDecide = () => leads() || !!app.user?.roles.includes('admin');

export async function loadAsks(): Promise<{ items: Ask[]; failed: boolean }> {
  if (!canDecide()) return { items: [], failed: false };
  let failed = false;
  // нет права (403) — просто нечего показывать; остальные сбои не должны выглядеть как «заявок нет»
  const get = (u: string) => api.get(u).catch((e) => { if (!(e instanceof ApiError && e.status === 403)) failed = true; return {}; });
  const [lv, sc, mk, fx, el] = await Promise.all([
    get(`/api/leaves/calendar?from=${shift(-31)}&to=${shift(366)}`), leads() ? get('/api/schedule/team') : { pending: [] },
    // админу сервер отдаёт выходные и отметки всей компании — их решают руководители, в его «Входящие» они не идут
    leads() ? get(`/api/attendance/team?from=${shift(-14)}&to=${shift(0)}`) : { items: [] }, get('/api/attendance/corrections/team'), get('/api/attendance/early/team'),
  ]);
  const names = new Map<number, string>((lv.people ?? []).map((p: any) => [p.id, p.name]));
  const inOut = (k: string) => (k === 'in' ? T('Приход', 'Kelish') : T('Уход', 'Ketish'));
  const items: Ask[] = [
    ...(lv.items ?? []).filter((x: any) => x.status === 'pending' && x.can_decide).map((x: any): Ask => {
      const n = Math.round((Date.parse(x.to_date) - Date.parse(x.from_date)) / 864e5) + 1, sick = x.kind === 'sick';
      return { key: `leave-${x.request_id}`, kind: 'leave', uid: x.user_id, name: names.get(x.user_id) ?? '', title: sick ? T('Заявка на больничный', 'Kasallik arizasi') : T('Заявка на отпуск', 'Ta’til arizasi'),
        sub: `${dm(x.from_date)} – ${dm(x.to_date)}`, text: x.note ?? '', icon: 'palm', tone: 2, day: x.from_date,
        facts: [[T('Даты', 'Sanalar'), `${day(x.from_date)} – ${day(x.to_date)}`], [T('Дней', 'Kunlar soni'), String(n)]], decide: (yes) => api.post(`/api/leaves/${x.request_id}/decide`, { approve: yes }) };
    }),
    ...(sc.pending ?? []).filter((x: any) => x.can_decide).map((x: any): Ask => ({ key: `off-${x.uid}-${x.day}`, kind: 'off', uid: x.uid, name: x.name, title: T('Просит выходной', 'Dam olish kuni so‘rovi'), sub: dm(x.day), text: x.note ?? '', icon: 'schedule', tone: 3, day: x.day,
      facts: [[T('День', 'Kun'), day(x.day)], [T('Уже отдыхают в отделе', 'Bo‘limda shu kuni dam oladi'), String(x.off_that_day ?? 0)]], decide: (yes) => api.post('/api/schedule/decide', { user_id: x.uid, day: x.day, approve: yes }) })),
    ...(mk.items ?? []).filter((x: any) => x.status === 'pending').map((x: any): Ask => ({ key: `mark-${x.id}`, kind: 'mark', uid: x.user_id, name: x.name, title: x.kind === 'in' ? T('Отметка прихода', 'Kelish belgisi') : T('Отметка ухода', 'Ketish belgisi'), sub: `${dm(x.work_date)}, ${fmtTime(x.at)}`, text: x.reason ?? '', icon: 'att', tone: 1, day: String(x.work_date).slice(0, 10),
      facts: [[inOut(x.kind), fmtTime(x.at)], [T('День', 'Kun'), day(x.work_date)]], photo: x.has_photo ? `/api/attendance/${x.id}/photo` : undefined, decide: (yes) => api.post(`/api/attendance/${x.id}/decide`, { approve: yes }) })),
    ...(fx.items ?? []).map((x: any): Ask => ({ key: `fix-${x.id}`, kind: 'fix', uid: x.user_id ?? null, name: x.name, title: T('Исправление отметки', 'Belgini tuzatish'), sub: `${dm(x.work_date)}, ${fmtTime(x.at)}`, text: x.reason ?? '', icon: 'pencil', tone: 0, day: String(x.work_date).slice(0, 10),
      facts: [[inOut(x.kind), fmtTime(x.at)], [T('День', 'Kun'), day(x.work_date)]], decide: (yes) => api.post(`/api/attendance/corrections/${x.id}/decide`, { approve: yes }) })),
    ...(el.items ?? []).map((x: any): Ask => {
      const at = x.left_at ? fmtTime(x.left_at) : x.ask_at;
      return { key: `early-${x.id}`, kind: 'early', uid: x.user_id, name: x.name, title: x.left_at ? T('Ушёл до конца смены', 'Smena tugamasdan ketgan') : T('Просит уйти раньше', 'Ertaroq ketishga ruxsat so‘rayapti'), sub: `${dm(x.work_date)}, ${at}`, text: x.note ?? '', icon: 'logout', tone: 1, day: x.work_date,
        facts: [[T('Причина', 'Sabab'), WHY[x.reason]?.[app.lang === 'uz' ? 1 : 0] ?? x.reason], [T('Уход', 'Ketish'), at], [T('День', 'Kun'), day(x.work_date)]], decide: (yes) => api.post(`/api/attendance/early/${x.id}/decide`, { approve: yes }) };
    }),
  ];
  return { items: items.sort((a, b) => a.day.localeCompare(b.day)), failed };
}
