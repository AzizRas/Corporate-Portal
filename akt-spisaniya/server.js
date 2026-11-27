import express from 'express';
import multer from 'multer';
import path from 'node:path';
import fs from 'node:fs';
import crypto from 'node:crypto';
import * as XLSX from 'xlsx';
import { db, STATUS_LABELS, REASON_CATEGORIES, ROLE_LABELS } from './lib/db.js';
import { parseApplications } from './lib/parser.js';
import {
  verifyPassword,
  hashPassword,
  createSession,
  getSessionUser,
  parseCookies,
} from './lib/auth.js';

const PORT = Number(process.env.PORT || 3050);
const UPLOADS_DIR = path.resolve(process.env.UPLOADS_DIR || 'uploads');
fs.mkdirSync(UPLOADS_DIR, { recursive: true });

const app = express();
app.use(express.json({ limit: '5mb' }));
app.use(express.static(path.resolve('public')));

const storage = multer.diskStorage({
  destination: (_req, _file, cb) => cb(null, UPLOADS_DIR),
  filename: (_req, file, cb) => {
    const ext = path.extname(file.originalname || '').slice(0, 12);
    const id = crypto.randomBytes(8).toString('hex');
    cb(null, `${Date.now()}-${id}${ext}`);
  },
});

const upload = multer({
  storage,
  limits: { fileSize: 25 * 2024 * 1024, files: 10 },
});

function requireAuth(req, res, next) {
  const user = getSessionUser(req);
  if (!user) {
    return res.status(401).json({ error: 'Требуется авторизация' });
  }
  req.user = user;
  next();
}

function requireAdmin(req, res, next) {
  if (req.user?.role !== 'admin') {
    return res.status(403).json({ error: 'Доступ только для администратора' });
  }
  next();
}

app.use('/uploads', requireAuth, express.static(UPLOADS_DIR));

function addHistory(actId, actorName, actorRole, action, details = '') {
  db.prepare(
    `INSERT INTO act_history (act_id, actor_name, actor_role, action, details) VALUES (?, ?, ?, ?, ?)`
  ).run(actId, actorName || 'Система', actorRole || 'system', action, details);
}

function resolveApprover(approverIdRaw) {
  if (approverIdRaw === undefined || approverIdRaw === null || approverIdRaw === '') {
    return { approver_id: null, approver_name: '' };
  }
  const id = Number(approverIdRaw);
  const u = db
    .prepare(`SELECT id, full_name, can_approve, is_active FROM users WHERE id = ?`)
    .get(id);
  if (!u || !u.is_active) {
    throw new Error('Выбранный согласующий не найден или неактивен');
  }
  if (!u.can_approve) {
    throw new Error(`Пользователь ${u.full_name} не имеет права на одобрение`);
  }
  return { approver_id: u.id, approver_name: u.full_name };
}

function buildActsFilter(query) {
  const where = [];
  const params = [];

  if (query.q && String(query.q).trim()) {
    const q = `%${String(query.q).trim()}%`;
    where.push(
      `(a.ticket_no LIKE ? OR a.client_name LIKE ? OR a.phone LIKE ? OR a.product LIKE ? OR a.master LIKE ? OR a.address LIKE ? OR a.defect LIKE ? OR a.reason_text LIKE ? OR a.approver_name LIKE ?)`
    );
    params.push(q, q, q, q, q, q, q, q, q);
  }
  if (query.status && query.status !== 'all') {
    where.push('a.status = ?');
    params.push(query.status);
  }
  if (query.urgent === '1' || query.urgent === 'true') {
    where.push('a.is_urgent = 1');
  }
  if (query.brand_aware === '0') {
    where.push('a.brand_manager_aware = 0');
  } else if (query.brand_aware === '1') {
    where.push('a.brand_manager_aware = 1');
  }
  if (query.reason_category && query.reason_category !== 'all') {
    where.push('a.reason_category = ?');
    params.push(query.reason_category);
  }
  if (query.type_code && query.type_code !== 'all') {
    where.push('a.type_code = ?');
    params.push(query.type_code);
  }
  if (query.master && query.master !== 'all') {
    where.push('a.master = ?');
    params.push(query.master);
  }
  if (query.approver_id && query.approver_id !== 'all') {
    where.push('a.approver_id = ?');
    params.push(Number(query.approver_id));
  }
  if (query.date_from) {
    where.push(`date(a.created_at) >= date(?)`);
    params.push(query.date_from);
  }
  if (query.date_to) {
    where.push(`date(a.created_at) <= date(?)`);
    params.push(query.date_to);
  }

  return {
    whereSql: where.length ? `WHERE ${where.join(' AND ')}` : '',
    params,
  };
}

