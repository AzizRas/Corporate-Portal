# ТЕХНИЧЕСКОЕ ЗАДАНИЕ (ТЗ) №2: РАЗВИТИЕ И МОДЕРНИЗАЦИЯ КОРПОРАТИВНОГО ПОРТАЛА
## Проект: Корпоративный портал Qadam / Darian (`AzizRas/Corporate-Portal`)
> **Назначение документа:** Данное ТЗ предназначено для передачи AI-агенту (или инженеру) для реализации следующего этапа развития портала: внедрение Telegram-подобного чата (Real-Time, реакции, редактирование, медиа, дизайн), PWA и Push-уведомлений, кадрового самообслуживания (справки, КЭДО, отпуска) и расширенной безопасности (2FA / Healthcheck).

---

## 1. Контекст и статус проекта
* **Базовый аудит (ТЗ №1):** Успешно реализован в коммитах `a90130d` и `38a773a` (исправлены P0-краш зарплаты на главной, 403 в зарплате команды, `trustProxy`, целостность FK `022_fk_cleanup.sql`, парсер `ai.ts`, импорт пользователей, смена паролей, S3-хранилище `021_file_storage.sql`).
* **Цель ТЗ №2:** Переход от базового портала к современному корпоративному супераппу с фокусом на UX, мобильность, коммуникации реального времени и автоматизацию HR-рутины.

---

## 2. Сводный реестр задач и эпиков

| Эпик / Модуль | Приоритет | Ключевые файлы | Описание реализации |
| :--- | :--- | :--- | :--- |
| **EPIC-01: Чат как в Telegram (Дизайн и UX)** | **P1 (Высокий)** | `web/src/chat/Chat.svelte`, `web/src/chat/chat.css` | «Телеграмовские» пузыри сообщений со скруглениями и хвостами, группировка сообщений по авторам, время и галочки (`✓`/`✓✓`) внутри пузыря, превью чатов слева (время, автор, последнее сообщение). |
| **EPIC-02: Интерактивный чат (Реакции, Редактирование, Вставка)** | **P1 (Высокий)** | `server/migrations/023_chat_features.sql`, `server/src/modules/chat.ts`, `web/src/chat/Chat.svelte` | Реакции эмодзи (👍, ❤️, 🔥, 😂, 👏, 🎉), редактирование сообщений (`edited_at`), вставка скриншотов из буфера обмена (Ctrl+V) с предпросмотром, индикация «печатает...». |
| **EPIC-03: Real-Time транспорт (SSE / WebSockets)** | **P1 (Высокий)** | `server/src/modules/chat.ts`, `web/src/chat/Chat.svelte`, `web/src/lib/api.ts` | Замена 3.5-секундного HTTP-поллинга на Server-Sent Events (SSE) или Fastify WebSocket для мгновенного получения сообщений без нагрузки на СУБД. |
| **EPIC-04: Мобильность (PWA & Web Push)** | **P2 (Высокий)** | `web/index.html`, `web/public/manifest.json`, `web/public/sw.js`, `server/migrations/024_push.sql` | Установка портала как приложения на телефоне (PWA), оффлайн-кэш оболочки, Web Push уведомления о зарплате, отпусках и личных сообщениях. |
| **EPIC-05: Кадровое самообслуживание (Справки и КЭДО)** | **P2 (Средний)** | `server/src/modules/hr-requests.ts`, `web/src/pages/HrRequests.svelte` | Автоматическая генерация справок с места работы в PDF с QR-кодом проверки подлинности, подача и согласование графика отпусков. |
| **EPIC-06: Безопасность и DevOps (2FA TOTP & Healthcheck)** | **P2 (Средний)** | `server/src/modules/auth.ts`, `server/src/app.ts`, `web/src/pages/Profile.svelte` | Двухфакторная аутентификация TOTP (Google Authenticator) для привилегированных ролей (`admin`, `hr`, `accountant`), эндпоинт `/healthz`. |

---

## 3. Детальные спецификации задач

---

### ЭПИК 1. Дизайн чата в стиле Telegram Web / Desktop

