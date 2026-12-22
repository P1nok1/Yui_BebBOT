import fs from 'node:fs/promises';
import fsSync from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import ffmpegPath from 'ffmpeg-static';
import ffprobeStatic from 'ffprobe-static';
import ytdlp from 'yt-dlp-exec';
import { MediaRepository } from './MediaRepository.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '../..');
const TMP_DIR = path.join(ROOT_DIR, 'tmp');

export function normalizeYoutubeUrl(rawUrl) {
  const input = String(rawUrl || '').trim();
  try {
    const parsed = new URL(input);
    const v = parsed.searchParams.get('v');
    const list = parsed.searchParams.get('list');
    // Strip auto-generated radio mix playlists so yt-dlp fetches the single video cleanly
    if (v && list && list.startsWith('RD')) {
      return `https://www.youtube.com/watch?v=${v}`;
    }
  } catch {
    // Non-URL input (e.g., ytsearch:)
  }
  return input;
}

export async function probeAudioStream(filePath) {
  const ffprobePath = ffprobeStatic?.path;
  if (!ffprobePath) return null;
  return new Promise((resolve) => {
    const args = [
      '-v', 'error',
      '-select_streams', 'a:0',
      '-show_entries', 'stream=codec_name,sample_rate,channels,bit_rate,duration',
      '-of', 'json',
      filePath
    ];
    const proc = spawn(ffprobePath, args, { windowsHide: true });
    let stdout = '';
    proc.stdout.on('data', (chunk) => { stdout += chunk.toString(); });
    proc.on('error', () => resolve(null));
    proc.on('close', (code) => {
      if (code !== 0) return resolve(null);
      try {
        const parsed = JSON.parse(stdout);
        const s = parsed?.streams?.[0];
        if (!s) return resolve(null);
        return resolve({
          codec_name: s.codec_name || 'unknown',
          sample_rate: s.sample_rate ? Number(s.sample_rate) : null,
          channels: s.channels ? Number(s.channels) : null,
          bit_rate: s.bit_rate ? Number(s.bit_rate) : null,
          duration: s.duration ? Number(s.duration) : null
        });
      } catch {
        return resolve(null);
      }
    });
  });
}

export function logAudioProbe(stage, info, filePath = '') {
  const label = filePath ? ` [${path.basename(filePath)}]` : '';
  if (!info) {
    console.log(`[AudioProbe] ${stage}${label}: unavailable`);
    return;
  }
  const kbps = info.bit_rate ? `${Math.round(info.bit_rate / 1000)}kbps` : 'unknown';
  console.log(
    `[AudioProbe] ${stage}${label}: codec=${info.codec_name} sample_rate=${info.sample_rate || 'unknown'}Hz channels=${info.channels || 'unknown'} bit_rate=${kbps} duration=${info.duration != null ? `${info.duration.toFixed(1)}s` : 'unknown'}`
  );
}

export async function runFfmpeg(args) {
  if (!ffmpegPath) throw new Error('ffmpeg-static binary not found.');
  return new Promise((resolve, reject) => {
    const proc = spawn(ffmpegPath, args, { windowsHide: true });
    let stderr = '';
    proc.stderr.on('data', (chunk) => {
      stderr += chunk.toString();
      if (stderr.length > 8000) stderr = stderr.slice(-4000);
    });
    proc.on('error', reject);
    proc.on('close', (code) => {
      if (code === 0) return resolve();
      return reject(new Error(`ffmpeg exited with code ${code}: ${stderr.slice(-500)}`));
    });
  });
}

export async function ensureTempDir(prefix = 'media_') {
  await fs.mkdir(TMP_DIR, { recursive: true });
  const dir = path.join(TMP_DIR, `${prefix}${Date.now()}_${Math.random().toString(36).slice(2, 7)}`);
  await fs.mkdir(dir, { recursive: true });
  return dir;
}

