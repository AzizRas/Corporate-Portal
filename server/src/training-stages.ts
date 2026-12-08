// Сопровождение по этапам (экран 13 макета): сообщения, встречи 1:1, пульс-опросы и «если отстаёт» — события курса,
// которые срабатывают сами по плану стажёра. Каждое событие уходит одному стажёру один раз (course_event_log).
// Уведомление идёт в портал и, если стажёр подписан, в Telegram (notify). Встреча — задача наставнику на этот день.
import { q } from './db.js';
import { notify } from './notify.js';
import { tzDate, tzMinutes } from './settings.js';
import { planDayOn } from './internship.js';

export type StageKind = 'msg' | 'meet' | 'pulse' | 'behind';
export interface StageEvent { id?: number; kind: StageKind; day: number; recipients: 'intern' | 'mentor' | 'both'; title_ru: string; title_uz: string; body_ru: string; body_uz: string; minutes: number | null }

export const STAGE_KINDS: StageKind[] = ['msg', 'meet', 'pulse', 'behind'];
/** Дни пульс-опроса, если у курса события не настроены. */
export const PULSE_DAYS = [3, 7, 30];
const MAX_EVENTS = 40;

const ev = (kind: StageKind, day: number, recipients: StageEvent['recipients'], title_ru: string, title_uz: string, body_ru = '', body_uz = '', minutes: number | null = null): StageEvent =>
  ({ kind, day, recipients, title_ru, title_uz, body_ru, body_uz, minutes });

/** Стандартный набор программы стажёра — как в макете. Текст можно поменять в конструкторе. */
export const DEFAULT_EVENTS: StageEvent[] = [
  ev('msg', -1, 'intern', 'Завтра ваш первый день', 'Ertaga birinchi ish kuningiz',
    '{имя}, завтра ваш первый день! Встретит наставник — {наставник}. План обучения уже открыт на портале.',
    '{имя}, ertaga birinchi ish kuningiz! Sizni murabbiy — {наставник} kutib oladi. O‘qish rejasi portalda ochiq.'),
  ev('meet', 1, 'both', 'Знакомство', 'Tanishuv', 'Познакомиться, показать рабочее место, ответить на вопросы.', 'Tanishish, ish joyini ko‘rsatish, savollarga javob berish.', 30),
  ev('pulse', 3, 'intern', 'Пульс-опрос', 'Puls-so‘rov', 'Как проходят первые дни? Три коротких вопроса.', 'Birinchi kunlar qanday o‘tyapti? Uchta qisqa savol.'),
  ev('msg', 5, 'intern', 'Половина пути пройдена', 'Yo‘lning yarmi bosib o‘tildi',
    '{имя}, вы прошли половину программы. Так держать!', '{имя}, dasturning yarmini o‘tdingiz. Shunday davom eting!'),
  ev('meet', 5, 'both', 'Промежуточная проверка', 'Oraliq tekshiruv', 'Что получается, где нужна помощь. Наставник пишет итог.', 'Nima chiqyapti, qayerda yordam kerak. Murabbiy xulosa yozadi.', 30),
  ev('behind', 2, 'both', 'Если отстаёт: напоминание и сигнал наставнику', 'Orqada qolsa: eslatma va murabbiyga signal',
    '{имя}, вы немного отстаёте от плана. Загляните в «Мой старт» — если что-то непонятно, напишите наставнику.',
    '{имя}, rejadan biroz orqada qolyapsiz. «Mening startim»ga kiring — tushunarsiz bo‘lsa, murabbiyga yozing.'),
  ev('pulse', 7, 'intern', 'Пульс-опрос', 'Puls-so‘rov', 'Как проходит неделя? Три коротких вопроса.', 'Hafta qanday o‘tyapti? Uchta qisqa savol.'),
  ev('meet', 10, 'both', 'Решение о допуске на линию', 'Liniyaga qo‘yish to‘g‘risida qaror', 'Итоги обучения и интервью, решение о выходе на линию.', 'O‘qish va suhbat yakunlari, liniyaga chiqish qarori.', 30),
  ev('pulse', 30, 'intern', 'Пульс-опрос', 'Puls-so‘rov', 'Месяц в компании — как вам? Три коротких вопроса.', 'Kompaniyada bir oy — qanday? Uchta qisqa savol.'),
  ev('meet', 30, 'both', 'Встреча с руководителем', 'Rahbar bilan uchrashuv', 'Месяц работы: что получается, какие планы.', 'Bir oylik ish: nima chiqyapti, qanday rejalar.', 30),
];

