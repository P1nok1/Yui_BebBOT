CREATE TABLE IF NOT EXISTS users (
  id INT AUTO_INCREMENT PRIMARY KEY,
  username VARCHAR(64) NOT NULL UNIQUE,
  full_name VARCHAR(120) NOT NULL,
  password_hash VARCHAR(255) NOT NULL,
  role ENUM('admin', 'operator') NOT NULL DEFAULT 'admin',
  telegram_user_id BIGINT NULL,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS settings (
  id INT AUTO_INCREMENT PRIMARY KEY,
  setting_key VARCHAR(100) NOT NULL UNIQUE,
  setting_value TEXT NULL,
  description VARCHAR(255) NULL,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS allowed_groups (
  id INT AUTO_INCREMENT PRIMARY KEY,
  chat_id BIGINT NOT NULL UNIQUE,
  title VARCHAR(255) NOT NULL DEFAULT 'Untitled Group',
  chat_type VARCHAR(32) NOT NULL DEFAULT 'supergroup',
  ai_enabled TINYINT(1) NOT NULL DEFAULT 1,
  mention_only TINYINT(1) NOT NULL DEFAULT 0,
  is_active TINYINT(1) NOT NULL DEFAULT 1,
  rtmp_url VARCHAR(512) NULL,
  rtmp_key VARCHAR(512) NULL,
  added_by BIGINT NULL,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS employees (
  id INT AUTO_INCREMENT PRIMARY KEY,
  employee_code VARCHAR(32) NOT NULL UNIQUE,
  telegram_user_id BIGINT NULL UNIQUE,
  telegram_username VARCHAR(100) NULL,
  full_name VARCHAR(150) NOT NULL,
  department VARCHAR(100) NULL,
  position VARCHAR(100) NULL,
  status ENUM('active', 'inactive') NOT NULL DEFAULT 'active',
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS attendances (
  id INT AUTO_INCREMENT PRIMARY KEY,
  employee_id INT NOT NULL,
  attendance_date DATE NOT NULL,
  check_in_time DATETIME NULL,
  break_start_time DATETIME NULL,
  break_end_time DATETIME NULL,
  break_minutes INT NOT NULL DEFAULT 0,
  check_out_time DATETIME NULL,
  work_hours DECIMAL(5,2) NOT NULL DEFAULT 0.00,
  status ENUM('present', 'late', 'sick', 'permit', 'annual', 'absent') NOT NULL DEFAULT 'present',
  notes TEXT NULL,
  source ENUM('telegram', 'web') NOT NULL DEFAULT 'telegram',
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY uq_employee_date (employee_id, attendance_date),
  CONSTRAINT fk_attendance_employee FOREIGN KEY (employee_id) REFERENCES employees(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS chat_logs (
  id BIGINT AUTO_INCREMENT PRIMARY KEY,
  chat_id BIGINT NOT NULL,
  chat_title VARCHAR(255) NULL,
  message_id BIGINT NULL,
  sender_id BIGINT NULL,
  sender_name VARCHAR(150) NULL,
  sender_username VARCHAR(100) NULL,
  direction ENUM('incoming', 'outgoing', 'forwarded') NOT NULL DEFAULT 'incoming',
  is_ai_reply TINYINT(1) NOT NULL DEFAULT 0,
  message_text TEXT NULL,
  forwarded_from_chat_id BIGINT NULL,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  INDEX idx_chat_logs_chat_id (chat_id, created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS media_logs (
  id BIGINT AUTO_INCREMENT PRIMARY KEY,
  chat_id BIGINT NOT NULL,
  requested_by BIGINT NULL,
  media_type ENUM('youtube_audio', 'video_to_gif', 'rtmp_stream') NOT NULL,
  source_url TEXT NULL,
  title VARCHAR(255) NULL,
  status ENUM('processing', 'completed', 'failed') NOT NULL DEFAULT 'processing',
  error_message TEXT NULL,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS moderation_settings (
  id INT AUTO_INCREMENT PRIMARY KEY,
  chat_id BIGINT NOT NULL UNIQUE,
  slowmode_seconds INT NOT NULL DEFAULT 0,
  antispam_enabled TINYINT(1) NOT NULL DEFAULT 0,
  antispam_keywords TEXT NULL,
  allow_links TINYINT(1) NOT NULL DEFAULT 0,
  log_chat_id BIGINT NULL,
  updated_by BIGINT NULL,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS moderation_logs (
  id BIGINT AUTO_INCREMENT PRIMARY KEY,
  chat_id BIGINT NOT NULL,
  action ENUM('ban', 'mute', 'unmute', 'kick', 'slowmode', 'antispam', 'report') NOT NULL,
  actor_id BIGINT NULL,
  actor_name VARCHAR(150) NULL,
  target_id BIGINT NULL,
  target_name VARCHAR(150) NULL,
  target_username VARCHAR(100) NULL,
  duration_seconds INT NULL,
  reason TEXT NULL,
  message_id BIGINT NULL,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  INDEX idx_mod_logs_chat (chat_id, created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS spam_reports (
  id BIGINT AUTO_INCREMENT PRIMARY KEY,
  chat_id BIGINT NOT NULL,
  message_id BIGINT NOT NULL,
  reported_user_id BIGINT NULL,
  reported_username VARCHAR(100) NULL,
  reported_name VARCHAR(150) NULL,
  reporter_id BIGINT NOT NULL,
  reporter_username VARCHAR(100) NULL,
  reporter_name VARCHAR(150) NULL,
  reason TEXT NULL,
  status ENUM('open', 'resolved', 'dismissed') NOT NULL DEFAULT 'open',
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  INDEX idx_spam_reports_chat (chat_id, status, created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