#### 1.1. Рестайлинг пузырей сообщений (Chat Bubbles)
* **Файл:** `web/src/chat/chat.css`, `web/src/chat/Chat.svelte`
* **Требования к верстке:**
  1. **Исходящие сообщения (`.ch-m.me`):**
     - Выравнивание по правому краю.
     - Фон: мягкий акцентный цвет (в светлой теме Telegram-зелёный `#eeffde` / акцент бренда, в тёмной теме `#2b5278` или `var(--accent-tint)`).
     - Скругление углов: `border-radius: 16px 16px 4px 16px` (правый нижний угол с меньшим радиусом, имитирующим хвостик).
  2. **Входящие сообщения (`.ch-m:not(.me)`):**
     - Выравнивание по левому краю.
     - Фон: `var(--card-2)` / чистый контрастный цвет.
     - Скругление углов: `border-radius: 16px 16px 16px 4px` (левый нижний угол с меньшим радиусом).
  3. **Группировка сообщений подряд от одного автора (`.cont`):**
     - Если следующее сообщение написано тем же пользователем с разницей менее 5 минут:
       - Скрывать аватарку и имя автора.
       - Уменьшать верхний отступ (`margin-top: 2px`).
       - Скруглять все 4 угла до 6px с внутренней стороны цепочки.
  4. **Время и галочки прочтения внутри пузыря:**
     - Время (`.ch-time`) и статус доставки/прочтения (`.tick`) должны располагаться **внутри** пузыря `.ch-bub` в правом нижнем углу текстом меньшего размера (11px, `opacity: 0.7`), обтекая текст через `float: right; margin-left: 8px; margin-top: 4px;`.
     - Двойная галочка `✓✓` синего/зеленого цвета при условии, что сообщение прочитано собеседником (`isSeen`).

#### 1.2. Левая панель списка диалогов (Sidebar)
* **Файл:** `web/src/chat/Chat.svelte`, `web/src/chat/chat.css`
* **Требования:**
  1. Элемент чата `.ch-ch` должен отображать:
     - Аватарку собеседника (или значок группы) слева (42px) с онлайн-индикатором.
     - Верхняя строка: Название чата/ФИО собеседника (жирным) + Время последнего сообщения справа серым мелким шрифтом (`14:25`, `Вчера`).
     - Нижняя строка: Превью последнего сообщения в одну строку с многоточием (`Aziz: Договорились!`) + круглый бейдж непрочитанных сообщений справа (`badge`).
  2. Активный чат выделяется мягкой заливкой и акцентной полосой слева.

---

### ЭПИК 2. Интерактивные возможности (Реакции, Редактирование, Буфер обмена)

#### 2.1. Миграция базы данных: реакции и история правок
* **Создать файл:** `server/migrations/023_chat_features.sql`
```sql
-- Реакции на сообщения
CREATE TABLE chat_reactions (
  id serial PRIMARY KEY,
  message_id int NOT NULL REFERENCES chat_messages(id) ON DELETE CASCADE,
  user_id int NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  emoji text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE(message_id, user_id, emoji)
);
CREATE INDEX idx_chat_reactions_msg ON chat_reactions(message_id);

-- Пометка об изменении сообщения
ALTER TABLE chat_messages ADD COLUMN edited_at timestamptz;
```

#### 2.2. Серверные эндпоинты для реакций и редактирования
* **Файл:** `server/src/modules/chat.ts`
* **Эндпоинты:**
  1. `POST /api/chat/messages/:id/react`:
     - Тело: `{ emoji: string }` (разрешенные: `👍`, `❤️`, `🔥`, `😂`, `👏`, `🎉`).
     - Логика: переключатель (toggle) — если реакция пользователя уже стоит, удалить (`DELETE`), если нет — вставить (`INSERT`).
  2. `PATCH /api/chat/messages/:id`:
     - Тело: `{ text: string }`.
     - Проверка: редактировать может только автор сообщения (`m.user_id === req.user.id`) и не позже 24 часов с момента отправки.
     - Обновляет `text`, ставит `edited_at = now()`.
  3. В `GET /api/chat/:ch` добавить выборку реакций:
     - Агрегировать массив реакций к каждому сообщению: `reactions: [{ emoji, count, users: [id, ...] }]`.

