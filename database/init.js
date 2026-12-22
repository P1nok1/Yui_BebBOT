import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import mysql from 'mysql2/promise';
import bcrypt from 'bcryptjs';
import dotenv from 'dotenv';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const DEFAULT_SETTINGS = [
  ['ai_enabled', 'true', 'Global switch for AI responses'],
  ['ai_auto_reply_group', 'true', 'Auto-reply to detected questions inside authorized groups'],
  ['ai_model', process.env.GROQ_MODEL || 'openai/gpt-oss-120b', 'Groq model identifier'],
  ['ai_system_prompt', 'You are a helpful, concise Telegram group assistant. Reply in the same language as the user (Indonesian or English).', 'System prompt sent to Groq AI'],
  ['group_access_only', 'true', 'Restrict bot access to members of active allowed groups'],
  ['work_start_time', '09:00', 'Daily work start time (HH:mm)'],
  ['work_end_time', '17:00', 'Daily work end time (HH:mm)'],
  ['break_start_time', '12:00', 'Default break start time (HH:mm)'],
  ['break_end_time', '13:00', 'Default break end time (HH:mm)'],
  ['break_duration_minutes', '60', 'Allowed break duration in minutes']
];

async function ensureColumn(conn, tableName, columnName, definition) {
  const [rows] = await conn.execute(
    `SELECT COUNT(*) AS cnt
     FROM INFORMATION_SCHEMA.COLUMNS
     WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? AND COLUMN_NAME = ?`,
    [tableName, columnName]
  );
  if (rows[0].cnt === 0) {
    await conn.query(`ALTER TABLE ${tableName} ADD COLUMN ${columnName} ${definition}`);
  }
}

export async function initializeDatabase() {
  const dbName = process.env.DB_NAME || 'bot_telegram_db';
  const dbHost = process.env.DB_HOST || '127.0.0.1';
  const isLocalDb = ['127.0.0.1', 'localhost', '::1'].includes(dbHost);
  const allowPublicKeyRetrieval = process.env.DB_ALLOW_PUBLIC_KEY_RETRIEVAL
    ? process.env.DB_ALLOW_PUBLIC_KEY_RETRIEVAL.toLowerCase() === 'true'
    : isLocalDb;

  const connConfig = {
    host: dbHost,
    port: Number(process.env.DB_PORT || 3306),
    user: process.env.DB_USER || 'root',
    password: process.env.DB_PASSWORD || '',
    allowPublicKeyRetrieval,
    multipleStatements: true
  };

  let adminConn;
  try {
    adminConn = await mysql.createConnection(connConfig);
    try {
      await adminConn.query(
        `CREATE DATABASE IF NOT EXISTS \`${dbName}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`
      );
    } catch (err) {
      // Dedicated least-privilege users may not have global CREATE DATABASE privilege
      if (err.code !== 'ER_DBACCESS_DENIED_ERROR' && err.code !== 'ER_ACCESS_DENIED_ERROR') {
        throw err;
      }
    }
    await adminConn.query(`USE \`${dbName}\``);
  } catch (err) {
    if (adminConn) await adminConn.end().catch(() => {});
    // Retry connecting directly to the target database (for restricted DB users)
    adminConn = await mysql.createConnection({ ...connConfig, database: dbName });
  }

  try {
    const schemaSql = await fs.readFile(path.join(__dirname, 'schema.sql'), 'utf8');
    await adminConn.query(schemaSql);

    // Idempotent column migrations for evolving deployments
    await ensureColumn(adminConn, 'attendances', 'break_start_time', 'DATETIME NULL AFTER check_in_time');
    await ensureColumn(adminConn, 'attendances', 'break_end_time', 'DATETIME NULL AFTER break_start_time');
    await ensureColumn(adminConn, 'attendances', 'break_minutes', 'INT NOT NULL DEFAULT 0 AFTER break_end_time');
    await ensureColumn(adminConn, 'allowed_groups', 'rtmp_url', 'VARCHAR(512) NULL AFTER is_active');
    await ensureColumn(adminConn, 'allowed_groups', 'rtmp_key', 'VARCHAR(512) NULL AFTER rtmp_url');
    await ensureColumn(adminConn, 'allowed_groups', 'mention_only', 'TINYINT(1) NOT NULL DEFAULT 0 AFTER ai_enabled');

    // Seed default admin user from .env if missing
    const adminUsername = (process.env.ADMIN_USERNAME || 'admin').trim();
    const adminPassword = process.env.ADMIN_PASSWORD || 'admin123';
    const [existingUsers] = await adminConn.execute('SELECT id FROM users WHERE username = ?', [adminUsername]);
    if (existingUsers.length === 0) {
      const passwordHash = await bcrypt.hash(adminPassword, 10);
      await adminConn.execute(
        'INSERT INTO users (username, full_name, password_hash, role, telegram_user_id) VALUES (?, ?, ?, ?, ?)',
        [adminUsername, 'Administrator', passwordHash, 'admin', process.env.TELEGRAM_ID ? Number(process.env.TELEGRAM_ID) : null]
      );
      console.log(`[DB] Seeded default admin account (${adminUsername})`);
    }

    // Seed default settings
    for (const [key, value, description] of DEFAULT_SETTINGS) {
      await adminConn.execute(
        `INSERT INTO settings (setting_key, setting_value, description)
         VALUES (?, ?, ?)
         ON DUPLICATE KEY UPDATE description = VALUES(description)`,
        [key, value, description]
      );
    }

    console.log(`[DB] Database "${dbName}" initialized successfully.`);
  } finally {
    await adminConn.end();
  }
}

const isDirectRun = process.argv[1] && path.resolve(process.argv[1]) === __filename;
if (isDirectRun) {
  initializeDatabase()
    .then(() => process.exit(0))
    .catch((err) => {
      console.error('[DB] Initialization failed:', err.message);
      process.exit(1);
    });
}