// --- Авторизация ---
app.post('/api/auth/login', (req, res) => {
  const { username, password } = req.body || {};
  const login = String(username || '').trim().toLowerCase();
  const pw = String(password || '');
  if (!login || !pw) {
    return res.status(400).json({ error: 'Введите логин и пароль' });
  }

  const user = db
    .prepare(`SELECT * FROM users WHERE lower(username) = ?`)
    .get(login);

  if (!user || !user.is_active || !verifyPassword(pw, user.password_hash)) {
    return res.status(401).json({ error: 'Неверный логин или пароль' });
  }

  const { token } = createSession(user.id);
  res.setHeader(
    'Set-Cookie',
    `akt_session=${encodeURIComponent(token)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${7 * 24 * 3600}`
  );

  res.json({
    user: {
      id: user.id,
      username: user.username,
      full_name: user.full_name,
      role: user.role,
      can_approve: Boolean(user.can_approve),
    },
  });
});

app.post('/api/auth/logout', (req, res) => {
  const cookies = parseCookies(req.headers.cookie);
  if (cookies.akt_session) {
    db.prepare(`DELETE FROM sessions WHERE token = ?`).run(cookies.akt_session);
  }
  res.setHeader('Set-Cookie', `akt_session=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`);
  res.json({ ok: true });
});

app.get('/api/auth/me', (req, res) => {
  const user = getSessionUser(req);
  if (!user) return res.status(401).json({ error: 'Не авторизован' });
  res.json({ user });
});

// --- Пользователи ---
app.get('/api/users', requireAuth, (_req, res) => {
  const users = db
    .prepare(
      `SELECT id, username, full_name, role, can_approve, is_active, created_at
       FROM users ORDER BY is_active DESC, can_approve DESC, full_name ASC`
    )
    .all()
    .map((u) => ({ ...u, can_approve: Boolean(u.can_approve), is_active: Boolean(u.is_active) }));
  res.json({ users });
});

app.post('/api/users', requireAuth, requireAdmin, (req, res) => {
  const { username, full_name, role = 'employee', can_approve = false, password } = req.body || {};
  const login = String(username || '').trim().toLowerCase();
  const name = String(full_name || '').trim();
  const pw = String(password || '');

  if (!login || !name || pw.length < 4) {
    return res.status(400).json({ error: 'Укажите логин, ФИО и пароль (от 4 символов)' });
  }
  if (!ROLE_LABELS[role]) {
    return res.status(400).json({ error: 'Некорректная роль' });
  }

  try {
    const info = db
      .prepare(
        `INSERT INTO users (username, full_name, role, can_approve, password_hash) VALUES (?, ?, ?, ?, ?)`
      )
      .run(login, name, role, can_approve ? 1 : 0, hashPassword(pw));

    const created = db
      .prepare(`SELECT id, username, full_name, role, can_approve, is_active, created_at FROM users WHERE id = ?`)
      .get(Number(info.lastInsertRowid));
    res.status(201).json({ user: created });
  } catch (err) {
    if (String(err.message).includes('UNIQUE')) {
      return res.status(409).json({ error: 'Пользователь с таким логином уже существует' });
    }
    throw err;
  }
});