const s = (v: unknown, n: number) => String(v ?? '').trim().slice(0, n);

/** Проверка списка событий из конструктора. null — неверно. */
export function cleanEvents(v: unknown): StageEvent[] | null {
  if (!Array.isArray(v) || v.length > MAX_EVENTS) return null;
  const out: StageEvent[] = [];
  for (const x of v as any[]) {
    if (!x || !STAGE_KINDS.includes(x.kind)) return null;
    const day = Math.trunc(Number(x.day));
    if (x.kind === 'behind' ? !(day >= 1 && day <= 10) : !((day >= 1 && day <= 90) || (day === -1 && x.kind === 'msg'))) return null;
    const recipients = x.kind === 'pulse' ? 'intern' : x.kind === 'meet' || x.kind === 'behind' ? (x.recipients === 'mentor' ? 'mentor' : 'both') : (['intern', 'mentor', 'both'].includes(x.recipients) ? x.recipients : 'intern');
    const e: StageEvent = {
      kind: x.kind, day, recipients, title_ru: s(x.title_ru, 160), title_uz: s(x.title_uz, 160), body_ru: s(x.body_ru, 1000), body_uz: s(x.body_uz, 1000),
      minutes: x.kind === 'meet' ? Math.min(180, Math.max(10, Math.trunc(Number(x.minutes)) || 30)) : null,
    };
    if (!e.title_ru && x.kind !== 'pulse') return null;
    if (Number.isInteger(x.id) && x.id > 0) e.id = x.id;
    out.push(e);
  }
  return out;
}

/** Программе стажёра, у которой события ещё не настраивали, — стандартный набор. */
export async function ensureDefaultEvents(): Promise<void> {
  for (const c of (await q(`SELECT id FROM courses WHERE is_default AND NOT events_set`)).rows) {
    const has = (await q('SELECT 1 FROM course_events WHERE course_id=$1 LIMIT 1', [c.id])).rows.length;
    if (!has) await insertEvents(c.id, DEFAULT_EVENTS);
    await q('UPDATE courses SET events_set=true WHERE id=$1', [c.id]);
  }
}

