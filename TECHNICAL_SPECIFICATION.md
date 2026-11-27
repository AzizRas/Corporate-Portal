# ТЕХНИЧЕСКОЕ ЗАДАНИЕ (ТЗ) И ПЛАН ИСПРАВЛЕНИЙ
## Проект: Корпоративный портал Qadam / Darian (`AzizRas/Corporate-Portal`)
> **Назначение документа:** Единый исчерпывающий документ (Single Source of Truth) для передачи AI-агенту (или инженеру) для полного автоматического или полуавтоматического исправления оставшихся дефектов, логических ошибок, уязвимостей безопасности и проблем локализации.

---

## 1. Контекст аудита и текущий статус кодовой базы

По состоянию на коммит `589beca` («Тест асинхронного хэша...») был выполнен детальный повторный аудит всех модулей сервера (`server/src/`), базы данных (`server/migrations/`), интерфейса на Svelte 5 (`web/src/`), а также вспомогательных скриптов (`scripts/`).

### Что уже успешно исправлено автором:
1. **Аннулирование сессий при смене пароля:** В `server/src/modules/auth.ts` добавлен вызов `DELETE FROM sessions WHERE user_id=$1 AND token_hash<>$2`, предотвращающий использование старых кук сессий на других устройствах.
2. **Асинхронный scrypt:** Внедрены `hashPasswordAsync` и `verifyPasswordAsync`, цикл событий Node.js больше не блокируется при хэшировании паролей.
3. **Безопасные заголовки HTTP:** Добавлен модуль `server/src/security-headers.ts` (CSP, HSTS, X-Content-Type-Options и т.д.).
4. **Хранилище S3 и миграция:** Реализованы `server/src/storage.ts` (AWS Signature V4, совместимость с Cloudflare R2 / S3 / MinIO) и `server/src/storage-migrate.ts`, добавлена миграция `021_file_storage.sql`.
5. **Сборка фронтенда:** Устранено раздувание бандлов (`web/dist` собирается чисто, размер главного чанка оптимизирован до ~237 kB).

---

## 2. Сводный реестр оставшихся дефектов

| ID | Приоритет | Категория | Файл(ы) | Суть проблемы |
| :--- | :--- | :--- | :--- | :--- |
| **BUG-01** | **P0 (Блокер)** | Frontend Crash | `web/src/pages/Home.svelte:53` | Падение главной страницы: обращение `fmtSum(last.data.total)` падает с `TypeError` (свойство `data` не отдается сервером в `/api/payroll/me`). |
| **BUG-02** | **P0 (Блокер)** | Access Control | `server/src/modules/payroll.ts:276` | Руководители отделов (`head`) и супервайзеры (`manager`) получают 403 Forbidden при запросе сводки зарплат своей команды. |
| **BUG-03** | **P1 (Критический)** | Безопасность | `server/src/app.ts:54`, `server/src/modules/attendance.ts:101` | Неконтролируемый `trustProxy: true` позволяет подделывать `X-Forwarded-For`, обходить проверку офисного Wi-Fi и rate limit. |
| **BUG-04** | **P1 (Критический)** | База данных | Новая миграция `server/migrations/022_fk_cleanup.sql`, `server/src/org-core.ts:93` | Ошибки Foreign Key при удалении пользователя (`users.manager_id`, таблицы найма `hire_*`). |
| **BUG-05** | **P1 (Критический)** | AI / Надежность | `server/src/ai.ts:339` | Ошибка срезки в `parseJson`: вычисление `min`/`max` одновременно по `{`, `[`, `}`, `]` ломает парсинг валидного JSON при наличии текста с пояснениями. |
| **BUG-06** | **P2 (Высокий)** | Frontend / Runes | `web/src/chat/ChatInfo.svelte`, `web/src/hire/Messenger.svelte`, `web/src/hire/Offer.svelte` | Нарушение реактивности Svelte 5: захват первоначальных значений пропсов без `$derived` / `$effect`. |
| **BUG-07** | **P2 (Высокий)** | UX / Безопасность | `web/src/App.svelte:36`, `web/src/pages/Profile.svelte:71` | Отсутствие проверки подтверждения пароля (`pw1 !== pw2`), риск случайного ввода пароля с опечаткой. |
| **BUG-08** | **P2 (Высокий)** | Целостность данных | `server/src/modules/users.ts:148` | Массовый импорт из Excel оставляет сотрудников без размещения в структуре (`placeUser`), графика смен и чат-групп. |
| **BUG-09** | **P2 (Высокий)** | UX / Логика | `web/src/pages/Payroll.svelte:122` | Калькулятор «Что если» маскирует сумму расчетного бонуса под `••• •••` вместе с окладом. |
| **BUG-10** | **P2 (Высокий)** | База знаний | `server/src/modules/kb.ts:119` | Спам в базу: `GET /api/kb/search` выполняет `INSERT INTO kb_unanswered` при каждом поиске без совпадений при посимвольном вводе. |
| **BUG-11** | **P2 (Высокий)** | Локализация | `server/src/assist-data.ts:25-27` | Интенты ассистента содержат только русские корни, узбекские запросы игнорируются при извлечении контекста. |
| **BUG-12** | **P3 (Средний)** | Производительность | `server/src/modules/chat.ts:71`, `web/src/chat/Chat.svelte:67` | Фоновый поллинг каждые 3.5 с безусловно пишет в `chat_reads` даже при отсутствии новых сообщений. |
| **BUG-13** | **P3 (Средний)** | Скрипты / CI | `scripts/shots.mjs`, `scripts/uz-check.mjs`, `scripts/e2e.mjs` | Жестко зашит путь к Chromium `/opt/pw-browsers/chromium`, скрипты не запускаются на Windows/macOS. |