app.patch('/api/users/:id', requireAuth, requireAdmin, (req, res) => {
  const id = Number(req.params.id);
  const existing = db.prepare(`SELECT * FROM users WHERE id = ?`).get(id);
  if (!existing) return res.status(404).json({ error: 'Пользователь не найден' });

  const b = req.body || {};
  const updates = [];
  const params = [];

  if (b.full_name !== undefined) {
    updates.push('full_name = ?');
    params.push(String(b.full_name).trim());
  }
  if (b.role !== undefined && ROLE_LABELS[b.role]) {
    updates.push('role = ?');
    params.push(b.role);
  }
  if (b.can_approve !== undefined) {
    updates.push('can_approve = ?');
    params.push(b.can_approve ? 1 : 0);
  }
  if (b.is_active !== undefined) {
    updates.push('is_active = ?');
    params.push(b.is_active ? 1 : 0);
  }
  if (b.password && String(b.password).length >= 4) {
    updates.push('password_hash = ?');
    params.push(hashPassword(String(b.password)));
  }

  if (updates.length) {
    params.push(id);
    db.prepare(`UPDATE users SET ${updates.join(', ')} WHERE id = ?`).run(...params);
    if (b.full_name !== undefined) {
      db.prepare(`UPDATE acts SET approver_name = ? WHERE approver_id = ?`).run(
        String(b.full_name).trim(),
        id
      );
    }
  }

  const updated = db
    .prepare(`SELECT id, username, full_name, role, can_approve, is_active, created_at FROM users WHERE id = ?`)
    .get(id);
  res.json({ user: updated });
});

// --- Метаданные ---
app.get('/api/meta', requireAuth, (_req, res) => {
  const masters = db
    .prepare(`SELECT DISTINCT master FROM acts WHERE master != '' ORDER BY master`)
    .all()
    .map((r) => r.master);
  const typeCodes = db
    .prepare(`SELECT DISTINCT type_code FROM acts WHERE type_code != '' ORDER BY type_code`)
    .all()
    .map((r) => r.type_code);
  const approvers = db
    .prepare(`SELECT id, full_name, role FROM users WHERE can_approve = 1 AND is_active = 1 ORDER BY full_name`)
    .all();

  res.json({
    statuses: STATUS_LABELS,
    roles: ROLE_LABELS,
    reasonCategories: REASON_CATEGORIES,
    masters,
    typeCodes,
    approvers,
  });
});

// Авторазбор текста заявки
app.post('/api/parse', requireAuth, (req, res) => {
  const { text } = req.body || {};
  if (!text || !String(text).trim()) {
    return res.status(400).json({ error: 'Вставьте текст заявки для разбора' });
  }
  const parsed = parseApplications(String(text));
  const checkStmt = db.prepare(`SELECT id, status FROM acts WHERE ticket_no = ? LIMIT 1`);
  const items = parsed.map((item) => {
    const existing = item.ticket_no ? checkStmt.get(item.ticket_no) : null;
    return {
      ...item,
      duplicate: existing ? { id: existing.id, status: existing.status } : null,
    };
  });
  res.json({ items });
});

// Список актов с фильтрами
app.get('/api/acts', requireAuth, (req, res) => {
  const { whereSql, params } = buildActsFilter(req.query);
  const sql = `
    SELECT a.*,
      (SELECT COUNT(*) FROM act_attachments att WHERE att.act_id = a.id) AS attachments_count
    FROM acts a
    ${whereSql}
    ORDER BY a.is_urgent DESC, a.id DESC
    LIMIT 500
  `;
  const rows = db.prepare(sql).all(...params);
  res.json({ items: rows });
});

