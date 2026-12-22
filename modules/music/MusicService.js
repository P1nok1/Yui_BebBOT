import path from 'node:path';
import { spawn } from 'node:child_process';
import ffmpegPath from 'ffmpeg-static';
import { MediaService, ensureTempDir, removeDirSafe, normalizeYoutubeUrl, probeAudioStream, logAudioProbe } from '../media/MediaService.js';
import { MediaRepository } from '../media/MediaRepository.js';
import { SettingService } from '../setting/SettingService.js';
import { VoiceWorkerClient } from './VoiceWorkerClient.js';

const chatQueues = new Map();
let musicNotifier = null;

export function setMusicNotifier(fn) {
  musicNotifier = fn;
}

function getState(chatId) {
  const key = String(chatId);
  if (!chatQueues.has(key)) {
    chatQueues.set(key, {
      chatId: key,
      queue: [],
      current: null,
      mode: null, // 'mtproto' | 'rtmp'
      paused: false,
      ffmpegProc: null,
      workDir: null,
      logId: null,
      startedAt: null
    });
  }
  return chatQueues.get(key);
}

async function resolveRtmpTarget(chatId) {
  const group = await SettingService.getGroupByChatId(chatId);
  const url = group?.rtmp_url || process.env.DEFAULT_RTMP_URL || '';
  const key = group?.rtmp_key || process.env.DEFAULT_RTMP_KEY || '';
  if (!url || !key) return null;
  const fullUrl = url.endsWith('/') ? `${url}${key}` : `${url}/${key}`;
  return { url, key, fullUrl };
}