---

## 3. Детальные инструкции по исправлению

---

### BUG-01. Падение главной страницы при отображении зарплатной карточки
* **Файл:** `web/src/pages/Home.svelte`
* **Проблема:** В строке 53 `fmtSum(last.data.total)` приводит к необработанному исключению `TypeError: Cannot read properties of undefined (reading 'total')`, так как роут `GET /api/payroll/me` намеренно скрывает детализацию и не возвращает поле `data`.
* **Исправление:**
  В `web/src/pages/Home.svelte` заменить блок зарплаты:
  ```svelte
  <!-- БЫЛО (строки 50–58): -->
  <section class="card">
    <div class="card-head"><h3>{t('home_pay')}</h3>{#if last}<span class="aside">{monthLong(last.month)}</span>{/if}</div>
    {#if last}
      <div class="big-num u-7fa2d86">{fmtSum(last.data.total)}</div><p class="muted small u-fe7b497">{t('pay_net')}</p>
      <a class="u-6bf6cab" href="#/profile/pay">{t('nav_pay')} →</a>
    {:else if fail.pay}<ErrorState error={fail.pay} retry={loadPay} />
    {:else if !done.pay}<Skeleton lines={2} />
    {:else}<EmptyState title={t('pay_none')} />{/if}
  </section>

  <!-- СТАЛО: -->
  <section class="card">
    <div class="card-head"><h3>{t('home_pay')}</h3>{#if last}<span class="aside">{monthLong(last.month)}</span>{/if}</div>
    {#if last}
      <div class="big-num u-7fa2d86" style="letter-spacing:.12em;opacity:.75">••• •••</div>
      <p class="muted small u-fe7b497">{t('pay_net')}</p>
      <a class="u-6bf6cab" href="#/profile/pay">{t('nav_pay')} →</a>
    {:else if fail.pay}<ErrorState error={fail.pay} retry={loadPay} />
    {:else if !done.pay}<Skeleton lines={2} />
    {:else}<EmptyState title={t('pay_none')} />{/if}
  </section>
  ```

---

### BUG-02. Ошибка 403 при просмотре зарплатной сводки команды руководителем
* **Файл:** `server/src/modules/payroll.ts`
* **Проблема:** В строке 276 эндпоинт `GET /api/payroll/team` защищен правилом `{ preHandler: requireRole('accountant') }`. При этом сама логика функции предусматривает вызов от руководителей: `hasRole(req.user, 'accountant') ? null : await teamIds(req.user!)`. Роли `manager` и `head` отсекаются сервером с кодом 403.
* **Исправление:**
  В `server/src/modules/payroll.ts` на строке 276 разрешить доступ ролям `accountant`, `manager`, `head`:
  ```ts
  // БЫЛО:
  app.get('/api/payroll/team', { preHandler: requireRole('accountant') }, async (req) => {

  // СТАЛО:
  app.get('/api/payroll/team', { preHandler: requireRole('accountant', 'manager', 'head') }, async (req) => {
  ```