// Карточка акта
app.get('/api/acts/:id', requireAuth, (req, res) => {
  const id = Number(req.params.id);
  const act = db.prepare(`SELECT * FROM acts WHERE id = ?`).get(id);
  if (!act) return res.status(404).json({ error: 'Акт не найден' });

  const attachments = db
    .prepare(`SELECT * FROM act_attachments WHERE act_id = ? ORDER BY id DESC`)
    .all(id);
  const history = db
    .prepare(`SELECT * FROM act_history WHERE act_id = ? ORDER BY id DESC`)
    .all(id);

  res.json({ act, attachments, history });
});

// Создание акта
app.post('/api/acts', requireAuth, (req, res) => {
  const b = req.body || {};
  const ticketNo = String(b.ticket_no || '').trim();
  if (!ticketNo) {
    return res.status(400).json({ error: 'Не указан номер заявки (№)' });
  }

  let approver;
  try {
    approver = resolveApprover(b.approver_id);
  } catch (err) {
    return res.status(400).json({ error: err.message });
  }

  const info = db
    .prepare(
      `INSERT INTO acts (
        ticket_no, type_code, client_name, phone, product, service,
        master, address, defect, reason_category, reason_text,
        is_urgent, brand_manager_aware, brand_manager_name,
        brand_manager_notified_at, accepted_by, ticket_time,
        status, approver_id, approver_name, raw_text, created_by, created_by_role
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      ticketNo,
      String(b.type_code || '').trim(),
      String(b.client_name || '').trim(),
      String(b.phone || '').trim(),
      String(b.product || '').trim(),
      String(b.service || '').trim(),
      String(b.master || '').trim(),
      String(b.address || '').trim(),
      String(b.defect || '').trim(),
      String(b.reason_category || 'Другое').trim(),
      String(b.reason_text || '').trim(),
      b.is_urgent ? 1 : 0,
      b.brand_manager_aware ? 1 : 0,
      String(b.brand_manager_name || '').trim(),
      b.brand_manager_aware ? new Date().toISOString() : null,
      String(b.accepted_by || '').trim(),
      String(b.ticket_time || '').trim(),
      'new',
      approver.approver_id,
      approver.approver_name,
      String(b.raw_text || '').trim(),
      req.user.full_name,
      req.user.role
    );

  const newId = Number(info.lastInsertRowid);
  addHistory(
    newId,
    req.user.full_name,
    req.user.role,
    'Создан акт списания',
    `Заявка №${ticketNo}, причина: ${b.reason_category || 'Другое'}${
      approver.approver_name ? `, согласующий: ${approver.approver_name}` : ''
    }${b.is_urgent ? ' (СРОЧНО)' : ''}`
  );

  const created = db.prepare(`SELECT * FROM acts WHERE id = ?`).get(newId);
  res.status(201).json({ act: created });
});

// Редактирование полей акта
app.patch('/api/acts/:id', requireAuth, (req, res) => {
  const id = Number(req.params.id);
  const existing = db.prepare(`SELECT * FROM acts WHERE id = ?`).get(id);
  if (!existing) return res.status(404).json({ error: 'Акт не найден' });

  const b = req.body || {};
  const fields = [
    'ticket_no',
    'type_code',
    'client_name',
    'phone',
    'product',
    'service',
    'master',
    'address',
    'defect',
    'reason_category',
    'reason_text',
    'accepted_by',
    'ticket_time',
    'brand_manager_name',
  ];

  const updates = [];
  const params = [];

  for (const f of fields) {
    if (b[f] !== undefined) {
      updates.push(`${f} = ?`);
      params.push(String(b[f] ?? '').trim());
    }
  }
  if (b.is_urgent !== undefined) {
    updates.push('is_urgent = ?');
    params.push(b.is_urgent ? 1 : 0);
  }
  if (b.approver_id !== undefined) {
    try {
      const approver = resolveApprover(b.approver_id);
      updates.push('approver_id = ?', 'approver_name = ?');
      params.push(approver.approver_id, approver.approver_name);
    } catch (err) {
      return res.status(400).json({ error: err.message });
    }
  }
  if (b.brand_manager_aware !== undefined) {
    updates.push('brand_manager_aware = ?');
    params.push(b.brand_manager_aware ? 1 : 0);
    if (b.brand_manager_aware && !existing.brand_manager_notified_at) {
      updates.push('brand_manager_notified_at = ?');
      params.push(new Date().toISOString());
    }
  }

  if (!updates.length) {
    return res.json({ act: existing });
  }

  updates.push(`updated_at = datetime('now', 'localtime')`);
  params.push(id);

  db.prepare(`UPDATE acts SET ${updates.join(', ')} WHERE id = ?`).run(...params);
  addHistory(id, req.user.full_name, req.user.role, 'Редактирование акта', 'Обновлены данные акта');

  const updated = db.prepare(`SELECT * FROM acts WHERE id = ?`).get(id);
  res.json({ act: updated });
});

// Смена статуса согласования (одобрение/отклонение/списание — ТОЛЬКО выбранным согласующим)
app.post('/api/acts/:id/status', requireAuth, (req, res) => {
  const id = Number(req.params.id);
  const existing = db.prepare(`SELECT * FROM acts WHERE id = ?`).get(id);
  if (!existing) return res.status(404).json({ error: 'Акт не найден' });

  const { status, decision_comment } = req.body || {};
  if (!STATUS_LABELS[status]) {
    return res.status(400).json({ error: 'Некорректный статус' });
  }

  const protectedStatuses = ['approved', 'rejected', 'written_off'];
  if (protectedStatuses.includes(status)) {
    if (!existing.approver_id) {
      return res.status(400).json({ error: 'Сначала выберите согласующего для этого акта' });
    }
    if (req.user.id !== existing.approver_id) {
      return res.status(403).json({
        error: `Одобрять/отклонять этот акт может только выбранный согласующий: ${existing.approver_name}`,
      });
    }
  }

  db.prepare(
    `UPDATE acts SET status = ?, decision_comment = ?, updated_at = datetime('now', 'localtime') WHERE id = ?`
  ).run(status, String(decision_comment ?? existing.decision_comment ?? '').trim(), id);

  addHistory(
    id,
    req.user.full_name,
    req.user.role,
    `Статус: ${STATUS_LABELS[existing.status]} → ${STATUS_LABELS[status]}`,
    decision_comment ? `Комментарий: ${decision_comment}` : ''
  );

  const updated = db.prepare(`SELECT * FROM acts WHERE id = ?`).get(id);
  res.json({ act: updated });
});

// Отметка бренд-менеджера
app.post('/api/acts/:id/brand-notify', requireAuth, (req, res) => {
  const id = Number(req.params.id);
  const existing = db.prepare(`SELECT * FROM acts WHERE id = ?`).get(id);
  if (!existing) return res.status(404).json({ error: 'Акт не найден' });

  const { aware = true, brand_manager_name } = req.body || {};
  const isAware = aware ? 1 : 0;
  const managerName = String(brand_manager_name || req.user.full_name || existing.brand_manager_name || 'Бренд-менеджер').trim();

  db.prepare(
    `UPDATE acts
     SET brand_manager_aware = ?,
         brand_manager_name = ?,
         brand_manager_notified_at = CASE WHEN ? = 1 THEN datetime('now', 'localtime') ELSE NULL END,
         updated_at = datetime('now', 'localtime')
     WHERE id = ?`
  ).run(isAware, managerName, isAware, id);

  addHistory(
    id,
    req.user.full_name,
    req.user.role,
    isAware ? 'Бренд-менеджер ознакомлен' : 'Снята отметка бренд-менеджера',
    isAware ? `Подтвердил: ${managerName}` : ''
  );

  const updated = db.prepare(`SELECT * FROM acts WHERE id = ?`).get(id);
  res.json({ act: updated });
});

// Загрузка вложений
app.post('/api/acts/:id/attachments', requireAuth, upload.array('files', 10), (req, res) => {
  const id = Number(req.params.id);
  const existing = db.prepare(`SELECT id FROM acts WHERE id = ?`).get(id);
  if (!existing) return res.status(404).json({ error: 'Акт не найден' });

  const files = req.files || [];
  const insertStmt = db.prepare(
    `INSERT INTO act_attachments (act_id, original_name, stored_name, mime_type, size_bytes, uploaded_by)
     VALUES (?, ?, ?, ?, ?, ?)`
  );

  const inserted = [];
  for (const f of files) {
    const origName = Buffer.from(f.originalname || 'file', 'latin1').toString('utf8');
    const info = insertStmt.run(
      id,
      origName,
      f.filename,
      f.mimetype || 'application/octet-stream',
      f.size || 0,
      req.user.full_name
    );
    inserted.push({
      id: Number(info.lastInsertRowid),
      act_id: id,
      original_name: origName,
      stored_name: f.filename,
      mime_type: f.mimetype,
      size_bytes: f.size,
      uploaded_by: req.user.full_name,
    });
  }

  if (inserted.length) {
    addHistory(id, req.user.full_name, req.user.role, 'Загружены файлы', inserted.map((x) => x.original_name).join(', '));
  }

  res.status(201).json({ attachments: inserted });
});

// Удаление вложения
app.delete('/api/acts/:id/attachments/:attId', requireAuth, (req, res) => {
  const id = Number(req.params.id);
  const attId = Number(req.params.attId);
  const att = db.prepare(`SELECT * FROM act_attachments WHERE id = ? AND act_id = ?`).get(attId, id);
  if (!att) return res.status(404).json({ error: 'Файл не найден' });

  db.prepare(`DELETE FROM act_attachments WHERE id = ?`).run(attId);
  const filePath = path.join(UPLOADS_DIR, att.stored_name);
  if (fs.existsSync(filePath)) fs.unlinkSync(filePath);

  addHistory(id, req.user.full_name, req.user.role, 'Удалён файл', att.original_name);
  res.json({ ok: true });
});

// Удаление акта
app.delete('/api/acts/:id', requireAuth, (req, res) => {
  const id = Number(req.params.id);
  const atts = db.prepare(`SELECT stored_name FROM act_attachments WHERE act_id = ?`).all(id);
  const info = db.prepare(`DELETE FROM acts WHERE id = ?`).run(id);
  if (!info.changes) return res.status(404).json({ error: 'Акт не найден' });

  for (const a of atts) {
    const filePath = path.join(UPLOADS_DIR, a.stored_name);
    if (fs.existsSync(filePath)) fs.unlinkSync(filePath);
  }
  res.json({ ok: true });
});

// Аналитика и уведомления
app.get('/api/analytics', requireAuth, (_req, res) => {
  const totals = db
    .prepare(
      `SELECT
        COUNT(*) AS total,
        SUM(CASE WHEN is_urgent = 1 AND status NOT IN ('written_off', 'rejected') THEN 1 ELSE 0 END) AS active_urgent,
        SUM(CASE WHEN brand_manager_aware = 0 AND status NOT IN ('written_off', 'rejected') THEN 1 ELSE 0 END) AS awaiting_brand_manager,
        SUM(CASE WHEN status = 'new' THEN 1 ELSE 0 END) AS status_new,
        SUM(CASE WHEN status = 'review' THEN 1 ELSE 0 END) AS status_review,
        SUM(CASE WHEN status = 'approved' THEN 1 ELSE 0 END) AS status_approved,
        SUM(CASE WHEN status = 'written_off' THEN 1 ELSE 0 END) AS status_written_off,
        SUM(CASE WHEN status = 'rejected' THEN 1 ELSE 0 END) AS status_rejected
      FROM acts`
    )
    .get();

  const byReason = db
    .prepare(`SELECT reason_category AS label, COUNT(*) AS count FROM acts GROUP BY reason_category ORDER BY count DESC`)
    .all();

  const byMaster = db
    .prepare(`SELECT COALESCE(NULLIF(master, ''), 'Не указан') AS label, COUNT(*) AS count FROM acts GROUP BY label ORDER BY count DESC LIMIT 10`)
    .all();

  const byType = db
    .prepare(`SELECT COALESCE(NULLIF(type_code, ''), 'Не указан') AS label, COUNT(*) AS count FROM acts GROUP BY label ORDER BY count DESC`)
    .all();

  const byProduct = db
    .prepare(`SELECT COALESCE(NULLIF(product, ''), 'Не указан') AS label, COUNT(*) AS count FROM acts GROUP BY label ORDER BY count DESC LIMIT 10`)
    .all();

  const pendingNotifications = db
    .prepare(
      `SELECT id, ticket_no, product, master, is_urgent, brand_manager_aware, status, created_at
       FROM acts
       WHERE brand_manager_aware = 0 AND status NOT IN ('written_off', 'rejected')
       ORDER BY is_urgent DESC, id DESC
       LIMIT 30`
    )
    .all();

  res.json({
    totals,
    byReason,
    byMaster,
    byType,
    byProduct,
    pendingNotifications,
  });
});

// Экспорт в Excel (.xlsx)
app.get('/api/export/xlsx', requireAuth, (req, res) => {
  const { whereSql, params } = buildActsFilter(req.query);
  const rows = db
    .prepare(
      `SELECT a.*,
        (SELECT COUNT(*) FROM act_attachments att WHERE att.act_id = a.id) AS attachments_count
       FROM acts a
       ${whereSql}
       ORDER BY a.id DESC`
    )
    .all(...params);

  const sheetData = rows.map((r) => ({
    'ID': r.id,
    '№ Заявки': r.ticket_no,
    'Статус': STATUS_LABELS[r.status] || r.status,
    'Согласующий': r.approver_name || 'Не назначен',
    'Тип (Tur)': r.type_code,
    'Клиент': r.client_name,
    'Телефон': r.phone,
    'Товар': r.product,
    'Услуга': r.service,
    'Мастер': r.master,
    'Принят мастером': r.accepted_by,
    'Адрес': r.address,
    'Дефект': r.defect,
    'Категория причины': r.reason_category,
    'Причина списания': r.reason_text,
    'Срочно': r.is_urgent ? 'Да' : 'Нет',
    'Бренд-менеджер в курсе': r.brand_manager_aware ? 'Да' : 'Нет',
    'Бренд-менеджер': r.brand_manager_name,
    'Комментарий решения': r.decision_comment,
    'Файлов': r.attachments_count,
    'Время заявки': r.ticket_time,
    'Создал': r.created_by,
    'Дата создания': r.created_at,
  }));

  const wb = XLSX.utils.book_new();
  const ws = XLSX.utils.json_to_sheet(sheetData.length ? sheetData : [{ 'Сообщение': 'Нет записей по выбранным фильтрам' }]);
  ws['!cols'] = [
    { wch: 6 }, { wch: 12 }, { wch: 14 }, { wch: 20 }, { wch: 10 }, { wch: 18 }, { wch: 14 },
    { wch: 28 }, { wch: 20 }, { wch: 18 }, { wch: 18 }, { wch: 30 }, { wch: 35 },
    { wch: 24 }, { wch: 32 }, { wch: 10 }, { wch: 20 }, { wch: 18 }, { wch: 24 },
    { wch: 8 }, { wch: 12 }, { wch: 16 }, { wch: 20 },
  ];
  XLSX.utils.book_append_sheet(wb, ws, 'Акты списания');

  const buf = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' });
  const filename = `akt-spisaniya-${new Date().toISOString().slice(0, 10)}.xlsx`;

  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
  res.send(buf);
});

app.listen(PORT, () => {
  console.log(`Сервер учёта актов списания запущен: http://localhost:${PORT}`);
});