export async function removeDirSafe(dirPath) {
  if (!dirPath) return;
  try {
    await fs.rm(dirPath, { recursive: true, force: true });
  } catch {
    // Best-effort cleanup
  }
}

export const MediaService = {
  getFfmpegPath() {
    return ffmpegPath;
  },

  async fetchYoutubeInfo(rawUrl) {
    const url = normalizeYoutubeUrl(rawUrl);
    const jsRuntimes = `node:${process.execPath}`;
    const baseOpts = {
      dumpSingleJson: true,
      noPlaylist: true,
      noWarnings: true,
      preferFreeFormats: true,
      jsRuntimes
    };
    try {
      return await ytdlp(url, baseOpts);
    } catch {
      return await ytdlp(url, {
        ...baseOpts,
        extractorArgs: 'youtube:player_client=android_vr,tv,web'
      });
    }
  },

  async downloadYoutubeAudio(rawUrl, targetDir) {
    const url = normalizeYoutubeUrl(rawUrl);
    const outputTemplate = path.join(targetDir, 'audio.%(ext)s');
    const jsRuntimes = `node:${process.execPath}`;
    // Preserve native best audio stream (AAC/m4a or Opus/webm) without lossy MP3 transcoding
    const baseOpts = {
      format: 'bestaudio[ext=m4a]/bestaudio[acodec=opus]/bestaudio/best',
      noPlaylist: true,
      noWarnings: true,
      ffmpegLocation: path.dirname(ffmpegPath),
      output: outputTemplate,
      jsRuntimes
    };

    try {
      await ytdlp(url, baseOpts);
    } catch {
      await ytdlp(url, {
        ...baseOpts,
        extractorArgs: 'youtube:player_client=android_vr,tv,web'
      });
    }

    const files = await fs.readdir(targetDir);
    const audioFile = files.find((f) => f.startsWith('audio.') && !f.endsWith('.part'));
    if (!audioFile) throw new Error('Audio download succeeded but output file was not found.');

    const audioPath = path.join(targetDir, audioFile);
    const probe = await probeAudioStream(audioPath);
    logAudioProbe('downloaded', probe, audioPath);
    return audioPath;
  },

  async downloadFile(url, destPath) {
    const res = await fetch(url);
    if (!res.ok) throw new Error(`Download failed (${res.status})`);
    const buffer = Buffer.from(await res.arrayBuffer());
    await fs.writeFile(destPath, buffer);
    return destPath;
  },

  async convertVideoUrlToGif({ videoUrl, startSec = 0, durationSec = 10, chatId, requestedBy = null }) {
    const safeStart = Math.max(0, Number(startSec) || 0);
    const safeDuration = Math.min(10, Math.max(1, Number(durationSec) || 10));
    const logId = await MediaRepository.createLog({
      chatId,
      requestedBy,
      mediaType: 'video_to_gif',
      sourceUrl: videoUrl,
      title: `GIF ${safeStart}s+${safeDuration}s`,
      status: 'processing'
    });

    const workDir = await ensureTempDir('gif_');
    const inputPath = path.join(workDir, 'input.mp4');
    const outputPath = path.join(workDir, 'output.gif');

    try {
      await this.downloadFile(videoUrl, inputPath);
      const filterComplex = 'fps=12,scale=480:-1:flags=lanczos,split[s0][s1];[s0]palettegen=max_colors=128[p];[s1][p]paletteuse=dither=bayer';
      await runFfmpeg([
        '-y',
        '-ss', String(safeStart),
        '-t', String(safeDuration),
        '-i', inputPath,
        '-vf', filterComplex,
        '-loop', '0',
        outputPath
      ]);

      await MediaRepository.updateLogStatus(logId, 'completed');
      return { outputPath, workDir, duration: safeDuration, startSec: safeStart };
    } catch (err) {
      await MediaRepository.updateLogStatus(logId, 'failed', err.message);
      await removeDirSafe(workDir);
      throw err;
    }
  }
};