export const MusicService = {
  getState(chatId) {
    return getState(chatId);
  },

  getQueueSnapshot(chatId) {
    const state = getState(chatId);
    return {
      current: state.current,
      mode: state.mode,
      paused: state.paused,
      queue: state.queue.map((t, i) => ({ position: i + 1, title: t.title, url: t.url, duration: t.duration }))
    };
  },

  async enqueueAndPlay(chatId, rawUrl, requestedBy = null) {
    const url = normalizeYoutubeUrl(rawUrl);
    if (!url || !/^https?:\/\//i.test(url)) {
      throw new Error('Please provide a valid YouTube URL.');
    }

    const info = await MediaService.fetchYoutubeInfo(url);
    const track = {
      url,
      title: info.title || url,
      duration: info.duration_string || (info.duration ? `${info.duration}s` : 'Unknown'),
      thumbnail: info.thumbnail || null,
      requestedBy
    };

    const state = getState(chatId);
    if (state.current) {
      state.queue.push(track);
      return { queued: true, position: state.queue.length, track };
    }

    state.queue.push(track);
    const started = await this.playNext(chatId);
    return { queued: false, ...started };
  },

  async playNext(chatId) {
    const state = getState(chatId);
    await this.cleanupCurrentResources(state, false);

    const next = state.queue.shift();
    if (!next) {
      state.current = null;
      state.mode = null;
      state.paused = false;
      state.startedAt = null;
      const health = await VoiceWorkerClient.health();
      if (health.ready) {
        await VoiceWorkerClient.leave(chatId).catch(() => {});
      }
      return { ended: true, track: null };
    }

    const workerHealth = await VoiceWorkerClient.health();
    const useMtproto = workerHealth.ready === true;
    const rtmpTarget = useMtproto ? null : await resolveRtmpTarget(chatId);

    if (!useMtproto && !rtmpTarget) {
      throw new Error(
        'Voice Chat Assistant is not running/ready and no RTMP URL/Key is configured for this group. ' +
        'Run `npm.cmd run voice:login` & start `voice_worker/worker.py`, or configure `/setstream <rtmp_url> <rtmp_key>`.'
      );
    }

    const workDir = await ensureTempDir('stream_');
    const logId = await MediaRepository.createLog({
      chatId,
      requestedBy: next.requestedBy,
      mediaType: useMtproto ? 'youtube_audio' : 'rtmp_stream',
      sourceUrl: next.url,
      title: next.title,
      status: 'processing'
    });

    state.current = next;
    state.workDir = workDir;
    state.logId = logId;
    state.paused = false;
    state.startedAt = new Date().toISOString();

    try {
      const audioPath = await MediaService.downloadYoutubeAudio(next.url, workDir);
      const sourceProbe = await probeAudioStream(audioPath);
      logAudioProbe('pre-playback', sourceProbe, audioPath);

      if (useMtproto) {
        state.mode = 'mtproto';
        await VoiceWorkerClient.play(chatId, audioPath, next.title);
      } else {
        state.mode = 'rtmp';
        await this.startRtmpFfmpeg(chatId, state, audioPath, next.thumbnail, rtmpTarget.fullUrl, sourceProbe);
      }
      return { ended: false, track: next, mode: state.mode };
    } catch (err) {
      await MediaRepository.updateLogStatus(logId, 'failed', err.message);
      await removeDirSafe(workDir);
      state.workDir = null;
      state.current = null;
      state.mode = null;
      state.logId = null;
      throw err;
    }
  },

  async startRtmpFfmpeg(chatId, state, audioPath, thumbnailUrl, rtmpFullUrl, sourceProbe = null) {
    let thumbPath = null;
    if (thumbnailUrl) {
      try {
        thumbPath = path.join(state.workDir, 'thumb.jpg');
        await MediaService.downloadFile(thumbnailUrl, thumbPath);
      } catch {
        thumbPath = null;
      }
    }

    const probe = sourceProbe || await probeAudioStream(audioPath);
    const isNativeAac = probe?.codec_name === 'aac';
    const audioArgs = isNativeAac
      ? ['-c:a', 'copy']
      : [
          '-c:a', 'aac',
          '-b:a', '192k',
          ...(probe?.sample_rate ? ['-ar', String(probe.sample_rate)] : []),
          ...(probe?.channels ? ['-ac', String(probe.channels)] : ['-ac', '2'])
        ];
    console.log(
      `[AudioProbe] rtmp-pipeline: mode=${isNativeAac ? 'stream-copy (lossless)' : 'transcode-aac-192k'} source_codec=${probe?.codec_name || 'unknown'}`
    );

    const args = ['-re'];
    if (thumbPath) {
      args.push('-loop', '1', '-i', thumbPath);
    } else {
      args.push('-f', 'lavfi', '-i', 'color=c=black:s=1280x720:r=30');
    }
    args.push(
      '-i', audioPath,
      '-vf', 'scale=1280:720:force_original_aspect_ratio=decrease,pad=1280:720:(ow-iw)/2:(oh-ih)/2,format=yuv420p',
      '-c:v', 'libx264',
      '-profile:v', 'baseline',
      '-preset', 'veryfast',
      '-b:v', '1000k',
      '-r', '30',
      '-g', '60',
      ...audioArgs,
      '-shortest',
      '-f', 'flv',
      rtmpFullUrl
    );

    const proc = spawn(ffmpegPath, args, { windowsHide: true });
    let lastStderr = '';
    proc.stderr.on('data', (chunk) => {
      lastStderr = chunk.toString().trim();
      if (lastStderr) {
        if (/error|failed|refused|invalid|denied|reset/i.test(lastStderr)) {
          console.error(`[Music/RTMP] ffmpeg: ${lastStderr.slice(0, 300)}`);
        }
      }
    });
    proc.on('error', (err) => {
      console.error(`[Music/RTMP] Failed to spawn ffmpeg: ${err.message}`);
    });
    state.ffmpegProc = proc;
    proc.on('close', (code) => {
      console.log(`[Music/RTMP] ffmpeg exited with code ${code} (chat ${chatId})`);
      if (state.ffmpegProc === proc) {
        state.ffmpegProc = null;
        this.handleStreamEnded(chatId, code === 0 ? 'stream_end' : `ffmpeg_exit_${code}`).catch(() => {});
      }
    });
  },

  async cleanupCurrentResources(state, clearQueue = false) {
    if (state.ffmpegProc) {
      const p = state.ffmpegProc;
      state.ffmpegProc = null;
      try { p.kill('SIGKILL'); } catch {}
    }
    if (state.workDir) {
      await removeDirSafe(state.workDir);
      state.workDir = null;
    }
    if (clearQueue) {
      state.queue = [];
    }
  },

  async handleStreamEnded(chatId, reason = 'stream_end') {
    const state = getState(chatId);
    if (state.logId) {
      await MediaRepository.updateLogStatus(state.logId, 'completed', reason !== 'stream_end' ? reason : null);
      state.logId = null;
    }
    await this.cleanupCurrentResources(state, reason === 'same_account_conflict');
    if (reason === 'same_account_conflict') {
      state.current = null;
      state.mode = null;
      state.paused = false;
      state.startedAt = null;
      if (musicNotifier) {
        musicNotifier(
          chatId,
          'Playback stopped: the assistant account was disconnected because the same Telegram account is inside the Video Chat on another app. ' +
          'Use a separate Telegram account for `voice_worker` to play music while you stay in the call.'
        ).catch(() => {});
      }
      return { ended: true, reason };
    }
    if (state.queue.length > 0) {
      return this.playNext(chatId);
    }
    state.current = null;
    state.mode = null;
    state.paused = false;
    state.startedAt = null;
    return { ended: true };
  },

  async pause(chatId) {
    const state = getState(chatId);
    if (!state.current) throw new Error('Nothing is currently playing.');
    if (state.mode !== 'mtproto') throw new Error('Pause is only supported in MTProto Voice Chat mode.');
    await VoiceWorkerClient.pause(chatId);
    state.paused = true;
    return state.current;
  },

  async resume(chatId) {
    const state = getState(chatId);
    if (!state.current) throw new Error('Nothing is currently playing.');
    if (state.mode !== 'mtproto') throw new Error('Resume is only supported in MTProto Voice Chat mode.');
    await VoiceWorkerClient.resume(chatId);
    state.paused = false;
    return state.current;
  },

  async skip(chatId) {
    const state = getState(chatId);
    if (state.logId) {
      await MediaRepository.updateLogStatus(state.logId, 'completed', 'skipped');
      state.logId = null;
    }
    return this.playNext(chatId);
  },

  async stop(chatId) {
    const state = getState(chatId);
    if (state.logId) {
      await MediaRepository.updateLogStatus(state.logId, 'completed', 'stopped');
      state.logId = null;
    }
    await this.cleanupCurrentResources(state, true);
    state.current = null;
    state.mode = null;
    state.paused = false;
    state.startedAt = null;
    const health = await VoiceWorkerClient.health();
    if (health.ready) {
      await VoiceWorkerClient.leave(chatId).catch(() => {});
    }
  },

  async getDebugState() {
    const chats = [];
    for (const [chatId, state] of chatQueues.entries()) {
      chats.push({
        chatId,
        mode: state.mode,
        paused: state.paused,
        current: state.current,
        queueLength: state.queue.length,
        startedAt: state.startedAt,
        hasFfmpeg: Boolean(state.ffmpegProc)
      });
    }
    const [workerHealth, workerDebug] = await Promise.all([
      VoiceWorkerClient.health(),
      VoiceWorkerClient.debug()
    ]);
    return {
      ok: true,
      chats,
      workerHealth,
      workerDebug
    };
  }
};