---

### BUG-03. Фальсификация отметок Wi-Fi и обход Rate Limit из-за `trustProxy: true`
* **Файлы:** `server/src/app.ts`, `server/src/modules/attendance.ts`
* **Проблема:** Конфигурация `trustProxy: true` в Fastify без указания доверенных IP-адресов прокси позволяет любому клиенту подставить заголовок `X-Forwarded-For: <IP_Офиса>` и успешно отметиться о приходе на работу из дома.
* **Исправление:**
  1. В `server/src/app.ts` настраивать доверенные прокси через переменную окружения `TRUST_PROXY`:
  ```ts
  // БЫЛО:
  const app = Fastify({ logger: config.isProd ? { level: 'info' } : false, trustProxy: true, genReqId: () => Math.random().toString(36).slice(2, 10) });

  // СТАЛО:
  const trustProxyConfig = process.env.TRUST_PROXY
    ? (process.env.TRUST_PROXY === 'true' ? true : process.env.TRUST_PROXY.split(',').map((s) => s.trim()))
    : (config.isProd ? false : true);

  const app = Fastify({
    logger: config.isProd ? { level: 'info' } : false,
    trustProxy: trustProxyConfig,
    genReqId: () => Math.random().toString(36).slice(2, 10),
  });
  ```
  2. В `server/src/modules/attendance.ts` при проверке `s.wifi` гарантировать получение физического IP-адреса сокета в качестве fallback:
  ```ts
  // БЫЛО:
  if (s.wifi) {
    const ips: string[] = await getSetting('attendance_wifi_ips', []);
    if (ips.includes(req.ip)) methods.push('wifi'); else problems.push('wifi_foreign');
  }

  // СТАЛО:
  if (s.wifi) {
    const ips: string[] = await getSetting('attendance_wifi_ips', []);
    const clientIp = req.ip || req.raw.socket.remoteAddress || '';
    if (ips.includes(clientIp)) methods.push('wifi'); else problems.push('wifi_foreign');
  }
  ```

---

