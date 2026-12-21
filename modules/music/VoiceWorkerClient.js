import path from 'node:path';
import fs from 'node:fs';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '../..');
const WORKER_DIR = path.join(ROOT_DIR, 'voice_worker');

const BASE_URL = (process.env.VOICE_WORKER_URL || 'http://127.0.0.1:3099').replace(/\/$/, '');

let workerProcess = null;

function resolvePythonBin() {
  const candidates = process.platform === 'win32'
    ? [path.join(WORKER_DIR, '.venv', 'Scripts', 'python.exe'), 'python']
    : [path.join(WORKER_DIR, '.venv', 'bin', 'python'), 'python3', 'python'];
  for (const bin of candidates) {
    if (!bin.includes(path.sep) || fs.existsSync(bin)) {
      return bin;
    }
  }
  return 'python';
}

export const VoiceWorkerClient = {
  isConfigured() {
    return Boolean(
      process.env.TELEGRAM_API_ID &&
      process.env.TELEGRAM_API_HASH &&
      process.env.TELEGRAM_SESSION_STRING
    );
  },

  startIfEnabled() {
    if (String(process.env.VOICE_WORKER_AUTOSTART || 'false').toLowerCase() !== 'true') {
      return;
    }
    if (!this.isConfigured() || workerProcess) return;

    const pythonBin = resolvePythonBin();
    const scriptPath = path.join(WORKER_DIR, 'worker.py');
    if (!fs.existsSync(scriptPath)) return;

    workerProcess = spawn(pythonBin, [scriptPath], {
      cwd: WORKER_DIR,
      stdio: 'inherit',
      windowsHide: true
    });
    workerProcess.on('exit', (code) => {
      console.log(`[VoiceWorker] Process exited with code ${code}`);
      workerProcess = null;
    });
  },

  stop() {
    if (workerProcess) {
      workerProcess.kill();
      workerProcess = null;
    }
  },

  async request(endpoint, method = 'GET', body = null, timeoutMs = 15000) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const opts = {
        method,
        headers: { 'Content-Type': 'application/json' },
        signal: controller.signal
      };
      if (body) opts.body = JSON.stringify(body);
      const res = await fetch(`${BASE_URL}${endpoint}`, opts);
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data.error || `Voice worker HTTP ${res.status}`);
      }
      return data;
    } finally {
      clearTimeout(timer);
    }
  },

  async health() {
    try {
      return await this.request('/health', 'GET', null, 2500);
    } catch (err) {
      return { ok: false, ready: false, error: err.message };
    }
  },

  async debug() {
    try {
      return await this.request('/debug', 'GET', null, 3000);
    } catch (err) {
      return { ok: false, error: err.message };
    }
  },

  async play(chatId, audioPath, title = '') {
    return this.request('/play', 'POST', {
      chat_id: Number(chatId),
      audio_path: audioPath,
      title
    }, 30000);
  },

  async pause(chatId) {
    return this.request('/pause', 'POST', { chat_id: Number(chatId) });
  },

  async resume(chatId) {
    return this.request('/resume', 'POST', { chat_id: Number(chatId) });
  },

  async leave(chatId) {
    return this.request('/leave', 'POST', { chat_id: Number(chatId) });
  }
};
