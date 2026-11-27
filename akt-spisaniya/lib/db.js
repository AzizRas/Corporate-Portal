import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';

const DATA_DIR = path.resolve(process.env.DATA_DIR || 'data');
const DB_PATH = path.join(DATA_DIR, 'acts.db');

fs.mkdirSync(DATA_DIR, { recursive: true });

export const db = new DatabaseSync(DB_PATH);
db.exec('PRAGMA journal_mode = WAL;');
db.exec('PRAGMA foreign_keys = ON;');

db.exec(`
  CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    username TEXT NOT NULL UNIQUE,
    full_name TEXT NOT NULL,
    role TEXT NOT NULL DEFAULT 'employee',
    can_approve INTEGER NOT NULL DEFAULT 0,
    password_hash TEXT NOT NULL,
    is_active INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
  );

  CREATE TABLE IF NOT EXISTS sessions (
    token TEXT PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    expires_at TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
  );

  CREATE TABLE IF NOT EXISTS acts (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    ticket_no TEXT NOT NULL,
    type_code TEXT DEFAULT '',
    client_name TEXT DEFAULT '',
    phone TEXT DEFAULT '',
    product TEXT DEFAULT '',
    service TEXT DEFAULT '',
    master TEXT DEFAULT '',
    address TEXT DEFAULT '',
    defect TEXT DEFAULT '',
    reason_category TEXT DEFAULT 'Другое',
    reason_text TEXT DEFAULT '',
    is_urgent INTEGER DEFAULT 0,
    brand_manager_aware INTEGER DEFAULT 0,
    brand_manager_name TEXT DEFAULT '',
    brand_manager_notified_at TEXT DEFAULT NULL,
    accepted_by TEXT DEFAULT '',
    ticket_time TEXT DEFAULT '',
    status TEXT NOT NULL DEFAULT 'new',
    approver_id INTEGER DEFAULT NULL REFERENCES users(id) ON DELETE SET NULL,
    approver_name TEXT DEFAULT '',
    decision_comment TEXT DEFAULT '',
    raw_text TEXT DEFAULT '',
    created_by TEXT DEFAULT 'Сотрудник',
    created_by_role TEXT DEFAULT 'employee',
    created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
    updated_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
  );

  CREATE INDEX IF NOT EXISTS idx_acts_ticket_no ON acts(ticket_no);
  CREATE INDEX IF NOT EXISTS idx_acts_status ON acts(status);
  CREATE INDEX IF NOT EXISTS idx_acts_created_at ON acts(created_at);

  CREATE TABLE IF NOT EXISTS act_attachments (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    act_id INTEGER NOT NULL REFERENCES acts(id) ON DELETE CASCADE,
    original_name TEXT NOT NULL,
    stored_name TEXT NOT NULL,
    mime_type TEXT NOT NULL,
    size_bytes INTEGER NOT NULL,
    uploaded_by TEXT DEFAULT 'Сотрудник',
    created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
  );

  CREATE TABLE IF NOT EXISTS act_history (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    act_id INTEGER NOT NULL REFERENCES acts(id) ON DELETE CASCADE,
    actor_name TEXT NOT NULL,
    actor_role TEXT NOT NULL,
    action TEXT NOT NULL,
    details TEXT DEFAULT '',
    created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
  );
`);

// Миграция существующей БД, если таблица acts была создана ранее без approver_id/approver_name
const actCols = db.prepare(`PRAGMA table_info(acts)`).all().map((c) => c.name);
if (!actCols.includes('approver_id')) {
  db.exec(`ALTER TABLE acts ADD COLUMN approver_id INTEGER DEFAULT NULL REFERENCES users(id) ON DELETE SET NULL;`);
}
if (!actCols.includes('approver_name')) {
  db.exec(`ALTER TABLE acts ADD COLUMN approver_name TEXT DEFAULT '';`);
}

function seedHash(pw) {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(pw, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

// Начальные пользователи при первом запуске
const userCount = db.prepare(`SELECT COUNT(*) AS cnt FROM users`).get().cnt;
if (userCount === 0) {
  const insertUser = db.prepare(
    `INSERT INTO users (username, full_name, role, can_approve, password_hash) VALUES (?, ?, ?, ?, ?)`
  );
  insertUser.run('admin', 'Администратор', 'admin', 1, seedHash(process.env.ADMIN_PASSWORD || 'admin123'));
  insertUser.run('manager', 'Руководитель', 'manager', 1, seedHash('manager123'));
  insertUser.run('brand', 'Бренд-менеджер', 'brand_manager', 1, seedHash('brand123'));
  insertUser.run('user', 'Сотрудник', 'employee', 0, seedHash('user123'));
}

export const ROLE_LABELS = {
  employee: 'Сотрудник / Мастер',
  brand_manager: 'Бренд-менеджер',
  manager: 'Руководитель / Склад',
  admin: 'Администратор',
};

export const STATUS_LABELS = {
  new: 'Новая',
  review: 'На проверке',
  approved: 'Одобрено',
  rejected: 'Отклонено',
  written_off: 'Списано',
};

export const REASON_CATEGORIES = [
  'Заводской брак',
  'Невозможность ремонта',
  'Отсутствие запчастей',
  'Экономическая нецелесообразность',
  'Механическое повреждение',
  'Повторный дефект',
  'Другое',
];