#### 2.3. Вставка скриншотов из буфера обмена (Ctrl+V) и Drag-and-Drop
* **Файл:** `web/src/chat/Chat.svelte`
* **Логика:**
  - Навесить слушатель события `onpaste` на поле ввода `textarea`:
  ```ts
  function onPaste(e: ClipboardEvent) {
    const items = e.clipboardData?.items;
    if (!items) return;
    for (const item of items) {
      if (item.type.startsWith('image/')) {
        const file = item.getAsFile();
        if (file) {
          e.preventDefault();
          uploadAndSendImage(file);
          break;
        }
      }
    }
  }
  ```
  - Показать миниатюру вставляемого изображения над полем ввода с кнопкой крестика `✕` для отмены перед отправкой.

#### 2.4. Редактирование сообщений на клиенте
* **Логика:**
  - В меню действий сообщения добавить кнопку «Редактировать» (только для своих сообщений).
  - Нажатие клавиши `ArrowUp` в пустом поле ввода автоматически переводит последнее отправленное пользователем сообщение в режим редактирования.
  - Над полем ввода появляется плашка «Редактирование сообщения» с кнопкой отмены (Esc).

---

### ЭПИК 3. Real-Time доставка (Server-Sent Events)

* **Файлы:** `server/src/modules/chat.ts`, `web/src/chat/Chat.svelte`
* **Архитектурное решение:** Для корпоративного портала легкий и надежный вариант без сложностей с прокси и балансировщиками — **Server-Sent Events (SSE)**.
* **Серверная реализация (`GET /api/chat/stream`):**
  - Клиент открывает постоянное HTTP-соединение.
  - Создается EventEmitter или брокер сообщений в памяти Node.js (`chatBus`).
  - При отправке сообщения, реакции или обновлении статуса прочтения в шину отправляется событие:
  ```ts
  app.get('/api/chat/stream', { preHandler: requireAuth }, (req, reply) => {
    reply.raw.setHeader('Content-Type', 'text/event-stream');
    reply.raw.setHeader('Cache-Control', 'no-cache');
    reply.raw.setHeader('Connection', 'keep-alive');
    const onMsg = (data: any) => {
      reply.raw.write(`data: ${JSON.stringify(data)}\n\n`);
    };
    chatBus.on(`user:${req.user!.id}`, onMsg);
    req.raw.on('close', () => chatBus.off(`user:${req.user!.id}`, onMsg));
  });
  ```
* **Клиентская реализация:**
  - При монтировании `Chat.svelte` создается `new EventSource('/api/chat/stream')`.
  - При получении сообщения пушить его в массив `msgs` без ожидания 3.5-секундного таймера.

---

### ЭПИК 4. Мобильность: PWA (Progressive Web App) и Web Push

#### 4.1. Манифест приложения и иконки
* **Создать файл:** `web/public/manifest.json`
```json
{
  "name": "Qadam Portal",
  "short_name": "Qadam",
  "start_url": "/#/",
  "display": "standalone",
  "background_color": "#0f172a",
  "theme_color": "#3b82f6",
  "icons": [
    { "src": "/icon-192.png", "sizes": "192x192", "type": "image/png" },
    { "src": "/icon-512.png", "sizes": "512x512", "type": "image/png" }
  ]
}
```
* Подключить манифест в `web/index.html`.

#### 4.2. Service Worker (`web/public/sw.js`)
* Реализовать кэширование статичных ассетов (App Shell) и обработку события `push`:
```javascript
self.addEventListener('push', (e) => {
  const data = e.data ? e.data.json() : {};
  e.waitUntil(
    self.registration.showNotification(data.title || 'Qadam Portal', {
      body: data.body,
      icon: '/icon-192.png',
      badge: '/badge-72.png',
      data: { url: data.url || '/#/' }
    })
  );
});
self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  e.waitUntil(clients.openWindow(e.notification.data.url));
});
```

#### 4.3. Хранение подписок Web Push
* **Создать файл:** `server/migrations/024_push.sql`
```sql
CREATE TABLE user_push_subs (
  id serial PRIMARY KEY,
  user_id int NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  endpoint text NOT NULL UNIQUE,
  keys jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
```
* Использовать стандартную библиотеку `web-push` для отправки уведомлений о расчетных листах, личных сообщениях в чате и напоминаниях о смене.