async function insertEvents(courseId: number, list: StageEvent[], from = 0) {
  for (const [i, e] of list.entries())
    await q(`INSERT INTO course_events(course_id,kind,day,recipients,title_ru,title_uz,body_ru,body_uz,minutes,sort) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
      [courseId, e.kind, e.day, e.recipients, e.title_ru, e.title_uz, e.body_ru, e.body_uz, e.minutes, from + i]);
}

export async function courseEvents(courseId: number): Promise<(StageEvent & { id: number })[]> {
  return (await q(`SELECT id,kind,day,recipients,title_ru,title_uz,body_ru,body_uz,minutes FROM course_events WHERE course_id=$1
                    ORDER BY CASE WHEN kind='behind' THEN 1 ELSE 0 END, day, sort, id`, [courseId])).rows;
}

/** Сохранить список: события с id обновляются (уже отправленные не уйдут повторно), остальные создаются, лишние удаляются. */
export async function saveEvents(courseId: number, list: StageEvent[]): Promise<void> {
  const keep = list.filter((e) => e.id).map((e) => e.id!);
  await q('DELETE FROM course_events WHERE course_id=$1 AND NOT (id = ANY($2::int[]))', [courseId, keep]);
  for (const [i, e] of list.entries()) {
    if (e.id) {
      await q(`UPDATE course_events SET kind=$3,day=$4,recipients=$5,title_ru=$6,title_uz=$7,body_ru=$8,body_uz=$9,minutes=$10,sort=$11 WHERE id=$1 AND course_id=$2`,
        [e.id, courseId, e.kind, e.day, e.recipients, e.title_ru, e.title_uz, e.body_ru, e.body_uz, e.minutes, i]);
    } else await insertEvents(courseId, [e], i);
  }
  await q('UPDATE courses SET events_set=true,updated_at=now() WHERE id=$1', [courseId]);
}

/** Копия событий в новый курс (шаблон). */
export async function copyEvents(src: number, dst: number): Promise<number> {
  const list = await courseEvents(src);
  await insertEvents(dst, list.map(({ id: _id, ...e }) => e));
  if (list.length) await q('UPDATE courses SET events_set=true WHERE id=$1', [dst]);
  return list.length;
}

/** Дни пульс-опроса курса: из событий; у курса без настроенных событий — стандартные 3/7/30. */
export async function pulseDaysOf(courseId: number): Promise<number[]> {
  const r = (await q(`SELECT (SELECT events_set FROM courses WHERE id=$1) AS set, array_agg(DISTINCT day ORDER BY day) FILTER (WHERE kind='pulse') AS days, count(*)::int AS n
                        FROM course_events WHERE course_id=$1`, [courseId])).rows[0];
  return r.set || r.n ? (r.days ?? []) : PULSE_DAYS;
}

/** Есть ли у курса встречи — тогда задачи наставнику ставят они, а не стандартные задачи стажировки. */
export async function hasMeetings(courseId: number): Promise<boolean> {
  return (await q(`SELECT 1 FROM course_events WHERE course_id=$1 AND kind='meet' LIMIT 1`, [courseId])).rows.length > 0;
}

const first = (name: string) => String(name ?? '').trim().split(/\s+/)[0] ?? '';
/** Подстановка {имя}/{ism}, {наставник}/{murabbiy}, {курс}/{kurs}. */
export const fillText = (t: string, v: { name: string; mentor: string | null; course: string }) =>
  t.replace(/\{(имя|ism)\}/g, first(v.name)).replace(/\{(наставник|murabbiy)\}/g, v.mentor ?? '—').replace(/\{(курс|kurs)\}/g, v.course);

const addDays = (d: string, n: number) => new Date(Date.parse(`${d}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
/** Сколько рабочих дней после срока событие ещё может сработать (если задача не запускалась — например, выходной). */
const LATE = 2;

/** Фоновая задача: отправить события, срок которых настал. Днём (9:00–20:00 по Ташкенту), чтобы не будить ночью.
 *  today — для тестов. Возвращает число отправленных событий. */
export async function stageEvents(o: { today?: string } = {}): Promise<number> {
  if (!o.today) { const m = tzMinutes(); if (m < 9 * 60 || m >= 20 * 60) return 0; }
  await ensureDefaultEvents();
  const today = o.today ?? tzDate();
  const rows = (await q(
    `SELECT e.id,e.user_id,e.mentor_id,e.cleared_at,to_char(e.started_at AT TIME ZONE 'Asia/Tashkent','YYYY-MM-DD') AS start,
            u.name,u.lang,u.days_off,m.name AS mentor,c.title_ru AS c_ru,c.title_uz AS c_uz,
            (SELECT min(l.day) FROM lessons l LEFT JOIN lesson_progress p ON p.lesson_id=l.id AND p.user_id=e.user_id
              WHERE l.course_id=e.course_id AND l.active AND COALESCE(p.status,'')<>'done') AS cur_day,
            (SELECT max(l.day) FROM lessons l WHERE l.course_id=e.course_id AND l.active) AS last_day,
            (SELECT json_agg(ce ORDER BY ce.day,ce.sort,ce.id) FROM course_events ce WHERE ce.course_id=e.course_id
              AND NOT EXISTS (SELECT 1 FROM course_event_log g WHERE g.event_id=ce.id AND g.enrollment_id=e.id)) AS events
       FROM enrollments e JOIN courses c ON c.id=e.course_id AND c.active AND c.status='published'
       JOIN users u ON u.id=e.user_id AND u.active AND NOT u.is_system AND u.employment<>'dismissed'
       LEFT JOIN users m ON m.id=e.mentor_id
      WHERE e.started_at > $1::date - 150 AND e.started_at < $1::date + 2
        -- программа стажёра — пока стажёр на ней (до допуска и перевода в штат); другие курсы — пока запись не закрыта
        AND (e.id IN (SELECT id FROM active_internships) OR (NOT c.is_default AND e.closed_at IS NULL))
        AND EXISTS (SELECT 1 FROM course_events ce WHERE ce.course_id=e.course_id)`, [today])).rows;
  let sent = 0;
  for (const r of rows) {
    if (!r.events?.length) continue;
    const planDay = planDayOn(r.start, today, r.days_off), last = r.last_day ?? 1;
    const behind = r.cur_day != null && planDay > r.cur_day ? Math.min(planDay, last) - r.cur_day : 0;
    const uz = r.lang === 'uz';
    const vars = { name: r.name, mentor: r.mentor, course: uz ? r.c_uz || r.c_ru : r.c_ru };
    for (const e of r.events as any[]) {
      const due = e.kind === 'behind' ? !r.cleared_at && behind >= e.day
        : e.day === -1 ? today === addDays(r.start, -1)
        : planDay >= e.day && planDay <= e.day + LATE;
      if (!due) continue;
      if (!(await q('INSERT INTO course_event_log(event_id,enrollment_id) VALUES($1,$2) ON CONFLICT DO NOTHING RETURNING event_id', [e.id, r.id])).rows.length) continue;
      await fire(e, r, uz, vars, today);
      sent++;
    }
  }
  return sent;
}

async function fire(e: any, r: any, uz: boolean, vars: { name: string; mentor: string | null; course: string }, today: string) {
  const title = fillText(uz ? e.title_uz || e.title_ru : e.title_ru, vars), body = fillText(uz ? e.body_uz || e.body_ru : e.body_ru, vars);
  const titleRu = fillText(e.title_ru, vars), mentor = r.mentor_id && r.mentor_id !== r.user_id ? r.mentor_id : null;
  const toIntern = e.recipients !== 'mentor', toMentor = e.recipients !== 'intern' && mentor;
  const task = (t: string, note: string) => q('INSERT INTO tasks(user_id,title,note,due) VALUES($1,$2,$3,$4)', [mentor, t.slice(0, 200), note.slice(0, 1000), today]);
  if (e.kind === 'msg') {
    if (toIntern) await notify([r.user_id], 'training', title, body, '#/training');
    if (toMentor) await notify([mentor], 'training', `${titleRu} · ${r.name}`, fillText(e.body_ru, vars), `#/training/team/${r.user_id}`);
  } else if (e.kind === 'pulse') {
    await notify([r.user_id], 'training', title || (uz ? 'Puls-so‘rov' : 'Пульс-опрос'), body || (uz ? 'Uchta qisqa savol — 1 daqiqa.' : 'Три коротких вопроса — 1 минута.'), '#/training/pulse');
  } else if (e.kind === 'meet') {
    const len = e.minutes ? (uz ? ` · ${e.minutes} daq.` : ` · ${e.minutes} мин`) : '';
    if (toMentor) {
      await task(`Встреча 1:1 со стажёром ${r.name}: ${titleRu}${e.minutes ? ` · ${e.minutes} мин` : ''}`, `${fillText(e.body_ru, vars)}\nПосле встречи — заметка в карточке стажёра.`.trim());
      await notify([mentor], 'training', `Сегодня встреча 1:1: ${r.name}`, `${titleRu}${e.minutes ? ` · ${e.minutes} мин` : ''}. После встречи оставьте заметку.`, `#/training/team/${r.user_id}`);
    }
    if (toIntern) await notify([r.user_id], 'training', uz ? `Bugun murabbiy bilan uchrashuv: ${title}` : `Сегодня встреча с наставником: ${title}`, `${body}${len}`.trim(), '#/training');
  } else if (e.kind === 'behind') {
    if (toIntern) await notify([r.user_id], 'training', title, body, '#/training');
    if (toMentor) {
      await task(`Поговорить со стажёром ${r.name}: отстаёт от плана`, `Отстаёт на ${e.day}+ дн. Узнать, что мешает, и помочь.`);
      await notify([mentor], 'training', `Стажёр отстаёт от плана: ${r.name}`, `Отстаёт на ${e.day}+ дн. — поговорите с ним.`, `#/training/team/${r.user_id}`);
    }
  }
}
