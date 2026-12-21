-- Dedicated MySQL / MariaDB database and least-privilege user for Yui_BebBOT.
-- Run as MySQL root/admin on your server:
--   mysql -u root -p < database/setup_user.sql
--
-- IMPORTANT: Replace 'CHANGE_ME_STRONG_PASSWORD' before running,
-- and set the same password in your server's .env file:
--   DB_HOST=127.0.0.1
--   DB_PORT=3306
--   DB_USER=bebyui_user
--   DB_PASSWORD=CHANGE_ME_STRONG_PASSWORD
--   DB_NAME=bot_telegram_db

CREATE DATABASE IF NOT EXISTS `bot_telegram_db`
  CHARACTER SET utf8mb4
  COLLATE utf8mb4_unicode_ci;

CREATE USER IF NOT EXISTS 'bebyui_user'@'127.0.0.1' IDENTIFIED BY 'CHANGE_ME_STRONG_PASSWORD';
CREATE USER IF NOT EXISTS 'bebyui_user'@'localhost' IDENTIFIED BY 'CHANGE_ME_STRONG_PASSWORD';

GRANT ALL PRIVILEGES ON `bot_telegram_db`.* TO 'bebyui_user'@'127.0.0.1';
GRANT ALL PRIVILEGES ON `bot_telegram_db`.* TO 'bebyui_user'@'localhost';

FLUSH PRIVILEGES;