---

### ЭПИК 5. Кадровое самообслуживание (Справки в PDF и отпуска)

#### 5.1. Генерация справок с места работы
* **Файл:** `server/src/modules/hr-requests.ts`
* **Функционал:**
  - Сотрудник нажимает «Заказать справку с места работы» (на русском или узбекском языке).
  - Сервер генерирует PDF с гербовой/фирменной шапкой компании, ФИО, должностью, датой приема и окладом (опционально).
  - В правом нижнем углу генерируется **QR-код** с ссылкой на верификационный публичный эндпоинт `/verify-cert/:code`, подтверждающий, что документ подлинный и выдан порталом компании.
  - Файл моментально скачивается сотрудником или сохраняется в архив документов.

#### 5.2. Визуальный календарь отпусков подразделения
* **Файл:** `web/src/pages/LeavesCalendar.svelte`
* **Функционал:**
  - Диаграмма Ганта / календарная сетка на месяц/квартал для руководителя.
  - Цветовая подсветка: утвержденный отпуск, больничный, заявка на согласовании.
  - Предупреждение руководителя, если пересекаются отпуска сотрудников одной должности.

---

### ЭПИК 6. Безопасность и эксплуатация (2FA TOTP & Healthcheck)

#### 6.1. Двухфакторная аутентификация TOTP
* **Файл:** `server/src/modules/auth.ts`, `web/src/pages/Profile.svelte`
* **Логика:**
  - В профиле: кнопка «Включить 2FA».
  - Сервер генерирует TOTP-секрет (через нативный `crypto` или легковесный модуль), возвращает QR-код `otpauth://...`.
  - Пользователь подтверждает 6-значным кодом из приложения Authenticator.
  - В таблице `users` сохраняется флаг `totp_secret` (зашифрованный) и `totp_enabled = true`.
  - При входе в систему после ввода логина/пароля запрашивается второй шаг (6 цифр).
  - Для ролей `admin` и `accountant` включение 2FA является обязательным политикой безопасности.

#### 6.2. Системный эндпоинт Healthcheck
* **Файл:** `server/src/app.ts`
* **Эндпоинт:** `GET /healthz` (без авторизации):
```ts
app.get('/healthz', async (req, reply) => {
  try {
    const dbRes = await pool.query('SELECT 1');
    const storageOk = storageKind() === 's3' ? true : true; // пинг бакета при необходимости
    return { status: 'ok', time: new Date().toISOString(), db: 'connected', uptime: process.uptime() };
  } catch (err) {
    return reply.code(503).send({ status: 'unhealthy', error: String(err) });
  }
});
```

---

## 4. Пошаговый план внедрения для AI-агента

1. **Этап 1: Чат (Дизайн + Интерактив)**
   - Применить миграцию `023_chat_features.sql`.
   - Обновить стили `chat.css` (хвосты пузырей, группировка, галочки и время внутри).
   - Реализовать реакции эмодзи и редактирование сообщений в `chat.ts` и `Chat.svelte`.
   - Добавить обработчик вставки изображений из буфера обмена (Ctrl+V).
2. **Этап 2: Real-Time SSE**
   - Добавить брокер событий `chatBus` в `server/src/modules/chat.ts`.
   - Подключить `EventSource` на клиенте `Chat.svelte`.
3. **Этап 3: PWA и Push**
   - Добавить `manifest.json`, `sw.js` и иконки в `web/public/`.
   - Применить миграцию `024_push.sql` и подключить веб-пуши.
4. **Этап 4: Кадровые сервисы и 2FA**
   - Реализовать генерацию PDF-справок с QR-кодом проверки.
   - Добавить двухфакторную авторизацию TOTP в модуль аутентификации.
   - Добавить роут `/healthz` для мониторинга.
5. **Этап 5: Сборка и верификация**
   - Выполнить `npm run build` (контроль чистоты сборки Vite и отсутствия ошибок TypeScript).
   - Запустить тесты: `npm test`.
