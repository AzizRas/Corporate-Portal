import { interviewReminders } from './hire-reminders.js';
import { purgeApplicantTrash } from './hire-trash.js';
import { buildApp } from './app.js';
import { config } from './config.js';
import { migrate } from './migrate.js';
import { pool, waitForDb } from './db.js';
import { ensureBase } from './seed.js';
import { seedHireTemplates } from './hire-templates.js';
import { cleanupPhotos } from './modules/attendance.js';
import { attendanceReminders } from './attendance-days.js';
import { davomatReminder } from './davomat.js';
import { applyDuePatterns } from './work-pattern.js';
import { contractReminders } from './modules/employee-work.js';
import { applyDueTransfers, syncAllManagers } from './org-core.js';
import { hireDigest } from './modules/hire.js';
import { probationReminders } from './modules/hire-onboard.js';
import { retrainingReminders } from './modules/retraining.js';
import { recordUsageSnapshot, refreshWeeklyAi } from './modules/usage.js';
import { every, startWorker, stopJobs } from './jobs.js';
import { dueReminders, syncAssignments } from './training-assign.js';
import { stageEvents } from './training-stages.js';
import { registerJobHandlers } from './job-handlers.js';
import { lintKb, reindexStale } from './kb-rag.js';
import { getSetting } from './settings.js';
import { recomputeHireDue } from './hire-flow.js';
import { hireSlaDigest } from './modules/hire-workflow.js';
import { remind as arizaReminders } from './arizalar/notices.js';
import { dcrmJob } from './arizalar/dcrm.js';
import { pbxClients, pbxJob } from './arizalar/pbx-job.js';
import { enqueueCalls } from './call-texts.js';
import { bridgeJob } from './arizalar/bridge.js';
import { longToLunch } from './breaks.js';

async function main() {
  if (config.isProd && !(process.env.DATABASE_URL || process.env.POSTGRES_URL)) {
    console.error('[portal] Не задана DATABASE_URL.\nRailway: сервис портала → Variables → New Variable → Add Reference → Postgres → DATABASE_URL.\nЕсли PostgreSQL ещё нет: + New → Database → Add PostgreSQL.');
    process.exit(1);
  }
  await waitForDb();
  await migrate();
  await ensureBase();
  await seedHireTemplates().then((n) => n && console.log(`[portal] добавлено шаблонов найма: ${n}`)).catch((e) => console.error('[hire-templates]', e));
  // step deadlines of guided hiring: filled after migration 048, then kept by every move; cheap, so recomputed on every start
  await recomputeHireDue().catch((e) => console.error('[hire-due]', e));
  const app = await buildApp();
  await app.listen({ port: config.port, host: '0.0.0.0' });
  console.log(`[portal] http://localhost:${config.port}`);

  // фоновые задачи (ТЗ №3, I3): периодические — под advisory-lock (при нескольких экземплярах работает один), очередь jobs — FOR UPDATE SKIP LOCKED
  registerJobHandlers();
  startWorker();
  const log = (what: string) => (n: unknown) => { if (n) console.log(`[portal] ${what}: ${n}`); };
  every('cleanup', 3600_000, () => cleanupPhotos().then(log('удалено фото')), 10_000);
  // переводы с датой вступают в силу в свой день; руководитель пересчитывается по структуре
  every('transfers', 3600_000, () => applyDueTransfers().then(log('применено переводов')).then(() => syncAllManagers()).then(log('руководитель пересчитан по структуре')), 15_000);
  // график, назначенный «с даты», вступает в силу в свой день; за 30 дней до конца договора — напоминание
  every('schedule_patterns', 300_000, () => applyDuePatterns().then(log('вступило в силу графиков')), 6_000);
  every('contract_reminders', 3600_000, () => contractReminders().then(log('напоминаний об окончании договора')), 65_000);
  // просроченные этапы найма (раз в сутки — повтор ничего не делает) и напоминания об испытательном сроке
  every('interview_reminders', 60_000, () => interviewReminders().then(log('suhbat eslatmalari')), 5_000);
  // «База кандидатов»: the trash keeps a candidate 30 days, then they go for good
  // заявки: менеджеру — о запросах срока без ответа и об обещанном на сегодня
  every('break_long', 30_000, () => longToLunch(), 8_000);
  every('ariza_reminders', 30_000, () => arizaReminders(), 25_000);
  // дашборд заявок и портал работают вместе (ARIZALAR_BRIDGE)
  const bridge = bridgeJob();
  if (bridge) every('ariza_bridge', bridge.every, bridge.run, 3_000);
  // заявки из DCRM: начинаются только после последней копии дашборда
  const dcrm = dcrmJob();
  if (dcrm) every('ariza_dcrm', dcrm.every, dcrm.run, 12_000);
  // звонки операторов (OnlinePBX) — тоже после последней копии
  const pbx = pbxJob();
  if (pbx) every('ariza_pbx', pbx.every, pbx.run, 18_000);
  // их записи — в очередь распознавания для офисных компьютеров (включается в «Управление → Система»)
  if (pbx) every('call_texts', 60_000, () => enqueueCalls([...pbxClients().keys()]), 28_000);
  every('hire_trash', 3600_000, () => purgeApplicantTrash().then(log('удалено из корзины кандидатов')), 40_000);
  // утром: HR — просроченные шаги подбора, руководителю — ждущие решения, администратору — ждущие оформления
  every('hire_sla', 900_000, () => hireSlaDigest().then(log('напоминаний о сроках подбора')), 35_000);
  every('hire', 3600_000, () => hireDigest().then(log('найм: просрочено карточек')).then(() => probationReminders()).then(log('напоминаний об испытательном сроке')).then(() => retrainingReminders()).then(log('напоминаний о повторном обучении')), 20_000);
  // обучение: автоназначение курсов новым подходящим (приём, перевод, новая должность) и напоминания о сроке курса
  // сопровождение стажёра по этапам: сообщения, встречи 1:1, пульс-опросы (экран 13)
  every('attendance_reminders', 900_000, () => attendanceReminders().then(log('напоминаний об уходе')), 55_000);
  every('davomat_reminder', 300_000, () => davomatReminder().then(log('напоминаний контролёру о неотмеченных')), 58_000);
  every('training_stages', 1800_000, () => stageEvents().then(log('событий сопровождения')), 50_000);
  every('training_assign', 3600_000, () => syncAssignments().then(log('назначено курсов')).then(() => dueReminders()).then(log('напоминаний о сроке курса')), 45_000);
  // использование разделов: раз в неделю снимок и короткий вывод ИИ
  every('usage', 3600_000, () => recordUsageSnapshot().then(() => refreshWeeklyAi()), 30_000);
  // база знаний: переиндексация изменённых статей и еженедельная проверка вики
  every('kb_reindex', 120_000, () => reindexStale().then(log('переиндексировано статей')), 25_000);
  every('kb_lint', 3600_000, async () => {
    const last = (await getSetting<any>('kb_lint', null))?.at;
    if (!last || Date.now() - Date.parse(last) > 7 * 86_400_000) await lintKb();
  }, 60_000);

  const stop = async () => { stopJobs(); await app.close(); await pool.end(); process.exit(0); };
  process.on('SIGTERM', stop);
  process.on('SIGINT', stop);
}
main().catch((e) => { console.error('[portal] ошибка запуска:', e); process.exit(1); });