### BUG-04. Нарушение целостности внешних ключей при удалении пользователя
* **Файлы:** Создать `server/migrations/022_fk_cleanup.sql`, обновить `server/src/org-core.ts`.
* **Проблема:** Внешний ключ `users.manager_id` и внешние ключи модуля найма (`hire_vacancies.owner_id`, `hire_vacancy_members.user_id`, `hire_requests.requester_id`, `hire_templates.created_by`) не имеют директив каскадного удаления или обнуления (`ON DELETE SET NULL` / `ON DELETE CASCADE`). При удалении сотрудника через `/api/org/users/:id/delete` СУБД возвращает ошибку нарушения внешнего ключа.
* **Исправление:**
  1. Создать файл миграции `server/migrations/022_fk_cleanup.sql`:
  ```sql
  -- Очистка внешнего ключа руководителя при удалении пользователя
  ALTER TABLE users DROP CONSTRAINT IF EXISTS users_manager_id_fkey;
  ALTER TABLE users ADD CONSTRAINT users_manager_id_fkey FOREIGN KEY (manager_id) REFERENCES users(id) ON DELETE SET NULL;

  -- Модуль найма: очистка связей с пользователем
  ALTER TABLE hire_vacancy_members DROP CONSTRAINT IF EXISTS hire_vacancy_members_user_id_fkey;
  ALTER TABLE hire_vacancy_members ADD CONSTRAINT hire_vacancy_members_user_id_fkey FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE;

  ALTER TABLE hire_vacancies DROP CONSTRAINT IF EXISTS hire_vacancies_owner_id_fkey;
  ALTER TABLE hire_vacancies ADD CONSTRAINT hire_vacancies_owner_id_fkey FOREIGN KEY (owner_id) REFERENCES users(id) ON DELETE SET NULL;

  ALTER TABLE hire_requests DROP CONSTRAINT IF EXISTS hire_requests_requester_id_fkey;
  ALTER TABLE hire_requests ADD CONSTRAINT hire_requests_requester_id_fkey FOREIGN KEY (requester_id) REFERENCES users(id) ON DELETE SET NULL;

  ALTER TABLE hire_templates DROP CONSTRAINT IF EXISTS hire_templates_created_by_fkey;
  ALTER TABLE hire_templates ADD CONSTRAINT hire_templates_created_by_fkey FOREIGN KEY (created_by) REFERENCES users(id) ON DELETE SET NULL;
  ```
  2. В `server/src/org-core.ts` в функции `dismissCleanup(userId)` добавить обнуление ответственного в вакансиях:
  ```ts
  export async function dismissCleanup(userId: number) {
    await q('DELETE FROM sessions WHERE user_id=$1', [userId]);
    const marks = (await q(`SELECT id,photo_path FROM attendance_marks WHERE user_id=$1 AND photo_path IS NOT NULL AND photo_deleted_at IS NULL`, [userId])).rows;
    for (const m of marks) await fs.rm(path.join(config.uploadDir, m.photo_path), { force: true }).catch(() => {});
    await q(`UPDATE attendance_marks SET photo_deleted_at=now() WHERE user_id=$1 AND photo_path IS NOT NULL AND photo_deleted_at IS NULL`, [userId]);
    await q('DELETE FROM user_avatars WHERE user_id=$1', [userId]);
    await q('UPDATE users SET avatar_v=0 WHERE id=$1', [userId]);
    await q('UPDATE org_nodes SET head_user_id=NULL WHERE head_user_id=$1', [userId]);
    await q('UPDATE users SET manager_id=NULL WHERE manager_id=$1', [userId]);
    await q('UPDATE hire_vacancies SET owner_id=NULL WHERE owner_id=$1', [userId]);
    await q('DELETE FROM delegations WHERE from_user_id=$1 OR to_user_id=$1', [userId]);
    invalidateOrg();
    await membershipChanged(userId);
  }
  ```

---

### BUG-05. Ошибка извлечения JSON из ответов языковых моделей (`parseJson`)
* **Файл:** `server/src/ai.ts`
* **Проблема:** В строках 339–345 функция `parseJson` находит первый индекс среди `{` и `[`, и последний среди `}` и `]`. Если модель вернула массив `[...]`, а затем текстовое примечание вида `(примечание: {важно})`, функция вырежет строку от начала массива `[` до фигурной скобки `}`, что приведет к `JSON.parse error`.
* **Исправление:**
  В `server/src/ai.ts` заменить реализацию `parseJson`:
  ```ts
  // БЫЛО:
  export function parseJson<T = any>(text: string | null): T | null {
    if (!text) return null;
    const a = Math.min(...['{', '['].map((c) => { const i = text.indexOf(c); return i < 0 ? Infinity : i; }));
    const b = Math.max(text.lastIndexOf('}'), text.lastIndexOf(']'));
    if (!Number.isFinite(a) || b < a) return null;
    try { return JSON.parse(text.slice(a, b + 1)); } catch { return null; }
  }

  // СТАЛО:
  export function parseJson<T = any>(text: string | null): T | null {
    if (!text) return null;
    let s = text.trim();
    // 1. Очистка от markdown кодовых блоков ```json ... ```
    const match = /```(?:json)?\s*([\s\S]*?)\s*```/i.exec(s);
    if (match) s = match[1].trim();

    // 2. Определение корневого типа контейнера (объект или массив)
    const firstObj = s.indexOf('{');
    const firstArr = s.indexOf('[');

    if (firstObj === -1 && firstArr === -1) return null;

    let start = 0;
    let end = s.length - 1;

    if (firstArr !== -1 && (firstObj === -1 || firstArr < firstObj)) {
      start = firstArr;
      end = s.lastIndexOf(']');
    } else {
      start = firstObj;
      end = s.lastIndexOf('}');
    }

    if (start === -1 || end === -1 || end <= start) return null;

    try {
      return JSON.parse(s.slice(start, end + 1)) as T;
    } catch {
      return null;
    }
  }
  ```

---

### BUG-06. Исправление реактивности Svelte 5 Runes в формах и диалогах
* **Файлы:**
  - `web/src/chat/ChatInfo.svelte`
  - `web/src/hire/Messenger.svelte`
  - `web/src/hire/Offer.svelte`
* **Проблема:** Переменные `$state(prop)` и статические константы захватывают начальное состояние пропса и не реагируют на его изменение родителем.
* **Исправление:**
  1. В `web/src/chat/ChatInfo.svelte`:
     - Сделать вычисляемый идентификатор: `const enc = $derived(encodeURIComponent(chan.id));`
     - Синхронизировать редактируемое имя при смене канала через `$effect`:
       ```ts
       $effect(() => { name = chan.name_ru; });
       ```
     - В заголовке модального окна корректно учитывать текущий язык:
       ```svelte
       <h2>{chan.kind === 'dm' ? chan.name_ru : (app.lang === 'uz' && chan.name_uz ? chan.name_uz : chan.name_ru)}</h2>
       ```
  2. В `web/src/hire/Messenger.svelte`:
     - Заменить статическую очистку номера телефона на `$derived`:
       ```ts
       const digits = $derived((applicant.phone ?? '').replace(/\D/g, ''));
       ```
  3. В `web/src/hire/Offer.svelte`:
     - Загрузку данных оффера привязать к изменению `pipelineId` через `$effect`:
       ```ts
       $effect(() => {
         if (pipelineId) {
           api.get(`/api/hire/pipeline/${pipelineId}/offer`)
             .then((r) => { fields = r.fields; data = { ...r.offer.data }; status = r.offer.status; who = r.who; })
             .catch((e) => (err = errText(e)));
         }
       });
       ```

---

### BUG-07. Подтверждение пароля при смене пароля в интерфейсе
* **Файлы:** `web/src/App.svelte`, `web/src/pages/Profile.svelte`
* **Проблема:** При принудительной смене пароля (`must_change_password`) или в профиле присутствует только одно поле ввода. Опечатка приводит к потере доступа.
* **Исправление:**
  1. В `web/src/App.svelte` (модальное окно смены пароля при первом входе):
     - Добавить реактивную переменную `let pw2 = $state('');`
     - В функции `changePw` добавить проверку:
       ```ts
       if (pw1 !== pw2) {
         msg = app.lang === 'uz' ? 'Parollar mos kelmadi' : 'Пароли не совпадают';
         return;
       }
       ```
     - В разметку формы добавить поле:
       ```svelte
       <label class="f">{t('pw_new')}<input type="password" bind:value={pw1} autocomplete="new-password" required /></label>
       <label class="f">{app.lang === 'uz' ? 'Parolni takrorlang' : 'Повторите пароль'}<input type="password" bind:value={pw2} autocomplete="new-password" required /></label>
       ```
  2. В `web/src/pages/Profile.svelte`:
     - Добавить `let confirmPw = $state('');`
     - В функции `change()` добавить валидацию совпадения паролей перед отправкой запроса.

---

### BUG-08. Инициализация пользователей при Excel-импорте
* **Файл:** `server/src/modules/users.ts`
* **Проблема:** При импорте из Excel создаются записи в таблице `users`, но они не привязываются к узлу оргструктуры (`placeUser`), не получают дефолтную политику графика смен и не добавляются в обязательные общие каналы чата (`membershipChanged`).
* **Исправление:**
  В `server/src/modules/users.ts` в блоке `if (commit)` (строки 148–159):
  ```ts
  if (commit) {
    const pol = await schedulePolicy();
    const createdIds: number[] = [];
    await tx(async (c) => {
      for (const r of rows) {
        if (r.status !== 'new') continue;
        const id = (await c.query(
          `INSERT INTO users(login,pass_hash,name,position,position_code,dept_id,hired_at,shift_start,shift_end,days_off,must_change_password)
           VALUES($1,$2,$3,$4,$5,$6,$7,COALESCE($8::time,'09:00'::time),COALESCE($9::time,'19:00'::time),'{}',true) RETURNING id`,
          [r.login, await hashPasswordAsync(r.password!), r.name, r.position, r.code, deptId, r.hired, pol.start, pol.end])).rows[0].id;
        for (const role of r.roles!) await c.query('INSERT INTO user_roles VALUES($1,$2)', [id, role]);
        createdIds.push(id);
      }
    });
    for (const uid of createdIds) {
      await placeUser(uid);
      await syncUserDept(uid);
      await membershipChanged(uid);
    }
    await audit(req, 'users_import', null as any, { created: createdIds.length });
  }
  ```

---

### BUG-09. Открытие суммы в калькуляторе «Что если»
* **Файл:** `web/src/pages/Payroll.svelte`
* **Проблема:** В блоке `pay_whatif` расчет бонуса маскируется звездочками через `maskedSum(what)` до тех пор, пока сотрудник не нажмет «Показать фактическую ЗП». Это лишает инструмент интерактивности.
* **Исправление:**
  В `web/src/pages/Payroll.svelte` в секции `pay_whatif`:
  ```svelte
  <!-- БЫЛО: -->
  {#if what != null}<p class="muted small">{t('pay_expected')}</p><div class="big-num" class:masked={!visible} style="font-size:36px">{maskedSum(what)}</div>{/if}

  <!-- СТАЛО: -->
  {#if what != null}<p class="muted small">{t('pay_expected')}</p><div class="big-num" style="font-size:36px">{fmtSum(what)}</div>{/if}
  ```

---

### BUG-10. Устранение мусорного `INSERT` при GET-поиске в базе знаний
* **Файл:** `server/src/modules/kb.ts`
* **Проблема:** В `GET /api/kb/search` (строка 119) при каждом пустом поисковом результате выполняется `INSERT INTO kb_unanswered`. При посимвольном вводе («о», «оп», «опо...») база забивается обрывками фраз.
* **Исправление:**
  В `server/src/modules/kb.ts` в обработчике `GET /api/kb/search` удалить авто-вставку в `kb_unanswered`:
  ```ts
  // УДАЛИТЬ:
  // if (!items.length) await q('INSERT INTO kb_unanswered(user_id,query) VALUES($1,$2)', [req.user!.id, query.slice(0, 300)]);
  ```
  *(Сохранение неотвеченного вопроса уже реализовано отдельным эндпоинтом `POST /api/kb/unanswered`, который вызывается пользователем вручную по кнопке).*

---

### BUG-11. Локализация распознавания интентов ассистента (Узбекский язык)
* **Файл:** `server/src/assist-data.ts`
* **Проблема:** Регулярные выражения в `server/src/assist-data.ts` содержат только русские морфемы. Узбекские вопросы не распознаются для сбора данных платформы перед отправкой в LLM.
* **Исправление:**
  В `server/src/assist-data.ts` расширить регулярные выражения:
  ```ts
  // БЫЛО:
  const SELF_RE = /(?<![\p{L}])(я|мне|меня|мой|моя|моё|мои|моих|мою|мной|о себе)(?![\p{L}])/iu;
  const TEAM_RE = /команд|сотрудник|отдел|подчин|коллектив|группа|смен[аыу]|люди|людей|оператор|кто (из|у)|кто$|у нас|мои люди/i;
  const DATA_RE = /книг|чита|библиотек|выгор|устал|перегруз|настроени|мотивац|активн|опозда|тест|обучен|урок|тренажёр|тренажер|прогресс|результат|статистик|успеваем|отстаёт|отстает|задач|просроч|отпуск|больнич|перерыв|стаж|развит|совет|рекоменд/i;

  // СТАЛО:
  const SELF_RE = /(?<![\p{L}])(я|мне|меня|мой|моя|моё|мои|моих|мою|мной|о себе|men|menga|mening|o'zim|o‘zim|мени|менга|менинг|ўзим)(?![\p{L}])/iu;
  const TEAM_RE = /команд|сотрудник|отдел|подчин|коллектив|группа|смен[аыу]|люди|людей|оператор|кто (из|у)|кто$|у нас|мои люди|jamoa|bo'lim|bo‘lim|guruh|xodim|odamlar|smena|жамоа|бўлим|ходимлар|одамлар/i;
  const DATA_RE = /книг|чита|библиотек|выгор|устал|перегруз|настроени|мотивац|активн|опозда|тест|обучен|урок|тренажёр|тренажер|прогресс|результат|статистик|успеваем|отстаёт|отстает|задач|просроч|отпуск|больнич|перерыв|стаж|развит|совет|рекоменд|kitob|o'qish|kutubxona|charchoq|kayfiyat|kechik|sinov|test|dars|mashq|vazifa|ta'til|natija|китоб|ўқиш|чарчоқ|кайфият|кечикиш|дарс|синов|вазифа|таътил|натижа/i;
  ```

---

### BUG-12. Оптимизация записи `chat_reads` при поллинге
* **Файлы:** `server/src/modules/chat.ts`, `web/src/chat/Chat.svelte`
* **Проблема:** При поллинге сообщений каждые 3.5 секунды сервер безусловно выполняет тяжелый `INSERT ... ON CONFLICT UPDATE` в `chat_reads`, даже когда список сообщений не изменился.
* **Исправление:**
  1. В `server/src/modules/chat.ts`:
     Вызывать `markRead` только в случае, если в ответе есть сообщения и ID последнего сообщения больше, чем запрошенный клиентом параметр `after`:
     ```ts
     const lastMsg = msgs[msgs.length - 1];
     const afterId = Number((req.query as any).after) || 0;
     if (lastMsg && !before && lastMsg.id > afterId) {
       await markRead(u.id, ch, lastMsg.id);
     }
     ```
  2. В `web/src/chat/Chat.svelte`:
     При неактивной вкладке браузера (`document.hidden === true`) останавливать поллинг или увеличивать интервал опроса до 30 секунд.

---

### BUG-13. Кроссплатформенный запуск скриптов Playwright
* **Файлы:** `scripts/shots.mjs`, `scripts/uz-check.mjs`, `scripts/e2e.mjs`
* **Проблема:** В коде жестко зашит Linux-путь к браузеру `/opt/pw-browsers/chromium`. На Windows и macOS запуск падает с ошибкой отсутствия исполняемого файла.
* **Исправление:**
  Во всех трех скриптах использовать переменную окружения `CHROMIUM_PATH`:
  ```javascript
  // БЫЛО:
  const browser = await chromium.launch({ executablePath: '/opt/pw-browsers/chromium', args: ['--no-sandbox'] });

  // СТАЛО:
  const executablePath = process.env.CHROMIUM_PATH || undefined;
  const browser = await chromium.launch({
    ...(executablePath ? { executablePath } : {}),
    args: ['--no-sandbox']
  });
  ```

---

## 4. Порядок выполнения работ для AI-агента

1. **База данных:**
   - Создать файл `server/migrations/022_fk_cleanup.sql`.
   - Запустить миграции: `npm run migrate -w server`.
2. **Backend (Fastify / TypeScript):**
   - Исправить `server/src/app.ts` и `server/src/modules/attendance.ts` (BUG-03).
   - Исправить `server/src/modules/payroll.ts` (BUG-02).
   - Обновить `server/src/org-core.ts` (BUG-04).
   - Заменить реализацию `parseJson` в `server/src/ai.ts` (BUG-05).
   - Обновить Excel-импорт в `server/src/modules/users.ts` (BUG-08).
   - Удалить побочный эффект в `server/src/modules/kb.ts` (BUG-10).
   - Добавить узбекские корни в `server/src/assist-data.ts` (BUG-11).
   - Оптимизировать фиксацию прочтения в `server/src/modules/chat.ts` (BUG-12).
3. **Frontend (Svelte 5):**
   - Устранить краш в `web/src/pages/Home.svelte` (BUG-01).
   - Скорректировать руны в `ChatInfo.svelte`, `Messenger.svelte`, `Offer.svelte` (BUG-06).
   - Добавить валидацию повтора пароля в `web/src/App.svelte` и `web/src/pages/Profile.svelte` (BUG-07).
   - Открыть отображение бонуса в `web/src/pages/Payroll.svelte` (BUG-09).
4. **Инфраструктура и скрипты:**
   - Сделать запуск Chromium кроссплатформенным в `scripts/*.mjs` (BUG-13).
5. **Валидация сборки:**
   - Запустить компиляцию: `npm run build` (убедиться в отсутствии ошибок Vite и TypeScript).
   - Запустить тесты: `npm test`.
