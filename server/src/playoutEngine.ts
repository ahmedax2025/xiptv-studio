import { execFileSync, spawn, type ChildProcess } from 'node:child_process';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import path from 'node:path';
import { db, getChannelById, getChannelSchedule, getMediaById, listChannels } from './db.js';
import { analyzeAutoSync } from './autoSync.js';
import {
  formatShowtime,
  parseCinemaCycle,
  parseComingNextOverlay,
  parseSubtitleConfig,
  renderChannelIdentVideo,
  renderCinematicPromoVideo,
  renderComingNextOverlayPng,
  renderComingNextVideo,
  renderNowShowingVideo,
  renderOnAirScheduleVideo
} from './cinemaRenderEngine.js';
import { getEffectivePlayoutInput } from './contentFilter.js';
import { FFMPEG_BIN, isEncoderWorking } from './mediaProbe.js';
import { HLS_DIR, STORAGE_DIR } from './paths.js';
import type { Channel, ChannelRuntimeState, MediaItem, ScheduleItem } from './types.js';

export interface LogEntry {
  timestamp: string;
  channelId: string;
  level: 'info' | 'warn' | 'error' | 'ffmpeg';
  message: string;
}

const FFMPEG_MAJOR_VERSION: number = (() => {
  try {
    const out = execFileSync(FFMPEG_BIN, ['-version'], { encoding: 'utf8', timeout: 3000 });
    const m = out.match(/ffmpeg version\s+n?(\d+)\./i);
    return m ? parseInt(m[1], 10) : 4;
  } catch {
    return 4;
  }
})();
const SCALE2REF_REF_W = FFMPEG_MAJOR_VERSION >= 7 ? 'rw' : 'main_w';

class ChannelRunner {
  public state: ChannelRuntimeState;
  private process: ChildProcess | null = null;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private bgAutoSyncRunning = false;
  private stopped = false;
  private manualOverride = false;
  private segmentInitialized = false;
  private smartShuffleBag: number[] = [];
  private activeViewers = new Map<string, number>();
  private pendingInterstitials: { type: 'bumper' | 'promo' | 'intro'; title: string; filePath: string; duration: number }[] = [];
  private queuedNextMediaId: string | null = null;
  private isPlayingInterstitial = false;

  constructor(
    private channelId: string,
    private manager: PlayoutManager
  ) {
    const ch = getChannelById(channelId);
    const slug = ch?.slug || channelId;
    this.state = {
      channelId,
      slug,
      status: 'offline',
      mode: ch?.mode || 'playout',
      startedAt: null,
      currentIndex: 0,
      currentMediaId: null,
      currentTitle: 'متوقف',
      currentType: 'movie',
      currentDuration: 0,
      itemStartedAt: null,
      seekOffsetSec: 0,
      nextTitle: '-',
      fps: 0,
      bitrate: '0k',
      speed: '0x',
      retryCount: 0,
      isInjectedLive: false,
      usingSavedCopy: false,
      errorMessage: null,
      hlsUrl: `/live/${slug}/index.m3u8`,
      tsUrl: `/live/${slug}.ts`,
      rtmpActive: false,
      audioDelayMs: ch?.ts_audio_delay_ms || 0,
      viewers: 0
    };
  }

  public recordViewer(clientKey: string): void {
    const now = Date.now();
    this.activeViewers.set(clientKey, now);
    for (const [k, ts] of this.activeViewers.entries()) {
      if (now - ts > 25_000) this.activeViewers.delete(k);
    }
    this.state.viewers = this.activeViewers.size;
  }

  public start(skipBgAutoSync = false): void {
    const channel = getChannelById(this.channelId);
    if (!channel) return;

    this.stopSync();
    this.stopped = false;
    this.manualOverride = false;
    this.segmentInitialized = false;
    this.smartShuffleBag = [];

    const hlsChannelDir = path.join(HLS_DIR, channel.slug);
    fs.rmSync(hlsChannelDir, { recursive: true, force: true });
    fs.mkdirSync(hlsChannelDir, { recursive: true });

    this.state = {
      ...this.state,
      slug: channel.slug,
      mode: channel.mode,
      status: 'starting',
      startedAt: Date.now(),
      seekOffsetSec: 0,
      isInjectedLive: false,
      errorMessage: null,
      hlsUrl: `/live/${channel.slug}/index.m3u8`,
      tsUrl: `/live/${channel.slug}.ts`,
      rtmpActive: Boolean(channel.rtmp_enabled && channel.rtmp_url),
      audioDelayMs: channel.ts_audio_delay_ms || 0
    };
    this.emitState();

    if (channel.mode === 'timeshift_mux') {
      this.runTimeShiftMux(channel, hlsChannelDir);
      if (!skipBgAutoSync && channel.ts_video_url.trim() && channel.ts_audio_url.trim()) {
        this.triggerBackgroundAutoSync(channel);
      }
    } else {
      this.state.currentIndex = 0;
      this.runPlayoutNext(hlsChannelDir, 0);
    }
  }

  /** Seamless hot-reload without deleting HLS playlist/segments (uses +append_list+discont_start so viewers NEVER disconnect!) */
  public hotReload(): void {
    const channel = getChannelById(this.channelId);
    if (!channel || this.stopped) return;
    this.stopSync();
    const hlsChannelDir = path.join(HLS_DIR, channel.slug);
    fs.mkdirSync(hlsChannelDir, { recursive: true });
    this.state.startedAt = Date.now();
    this.state.audioDelayMs = channel.ts_audio_delay_ms || 0;
    this.emitState();
    if (channel.mode === 'timeshift_mux') {
      this.runTimeShiftMux(channel, hlsChannelDir);
    } else {
      this.runPlayoutNext(hlsChannelDir, 0);
    }
  }

  private triggerBackgroundAutoSync(channel: Channel): void {
    if (this.bgAutoSyncRunning) return;
    this.bgAutoSyncRunning = true;
    const videoUrl = channel.ts_video_url.trim();
    const audioUrl = channel.ts_audio_url.trim();
    this.manager.log(this.channelId, 'info', '🎯 جاري مطابقة الصورتين وضبط التزامن تلقائياً في الخلفية...');

    analyzeAutoSync(videoUrl, audioUrl, 'auto')
      .then((res) => {
        if (this.stopped) return;
        if (!res.success || res.calculatedDelayMs === null) {
          this.manager.log(
            this.channelId,
            'warn',
            `⚠️ الضبط التلقائي في الخلفية لم يقرأ ساعة الماتش حالياً — مستمر على الإعداد الحالي (${channel.ts_audio_delay_ms}ms).`
          );
          return;
        }
        const fresh = getChannelById(this.channelId);
        if (!fresh || this.stopped) return;
        const clamped = Math.max(-30000, Math.min(30000, Math.round(res.calculatedDelayMs)));
        const cur = Math.round(fresh.ts_audio_delay_ms || 0);
        if (Math.abs(clamped - cur) >= 800) {
          db.prepare('UPDATE channels SET ts_audio_delay_ms = ?, updated_at = ? WHERE id = ?').run(
            clamped,
            new Date().toISOString(),
            this.channelId
          );
          this.manager.log(
            this.channelId,
            'info',
            `✅ ضبط تلقائي في الخلفية (بدون انقطاع للمشاهدين): تم مطابقة الصورتين (${res.methodUsed.toUpperCase()}) وتحديث التزامن بسلاسة إلى ${clamped >= 0 ? '+' : ''}${clamped}ms!`
          );
          this.hotReload();
        } else {
          this.manager.log(
            this.channelId,
            'info',
            `✅ ضبط تلقائي في الخلفية: الصوت والصورة متطابقان بالفعل (${cur >= 0 ? '+' : ''}${cur}ms).`
          );
        }
      })
      .catch(() => {
        // non-fatal
      })
      .finally(() => {
        this.bgAutoSyncRunning = false;
      });
  }

  public stop(): void {
    this.stopped = true;
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    this.stopSync();
    // Clean stale HLS playlist/segments so players stop immediately
    if (this.state.slug) {
      const hlsDir = path.join(HLS_DIR, this.state.slug);
      try {
        if (fs.existsSync(hlsDir)) {
          for (const f of fs.readdirSync(hlsDir)) {
            try {
              fs.unlinkSync(path.join(hlsDir, f));
            } catch {
              // ignore locked file
            }
          }
        }
      } catch {
        // ignore
      }
    }
    this.state.status = 'offline';
    this.state.currentTitle = 'متوقف';
    this.state.nextTitle = '-';
    this.state.fps = 0;
    this.state.bitrate = '0k';
    this.state.speed = '0x';
    this.state.itemStartedAt = null;
    this.state.isInjectedLive = false;
    this.state.rtmpActive = false;
    this.emitState();
    this.manager.log(this.channelId, 'info', 'تم إيقاف البث بنجاح.');
  }

  public skip(): void {
    if (this.state.mode !== 'playout' || !this.process) return;
    this.manualOverride = true;
    const hlsDir = path.join(HLS_DIR, this.state.slug);
    this.manager.log(this.channelId, 'info', '⏭️ تخطي إلى المحتوى التالي...');
    this.stopSync();
    const sched = getChannelSchedule(this.channelId).filter((s) => s.enabled === 1 && s.media);
    if (sched.length > 0) {
      this.state.currentIndex = (this.state.currentIndex + 1) % sched.length;
    }
    setTimeout(() => {
      this.manualOverride = false;
      this.runPlayoutNext(hlsDir, 0);
    }, 200);
  }

  public prev(): void {
    if (this.state.mode !== 'playout' || !this.process) return;
    this.manualOverride = true;
    const hlsDir = path.join(HLS_DIR, this.state.slug);
    const sched = getChannelSchedule(this.channelId).filter((s) => s.enabled === 1 && s.media);
    if (sched.length > 0) {
      this.state.currentIndex = (this.state.currentIndex - 1 + sched.length) % sched.length;
    }
    this.manager.log(this.channelId, 'info', '⏮️ الرجوع للمحتوى السابق...');
    this.stopSync();
    setTimeout(() => {
      this.manualOverride = false;
      this.runPlayoutNext(hlsDir, 0);
    }, 200);
  }

  public playMediaNow(mediaId: string): void {
    const channel = getChannelById(this.channelId);
    const media = getMediaById(mediaId);
    if (!channel || !media) return;

    const hlsDir = path.join(HLS_DIR, channel.slug);
    fs.mkdirSync(hlsDir, { recursive: true });
    this.stopped = false;
    this.manualOverride = true;
    this.state.isInjectedLive = false;
    this.stopSync();

    this.manager.log(this.channelId, 'info', `🎬 تشغيل فوري من غرفة التحكم: ${media.title}`);
    setTimeout(() => {
      this.manualOverride = false;
      this.runSingleMedia(channel, media, hlsDir, 0, '-');
    }, 200);
  }

  public seekTo(seconds: number): void {
    const channel = getChannelById(this.channelId);
    if (!channel || !this.state.currentMediaId) return;
    const media = getMediaById(this.state.currentMediaId);
    if (!media) return;

    const hlsDir = path.join(HLS_DIR, channel.slug);
    this.manualOverride = true;
    this.stopSync();
    const safeSec = Math.max(0, Math.min(seconds, Math.max(0, (media.duration || 3600) - 3)));
    this.manager.log(this.channelId, 'info', `⏩ الانتقال إلى التوقيت ${safeSec}s داخل "${media.title}"`);
    setTimeout(() => {
      this.manualOverride = false;
      this.runSingleMedia(channel, media, hlsDir, safeSec, this.state.nextTitle);
    }, 200);
  }

  public injectExternalLive(url: string, title = 'بث خارجي مباشر'): void {
    const channel = getChannelById(this.channelId);
    if (!channel) return;
    const hlsDir = path.join(HLS_DIR, channel.slug);
    fs.mkdirSync(hlsDir, { recursive: true });
    this.stopped = false;
    this.manualOverride = true;
    this.state.isInjectedLive = true;
    this.stopSync();

    const tempMedia: MediaItem = {
      id: 'external-live',
      title,
      type: 'live',
      source_type: 'url',
      source_path: url,
      duration: 0,
      width: 1920,
      height: 1080,
      codec: 'h264',
      size_bytes: 0,
      thumbnail: '',
      poster_url: '',
      year: '',
      season: 0,
      episode: 0,
      audio_tracks: 'AAC',
      subtitles: '',
      source_status: 'ok',
      tmdb_id: '',
      preprocessed_path: '',
      preprocessed_hash: '',
      description: '',
      category: 'LIVE',
      created_at: new Date().toISOString()
    };

    this.manager.log(this.channelId, 'info', `📡 إدخال بث خارجي مؤقت: ${title}`);
    setTimeout(() => {
      this.manualOverride = false;
      this.runSingleMedia(channel, tempMedia, hlsDir, 0, 'العودة للجدول الأساسي');
    }, 200);
  }

  public returnToSchedule(): void {
    const channel = getChannelById(this.channelId);
    if (!channel) return;
    const hlsDir = path.join(HLS_DIR, channel.slug);
    this.state.isInjectedLive = false;
    this.pendingInterstitials = [];
    this.isPlayingInterstitial = false;
    this.manualOverride = true;
    this.stopSync();
    this.manager.log(this.channelId, 'info', '🔄 العودة إلى جدول البث الأساسي...');
    setTimeout(() => {
      this.manualOverride = false;
      this.runPlayoutNext(hlsDir, 0);
    }, 200);
  }

  public setNextMovie(mediaId: string): void {
    const media = getMediaById(mediaId);
    if (!media) return;
    this.queuedNextMediaId = mediaId;
    this.state.nextTitle = media.title;
    this.emitState();
    this.manager.log(this.channelId, 'info', `⏭️ تم تحديد الفيلم القادم من غرفة التحكم: ${media.title}`);
  }

  public skipInterstitial(): void {
    const channel = getChannelById(this.channelId);
    if (!channel) return;
    const hlsDir = path.join(HLS_DIR, channel.slug);
    this.pendingInterstitials = [];
    this.isPlayingInterstitial = false;
    this.manualOverride = true;
    this.stopSync();
    this.manager.log(this.channelId, 'info', '⏩ تخطي الفواصل/الإعلانات والانتقال مباشرة للفيلم التالي');
    setTimeout(() => {
      this.manualOverride = false;
      this.runPlayoutNext(hlsDir, 0);
    }, 200);
  }

  public async playCinemaAssetNow(kind: 'promo' | 'coming_next' | 'schedule' | 'ident' | 'now_showing'): Promise<void> {
    const channel = getChannelById(this.channelId);
    if (!channel) return;
    const hlsDir = path.join(HLS_DIR, channel.slug);
    fs.mkdirSync(hlsDir, { recursive: true });
    const sched = getChannelSchedule(this.channelId).filter((s) => s.enabled === 1 && s.media);
    const movies = sched.map((s) => s.media!);
    const nextMovie = movies[(this.state.currentIndex + 1) % Math.max(1, movies.length)] || movies[0];
    const cycle = parseCinemaCycle(channel);
    const showtime = formatShowtime(new Date(Date.now() + 60000), cycle.timezone);

    let assetPath = '';
    let title = `XIPTV ${kind.toUpperCase()}`;
    let duration = 6;
    try {
      if (kind === 'ident') {
        const a = await renderChannelIdentVideo(channel, 4, 'ident');
        assetPath = a.file_path;
        title = a.title;
        duration = a.duration;
      } else if (kind === 'schedule' && movies.length > 0) {
        let curMs = Date.now();
        const pairs = movies.slice(0, cycle.scheduleCount || 4).map((m) => {
          const st = formatShowtime(new Date(curMs), cycle.timezone);
          curMs += Math.max(60, m.duration || 3600) * 1000;
          return { movie: m, showtime: st };
        });
        const a = await renderOnAirScheduleVideo(channel, pairs, cycle.scheduleTitle, 8);
        assetPath = a.file_path;
        title = a.title;
        duration = a.duration;
      } else if (kind === 'promo' && nextMovie) {
        const a = await renderCinematicPromoVideo(channel, nextMovie, showtime, 10, cycle.templateKey, cycle.promoMusicPath);
        assetPath = a.file_path;
        title = a.title;
        duration = a.duration;
      } else if (kind === 'coming_next' && nextMovie) {
        const a = await renderComingNextVideo(channel, nextMovie, showtime, 6, cycle.templateKey);
        assetPath = a.file_path;
        title = a.title;
        duration = a.duration;
      } else if (kind === 'now_showing' && nextMovie) {
        const a = await renderNowShowingVideo(channel, nextMovie, 4, cycle.templateKey);
        assetPath = a.file_path;
        title = a.title;
        duration = a.duration;
      }
    } catch (err) {
      this.manager.log(this.channelId, 'warn', `تعذر تجهيز ${kind}: ${(err as Error).message}`);
      return;
    }

    if (!assetPath || !fs.existsSync(assetPath)) return;
    this.stopped = false;
    this.manualOverride = true;
    this.isPlayingInterstitial = true;
    this.stopSync();
    this.manager.log(this.channelId, 'info', `🎬 بث مباشر فوري من الاستوديو: ${title}`);
    setTimeout(() => {
      this.manualOverride = false;
      this.runInterstitialFile(channel, { type: kind === 'promo' ? 'promo' : 'bumper', title, filePath: assetPath, duration }, hlsDir);
    }, 200);
  }

  private runInterstitialFile(
    channel: Channel,
    item: { type: 'bumper' | 'promo' | 'intro'; title: string; filePath: string; duration: number },
    hlsChannelDir: string
  ): void {
    if (this.stopped) return;
    this.isPlayingInterstitial = true;
    this.state.currentTitle = item.title;
    this.state.currentType = item.type;
    this.state.currentDuration = item.duration;
    this.state.itemStartedAt = Date.now();
    this.state.seekOffsetSec = 0;
    this.emitState();

    const [w, h] = (channel.resolution || '1280x720').split('x').map((v) => parseInt(v, 10) || 720);
    const fps = channel.fps || 25;
    const args: string[] = [
      '-hide_banner',
      '-loglevel', 'warning',
      '-stats',
      '-re',
      '-i', item.filePath,
      '-vf', `scale=${w}:${h}:force_original_aspect_ratio=decrease,pad=${w}:${h}:(ow-iw)/2:(oh-ih)/2:black,setsar=1,fps=${fps},format=yuv420p`,
      ...this.getVideoEncoderArgs(channel),
      '-af', 'aresample=async=1:first_pts=0',
      '-c:a', 'aac',
      '-b:a', channel.audio_bitrate || '128k',
      '-ar', '48000',
      '-ac', '2',
      ...this.buildOutputArgs(channel, hlsChannelDir, this.segmentInitialized)
    ];
    this.manager.log(this.channelId, 'info', `✨ عرض مرحلة سينمائية: ${item.title}`);
    const proc = spawn(FFMPEG_BIN, args, { stdio: ['ignore', 'pipe', 'pipe'] });
    this.process = proc;
    this.segmentInitialized = true;

    this.attachProcessHandlers(proc, () => {
      if (this.stopped || this.manualOverride) return;
      const nextInter = this.pendingInterstitials.shift();
      if (nextInter && fs.existsSync(nextInter.filePath)) {
        setTimeout(() => this.runInterstitialFile(channel, nextInter, hlsChannelDir), 150);
      } else {
        this.isPlayingInterstitial = false;
        setTimeout(() => this.runPlayoutNext(hlsChannelDir, 0), 150);
      }
    });
  }

  private async enqueueCinemaCycleForNextMovie(channel: Channel, nextMovie: MediaItem, sched: ScheduleItem[]): Promise<void> {
    const cycle = parseCinemaCycle(channel);
    if (!cycle.enabled) return;
    const enabledStages = cycle.stages.filter((s) => s.enabled);
    if (enabledStages.length === 0) return;

    const queue: { type: 'bumper' | 'promo' | 'intro'; title: string; filePath: string; duration: number }[] = [];
    const showtime = formatShowtime(new Date(Date.now() + 30000), cycle.timezone);
    const movies = sched.map((s) => s.media!).filter(Boolean);

    for (const st of enabledStages) {
      try {
        if (st.id === 'ident') {
          const a = await renderChannelIdentVideo(channel, st.durationSec || 4, 'ident');
          queue.push({ type: 'intro', title: a.title, filePath: a.file_path, duration: a.duration });
        } else if (st.id === 'bumper') {
          const a = await renderChannelIdentVideo(channel, st.durationSec || 4, 'bumper');
          queue.push({ type: 'bumper', title: a.title, filePath: a.file_path, duration: a.duration });
        } else if (st.id === 'promo') {
          const a = await renderCinematicPromoVideo(channel, nextMovie, showtime, st.durationSec || 10, cycle.templateKey, cycle.promoMusicPath);
          queue.push({ type: 'promo', title: a.title, filePath: a.file_path, duration: a.duration });
        } else if (st.id === 'coming_next') {
          const a = await renderComingNextVideo(channel, nextMovie, showtime, st.durationSec || 6, cycle.templateKey);
          queue.push({ type: 'promo', title: a.title, filePath: a.file_path, duration: a.duration });
        } else if (st.id === 'schedule' && movies.length > 0) {
          let curMs = Date.now() + 20000;
          const pairs = movies.slice(0, cycle.scheduleCount || 4).map((m) => {
            const t = formatShowtime(new Date(curMs), cycle.timezone);
            curMs += Math.max(60, m.duration || 3600) * 1000;
            return { movie: m, showtime: t };
          });
          const a = await renderOnAirScheduleVideo(channel, pairs, cycle.scheduleTitle, st.durationSec || 8);
          queue.push({ type: 'bumper', title: a.title, filePath: a.file_path, duration: a.duration });
        } else if (st.id === 'now_showing') {
          const a = await renderNowShowingVideo(channel, nextMovie, st.durationSec || 4, cycle.templateKey);
          queue.push({ type: 'intro', title: a.title, filePath: a.file_path, duration: a.duration });
        }
      } catch (err) {
        this.manager.log(this.channelId, 'warn', `تخطي مرحلة ${st.id} للحفاظ على استمرار البث: ${(err as Error).message}`);
      }
    }
    this.pendingInterstitials = queue;
  }

  private stopSync(): void {
    if (this.process) {
      const proc = this.process;
      this.process = null;
      try {
        proc.stderr?.removeAllListeners('data');
      } catch {
        // ignore
      }
      try {
        proc.kill('SIGTERM');
      } catch {
        // ignore
      }
      setTimeout(() => {
        try {
          // NOTE: proc.killed turns true immediately on SIGTERM even if FFmpeg ignores it!
          // Always check exitCode === null && signalCode === null before sending SIGKILL.
          if (proc.exitCode === null && proc.signalCode === null) {
            proc.kill('SIGKILL');
          }
        } catch {
          // ignore
        }
      }, 600);
    }
  }

  private pickNextIndex(channel: Channel, length: number): number {
    if (length <= 1) return 0;
    const mode = channel.playback_mode || 'loop';
    if (mode === 'random' || mode === 'shuffle') {
      return Math.floor(Math.random() * length);
    }
    if (mode === 'smart_shuffle') {
      if (this.smartShuffleBag.length === 0) {
        this.smartShuffleBag = Array.from({ length }, (_, i) => i);
        for (let i = this.smartShuffleBag.length - 1; i > 0; i--) {
          const j = Math.floor(Math.random() * (i + 1));
          [this.smartShuffleBag[i], this.smartShuffleBag[j]] = [
            this.smartShuffleBag[j],
            this.smartShuffleBag[i]
          ];
        }
      }
      return this.smartShuffleBag.shift() ?? 0;
    }
    return (this.state.currentIndex + 1) % length;
  }

  private getVideoEncoderArgs(channel: Channel): string[] {
    const bitrate = channel.video_bitrate || '2800k';
    const isCrf18 = bitrate === 'crf18';
    const gop = String((channel.fps || 25) * 2);
    const bufsize = `${Math.max(parseInt(bitrate, 10) * 2 || 4000, 2000)}k`;
    const isH265 = channel.video_codec === 'h265';
    const threadsArgs = channel.cpu_threads > 0 ? ['-threads', String(channel.cpu_threads)] : [];

    let effectiveHw = channel.hw_accel;
    if (effectiveHw === 'nvenc' && !isEncoderWorking(isH265 ? 'hevc_nvenc' : 'h264_nvenc')) {
      effectiveHw = 'cpu_ultrafast';
    } else if (effectiveHw === 'qsv' && !isEncoderWorking(isH265 ? 'hevc_qsv' : 'h264_qsv')) {
      effectiveHw = 'cpu_ultrafast';
    } else if (effectiveHw === 'amf' && !isEncoderWorking(isH265 ? 'hevc_amf' : 'h264_amf')) {
      effectiveHw = 'cpu_ultrafast';
    } else if (effectiveHw === 'vaapi' && !isEncoderWorking(isH265 ? 'hevc_vaapi' : 'h264_vaapi')) {
      effectiveHw = 'cpu_ultrafast';
    }

    switch (effectiveHw) {
      case 'nvenc':
        return isCrf18
          ? [
              '-c:v',
              isH265 ? 'hevc_nvenc' : 'h264_nvenc',
              '-preset',
              'p4',
              '-rc',
              'vbr',
              '-cq',
              '23',
              '-b:v',
              '7500k',
              '-maxrate',
              '9500k',
              '-bufsize',
              '19000k',
              '-g',
              gop
            ]
          : [
              '-c:v',
              isH265 ? 'hevc_nvenc' : 'h264_nvenc',
              '-preset',
              'p4',
              '-b:v',
              bitrate,
              '-maxrate',
              bitrate,
              '-bufsize',
              bufsize,
              '-g',
              gop
            ];
      case 'qsv':
        return ['-c:v', isH265 ? 'hevc_qsv' : 'h264_qsv', '-b:v', isCrf18 ? '18000k' : bitrate, '-g', gop];
      case 'amf':
        return ['-c:v', isH265 ? 'hevc_amf' : 'h264_amf', '-b:v', isCrf18 ? '18000k' : bitrate, '-g', gop];
      case 'vaapi':
        return ['-c:v', isH265 ? 'hevc_vaapi' : 'h264_vaapi', '-b:v', isCrf18 ? '18000k' : bitrate, '-g', gop];
      case 'cpu_ultrafast':
        return [
          ...threadsArgs,
          '-c:v',
          isH265 ? 'libx265' : 'libx264',
          '-preset',
          'ultrafast',
          '-tune',
          'zerolatency',
          '-pix_fmt',
          'yuv420p',
          ...(isCrf18
            ? ['-crf', '22', '-maxrate', '9500k', '-bufsize', '19000k']
            : ['-b:v', bitrate, '-maxrate', bitrate, '-bufsize', bufsize]),
          '-g',
          gop,
          '-keyint_min',
          gop,
          '-sc_threshold',
          '0'
        ];
      default:
        return [
          ...threadsArgs,
          '-c:v',
          isH265 ? 'libx265' : 'libx264',
          '-preset',
          'veryfast',
          '-tune',
          'zerolatency',
          '-pix_fmt',
          'yuv420p',
          ...(isCrf18
            ? ['-crf', '22', '-maxrate', '9500k', '-bufsize', '19000k']
            : ['-b:v', bitrate, '-maxrate', bitrate, '-bufsize', bufsize]),
          '-g',
          gop,
          '-keyint_min',
          gop,
          '-sc_threshold',
          '0'
        ];
    }
  }

  private resolveLogoDiskPath(channel: Channel): string | null {
    if (!channel.logo_path) return null;
    const rel = channel.logo_path.replace(/^\/+/, '');
    const full = path.join(STORAGE_DIR, rel);
    return fs.existsSync(full) ? full : null;
  }

  private escapeDrawtext(txt: string): string {
    return txt
      .replace(/\\/g, '\\\\')
      .replace(/:/g, '\\:')
      .replace(/'/g, "\\'")
      .replace(/%/g, '\\%');
  }

  private buildVideoFilterGraph(channel: Channel, hasLogo: boolean, logoInputIdx: number): string {
    const isOriginalRes = (channel.resolution || '').toLowerCase() === 'original';
    const [w, h] = isOriginalRes
      ? [1920, 1080]
      : (channel.resolution || '1280x720').split('x').map((v) => parseInt(v, 10) || 720);
    const fps = channel.fps || 25;

    const filters: string[] = [];
    if (isOriginalRes) {
      // Keep exact source resolution (4K/FHD) at smooth 30fps (prevents 50/60fps 4K CPU/GPU overload & stuttering!)
      filters.push(`[0:v]fps=30,setsar=1,format=yuv420p[base]`);
    } else {
      filters.push(
        `[0:v]scale=${w}:${h}:force_original_aspect_ratio=decrease,pad=${w}:${h}:(ow-iw)/2:(oh-ih)/2:black,setsar=1,fps=${fps},format=yuv420p[base]`
      );
    }

    let cur = 'base';

    if (hasLogo) {
      const margin = channel.logo_margin ?? 24;
      const scaleRatio = Math.max(0.04, Math.min((channel.logo_scale || 140) / 1280, 0.35));
      const refW = isOriginalRes ? 3840 : w;
      const scaleW = Math.max(40, Math.min(Math.round(refW * scaleRatio), Math.floor(refW * 0.4)));
      const opacity = Math.max(0.1, Math.min(channel.logo_opacity ?? 0.9, 1.0));

      const anim = channel.logo_animation || 'none';
      let overlayPos = `W-w-${margin}:${margin}`;
      let spinCenterX = `W-${margin + Math.round(scaleW / 2)}-w/2`;
      let spinY = `${margin}`;
      if (channel.logo_x >= 0 && channel.logo_y >= 0) {
        if (isOriginalRes) {
          const rx = (channel.logo_x / 100).toFixed(4);
          const ry = (channel.logo_y / 100).toFixed(4);
          overlayPos = `x='max(2,min(W-w-3,W*${rx}))':y='max(2,min(H-h-3,H*${ry}))'`;
          spinCenterX = `max(2,min(W-w-3,W*${rx}))`;
          spinY = `max(2,min(H-h-3,H*${ry}))`;
        } else {
          const px = Math.max(2, Math.min(w - scaleW - 3, Math.round((channel.logo_x / 100) * w)));
          const py = Math.max(2, Math.min(h - 36, Math.round((channel.logo_y / 100) * h)));
          overlayPos = `${px}:${py}`;
          spinCenterX = `${px + Math.round(scaleW / 2)}-w/2`;
          spinY = `${py}`;
        }
      } else if (channel.logo_position === 'top-left') {
        overlayPos = `${margin}:${margin}`;
        spinCenterX = `${margin + Math.round(scaleW / 2)}-w/2`;
        spinY = `${margin}`;
      } else if (channel.logo_position === 'bottom-left') {
        overlayPos = `${margin}:H-h-${margin}`;
        spinCenterX = `${margin + Math.round(scaleW / 2)}-w/2`;
        spinY = `H-h-${margin}`;
      } else if (channel.logo_position === 'bottom-right') {
        overlayPos = `W-w-${margin}:H-h-${margin}`;
        spinCenterX = `W-${margin + Math.round(scaleW / 2)}-w/2`;
        spinY = `H-h-${margin}`;
      }

      let logoSrc = `${logoInputIdx}:v`;
      if (isOriginalRes) {
        filters.push(
          `[${logoInputIdx}:v][${cur}]scale2ref=w='max(40,trunc(${SCALE2REF_REF_W}*${scaleRatio.toFixed(4)}/2)*2)':h='max(20,trunc(ow*ih/iw/2)*2)'[logo_scaled][${cur}_ref]`
        );
        logoSrc = 'logo_scaled';
        cur = `${cur}_ref`;
      }
      const scalePrefix = isOriginalRes ? '' : `scale=${scaleW}:-1,`;
      if (anim === 'spin3d') {
        filters.push(
          `[${logoSrc}]${scalePrefix}format=rgba,colorchannelmixer=aa=${opacity.toFixed(2)},scale=w='max(4,trunc(iw*abs(cos(if(lt(mod(t,6),1.2),mod(t,6)*PI/1.2,0)))/2)*2)':h=ih:eval=frame[logo]`
        );
        overlayPos = `x='${spinCenterX}':y='${spinY}'`;
      } else if (anim === 'rotate') {
        filters.push(
          `[${logoSrc}]${scalePrefix}format=rgba,colorchannelmixer=aa=${opacity.toFixed(2)},rotate=a='if(lt(mod(t,6),1.2),mod(t,6)*2*PI/1.2,0)':c=none:ow=iw:oh=ih[logo]`
        );
      } else if (anim === 'sway') {
        filters.push(
          `[${logoSrc}]${scalePrefix}format=rgba,colorchannelmixer=aa=${opacity.toFixed(2)},rotate=a='0.12*sin(2*PI*t/3)':c=none:ow=iw:oh=ih[logo]`
        );
      } else {
        filters.push(
          `[${logoSrc}]${scalePrefix}format=rgba,colorchannelmixer=aa=${opacity.toFixed(2)}[logo]`
        );
      }
      const isAnimatedInput = anim !== 'none';
      const ovTail = isAnimatedInput ? 'shortest=1' : 'eof_action=repeat:shortest=0';
      // Direct crisp overlay right on top of the detected foreign logo — ZERO delogo blur!
      filters.push(`[${cur}][logo]overlay=${overlayPos}:${ovTail}[vlogo]`);
      cur = 'vlogo';
    }

    if (channel.overlay_show_live && channel.mode !== 'timeshift_mux') {
      filters.push(
        `[${cur}]drawbox=x=24:y=24:w=88:h=34:color=0xDC2626@0.9:t=fill,drawtext=text='LIVE':fontcolor=white:fontsize=20:x=44:y=32[vlive]`
      );
      cur = 'vlive';
    }

    if (channel.timer_enabled) {
      const tBg = (channel.timer_bg_color || '#0F172A').replace('#', '0x');
      const tFg = (channel.timer_text_color || '#F59E0B').replace('#', '0x');
      const tx = channel.timer_position?.endsWith('right') ? 'w-210' : '24';
      const ty = channel.timer_position?.startsWith('top') ? '70' : channel.ticker_enabled ? 'h-104' : 'h-64';
      filters.push(
        `[${cur}]drawbox=x=${tx}:y=${ty}:w=186:h=38:color=${tBg}@0.82:t=fill,drawtext=text='%{pts\\:hms}':fontcolor=${tFg}:fontsize=22:x=${tx}+22:y=${ty}+9[vtimer]`
      );
      cur = 'vtimer';
    }

    if (channel.ticker_enabled && channel.ticker_text.trim().length > 0) {
      // Luxury beIN SPORTS News-style Ticker Bar: deep obsidian-violet bar + glowing top bar + accent side badge
      const bgColor = (channel.ticker_bg_color || '#160B2E').replace('#', '0x');
      const txtColor = (channel.ticker_text_color || '#FFFFFF').replace('#', '0x');
      const safeText = this.escapeDrawtext(channel.ticker_text);
      const speed = Math.max(35, Math.min(channel.ticker_speed || 58, 220));
      const fontArg = process.platform === 'win32' ? 'font=Arial:' : 'font=DejaVuSans:';

      filters.push(
        `[${cur}]` +
          `drawbox=x=0:y=ih-48:w=iw:h=48:color=${bgColor}@0.94:t=fill,` +
          `drawbox=x=0:y=ih-48:w=iw:h=3:color=0xA855F7@1:t=fill,` +
          `drawbox=x=0:y=ih-45:w=iw:h=1:color=0xFFFFFF@0.25:t=fill,` +
          `drawtext=${fontArg}text='${safeText}':fontcolor=${txtColor}:fontsize=22:y=h-33:x=w-mod(t*${speed}\\,w+tw),` +
          `drawbox=x=0:y=ih-48:w=154:h=48:color=0x6D28D9@0.98:t=fill,` +
          `drawbox=x=154:y=ih-48:w=4:h=48:color=0xF59E0B@1:t=fill,` +
          `drawtext=${fontArg}text='X SPORT':fontcolor=white:fontsize=21:x=24:y=h-33[vticker]`
      );
      cur = 'vticker';
    }

    filters.push(`[${cur}]null[vout]`);
    return filters.join(';');
  }

  private buildOutputArgs(channel: Channel, hlsChannelDir: string, appendMode: boolean): string[] {
    const playlistPath = path.join(hlsChannelDir, 'index.m3u8');
    const segPattern = path.join(hlsChannelDir, 'seg_%05d.ts');
    const hlsFlags = appendMode
      ? 'delete_segments+append_list+discont_start+omit_endlist+independent_segments+temp_file'
      : 'delete_segments+omit_endlist+independent_segments+temp_file';

    const args: string[] = [
      '-f',
      'hls',
      '-hls_time',
      '4',
      '-hls_list_size',
      '10',
      '-hls_delete_threshold',
      '6',
      '-hls_flags',
      hlsFlags,
      '-hls_segment_filename',
      segPattern,
      playlistPath
    ];

    if (channel.rtmp_enabled && channel.rtmp_url.trim()) {
      args.push('-f', 'flv', '-flvflags', 'no_duration_filesize', channel.rtmp_url.trim());
    }

    return args;
  }

  private runPlayoutNext(hlsChannelDir: string, seekSec = 0): void {
    if (this.stopped) return;
    const channel = getChannelById(this.channelId);
    if (!channel) return;

    const schedule: ScheduleItem[] = getChannelSchedule(this.channelId).filter(
      (s) => s.enabled === 1 && s.media
    );

    if (schedule.length === 0) {
      if (channel.backup_source_url?.trim()) {
        this.injectExternalLive(channel.backup_source_url.trim(), 'مصدر احتياطي (Fallback)');
        return;
      }
      this.state.status = 'error';
      this.state.errorMessage = 'جدول البث فارغ! أضف أفلاماً أو إعلانات للقناة أولاً.';
      this.emitState();
      this.manager.log(this.channelId, 'error', this.state.errorMessage);
      return;
    }

    let idx = this.state.currentIndex % schedule.length;
    if (this.queuedNextMediaId) {
      const foundIdx = schedule.findIndex((s) => s.media_id === this.queuedNextMediaId);
      if (foundIdx >= 0) idx = foundIdx;
      this.queuedNextMediaId = null;
    }
    const nextIdx = (idx + 1) % schedule.length;
    const currentItem = schedule[idx];
    const nextItem = schedule[nextIdx];
    const media = currentItem.media!;

    this.state.currentIndex = idx;
    this.runSingleMedia(channel, media, hlsChannelDir, seekSec, nextItem.media?.title || '-', nextItem.media || null);
  }

  private runSingleMedia(
    channel: Channel,
    media: MediaItem,
    hlsChannelDir: string,
    seekSec: number,
    nextTitle: string,
    nextMedia: MediaItem | null = null
  ): void {
    if (this.stopped) return;

    // Smart Preprocessing Saved Channel OR Direct Video Stream Copy!
    const hasPreprocessed = Boolean(media.preprocessed_path && fs.existsSync(media.preprocessed_path));
    const directCopy = channel.video_codec === 'copy' || channel.quality_preset === 'stream_copy';
    const canStreamCopy = directCopy || (channel.is_saved_channel === 1 && hasPreprocessed);

    const inputPath = channel.is_saved_channel === 1 && hasPreprocessed ? media.preprocessed_path : media.source_path;
    const isRemote = /^https?:\/\/|^rtmp:\/\/|^srt:\/\//i.test(inputPath);

    this.state.currentMediaId = media.id;
    this.state.currentTitle = media.title;
    this.state.currentType = this.state.isInjectedLive ? 'external_inject' : media.type;
    this.state.currentDuration = media.duration || 0;
    this.state.itemStartedAt = Date.now();
    this.state.seekOffsetSec = seekSec;
    this.state.nextTitle = nextTitle;
    this.state.usingSavedCopy = canStreamCopy;
    this.emitState();

    const args: string[] = ['-hide_banner', '-loglevel', 'warning', '-stats'];
    const virtualCut = !isRemote ? getEffectivePlayoutInput(media.id) : null;
    if (isRemote) {
      args.push('-reconnect', '1', '-reconnect_streamed', '1', '-reconnect_delay_max', '5');
    }
    if (seekSec > 0 && !isRemote && !virtualCut) {
      args.push('-ss', String(seekSec));
    }
    if (virtualCut) {
      args.push('-re', '-f', 'concat', '-safe', '0', '-i', virtualCut.ffconcatPath);
      this.manager.log(
        this.channelId,
        'info',
        `🛡️ تشغيل نسخة عائلية مفلترة فورية (تخطي اللقطات المحذوفة تلقائياً بدون إعادة تشفير): ${media.title}`
      );
    } else {
      args.push('-re', '-i', inputPath);
    }

    if (canStreamCopy && !channel.abr_enabled) {
      // Zero-CPU Stream Copy mode (keeps original quality & bitrate)!
      args.push('-c:v', 'copy', '-c:a', channel.audio_codec === 'copy' ? 'copy' : 'aac', '-b:a', channel.audio_bitrate || '128k');
      this.manager.log(
        this.channelId,
        'info',
        `⚡ تشغيل Stream Copy (صفر معالج — نفس جودة وبيتريت المصدر): ${media.title}`
      );
      args.push(...this.buildOutputArgs(channel, hlsChannelDir, this.segmentInitialized));
    } else if (channel.abr_enabled === 1) {
      // 3-Tier Hybrid Multi-Quality ABR: Track 0 = Original Stream Copy (ZERO CPU!) + Track 1 = 720p + Track 2 = 480p
      const logoDiskPath = this.resolveLogoDiskPath(channel);
      const hasLogo = Boolean(logoDiskPath);
      if (hasLogo && logoDiskPath) args.push('-i', logoDiskPath);
      const baseGraph = this.buildVideoFilterGraph(channel, hasLogo, 1);
      const abrGraph = `${baseGraph};[vout]split=2[v1in][v2in];[v1in]scale=1280:720:force_original_aspect_ratio=decrease,pad=1280:720:(ow-iw)/2:(oh-ih)/2[v720];[v2in]scale=854:480:force_original_aspect_ratio=decrease,pad=854:480:(ow-iw)/2:(oh-ih)/2[v480]`;
      const gop = String((channel.fps || 25) * 2);
      args.push(
        '-filter_complex',
        abrGraph,
        '-map', '0:v:0', '-map', '0:a?',
        '-map', '[v720]', '-map', '0:a?',
        '-map', '[v480]', '-map', '0:a?',
        '-c:v:0', 'copy',
        '-c:v:1', 'libx264', '-preset', 'ultrafast', '-tune', 'zerolatency', '-pix_fmt', 'yuv420p', '-g', gop, '-b:v:1', '2200k',
        '-c:v:2', 'libx264', '-preset', 'ultrafast', '-tune', 'zerolatency', '-pix_fmt', 'yuv420p', '-g', gop, '-b:v:2', '1000k',
        '-c:a', 'aac', '-b:a', '128k', '-ar', '48000', '-ac', '2',
        '-f', 'hls',
        '-hls_time', '4',
        '-hls_list_size', '10',
        '-hls_delete_threshold', '6',
        '-hls_flags', 'delete_segments+omit_endlist+independent_segments+temp_file',
        '-master_pl_name', 'index.m3u8',
        '-var_stream_map', 'v:0,a:0,name:source v:1,a:1,name:720p v:2,a:2,name:480p',
        '-hls_segment_filename', path.join(hlsChannelDir, 'v%v_seg_%05d.ts'),
        path.join(hlsChannelDir, 'v%v_prog.m3u8')
      );
      this.manager.log(this.channelId, 'info', `📶 تشغيل متعدد الجودات ABR (الأصلية Stream Copy + 720p + 480p): ${media.title}`);
    } else {
      const logoDiskPath = this.resolveLogoDiskPath(channel);
      const hasLogo = Boolean(logoDiskPath);
      let nextInputIdx = 1;
      if (hasLogo && logoDiskPath) {
        const isAnimFile = /\.(gif|webp|webm|mov)$/i.test(logoDiskPath);
        if (isAnimFile) {
          args.push('-stream_loop', '-1', '-i', logoDiskPath);
        } else if ((channel.logo_animation || 'none') !== 'none') {
          args.push('-loop', '1', '-r', String(channel.fps || 25), '-i', logoDiskPath);
        } else {
          args.push('-i', logoDiskPath);
        }
        nextInputIdx++;
      }

      // On-Screen Coming Next Overlay PNG (appears cleanly right before movie ends without blocking subtitles!)
      const cnCfg = parseComingNextOverlay(channel);
      let comingNextPng = '';
      let cnInputIdx = -1;
      if (cnCfg.enabled && nextMedia && media.duration >= 12) {
        try {
          const cycleCfg = parseCinemaCycle(channel);
          const showtime = formatShowtime(new Date(Date.now() + Math.max(10, media.duration) * 1000), cycleCfg.timezone);
          comingNextPng = renderComingNextOverlayPng(channel, nextMedia, showtime, cnCfg);
          if (comingNextPng && fs.existsSync(comingNextPng)) {
            cnInputIdx = nextInputIdx++;
            args.push('-i', comingNextPng);
          }
        } catch {
          // non-fatal
        }
      }

      let filterComplex = this.buildVideoFilterGraph(channel, hasLogo, 1);

      // Burn-in external SRT/ASS subtitles if configured in Audio & Subtitle Studio
      const subCfg = parseSubtitleConfig(channel);
      if (subCfg.enabled && subCfg.subtitlePath && fs.existsSync(subCfg.subtitlePath)) {
        const escSub = subCfg.subtitlePath.replace(/\\/g, '/').replace(/:/g, '\\:').replace(/'/g, "\\'");
        const fSize = Math.max(14, Math.min(48, subCfg.fontSize || 24));
        const mV = Math.max(10, Math.min(120, subCfg.marginV || 28));
        filterComplex = filterComplex.replace(
          /\[vout\]$/,
          `[vpresub];[vpresub]subtitles='${escSub}':force_style='FontName=Arial,FontSize=${fSize},MarginV=${mV}'[vout]`
        );
      }

      if (cnInputIdx >= 0) {
        const startT = Math.max(3, Math.round(media.duration - Math.max(5, cnCfg.showBeforeEndSec || 18)));
        const endT = Math.min(Math.max(startT + 4, media.duration - 1), startT + Math.max(4, cnCfg.durationSec || 10));
        const posExpr =
          cnCfg.position === 'top-right'
            ? 'W-w-26:26'
            : cnCfg.position === 'bottom-right'
              ? 'W-w-26:H-h-88'
              : cnCfg.position === 'bottom-left'
                ? '26:H-h-88'
                : '26:26';
        filterComplex = filterComplex.replace(
          /\[vout\]$/,
          `[vprecn];[vprecn][${cnInputIdx}:v]overlay=${posExpr}:enable='between(t,${startT},${endT})':eof_action=repeat:shortest=0[vout]`
        );
      }

      args.push('-filter_complex', filterComplex);
      const audioTrackIdx = Math.max(0, subCfg.audioTrackIndex || 0);
      args.push('-map', '[vout]', '-map', `0:a:${audioTrackIdx}?`);
      args.push(...this.getVideoEncoderArgs(channel));
      if (subCfg.loudnessNormalize && channel.audio_codec !== 'copy') {
        const lufs = Math.max(-24, Math.min(-10, subCfg.targetLufs || -16));
        args.push('-af', `loudnorm=I=${lufs}:TP=-1.5:LRA=11,aresample=async=1:first_pts=0`);
      }
      args.push(
        '-c:a',
        channel.audio_codec === 'copy' ? 'copy' : 'aac',
        '-b:a',
        channel.audio_bitrate || '128k',
        '-ar',
        '48000',
        '-ac',
        '2'
      );
      this.manager.log(this.channelId, 'info', `▶ تشغيل [${media.type.toUpperCase()}]: ${media.title}`);
      args.push(...this.buildOutputArgs(channel, hlsChannelDir, this.segmentInitialized));
    }

    const proc = spawn(FFMPEG_BIN, args, { stdio: ['ignore', 'pipe', 'pipe'] });
    this.process = proc;
    this.segmentInitialized = true;

    this.attachProcessHandlers(proc, () => {
      if (this.stopped || this.manualOverride) return;
      const freshCh = getChannelById(this.channelId);
      const sched = getChannelSchedule(this.channelId).filter((s) => s.enabled === 1 && s.media);
      this.state.isInjectedLive = false;
      if (freshCh && sched.length > 0) {
        const nextIdx = this.pickNextIndex(freshCh, sched.length);
        this.state.currentIndex = nextIdx;
        const nextMovie = sched[nextIdx]?.media;
        const cycleCfg = parseCinemaCycle(freshCh);
        if (cycleCfg.enabled && freshCh.mode === 'playout' && nextMovie) {
          this.enqueueCinemaCycleForNextMovie(freshCh, nextMovie, sched)
            .then(() => {
              if (this.stopped || this.manualOverride) return;
              const firstStage = this.pendingInterstitials.shift();
              if (firstStage && fs.existsSync(firstStage.filePath)) {
                this.runInterstitialFile(freshCh, firstStage, hlsChannelDir);
              } else {
                this.runPlayoutNext(hlsChannelDir, 0);
              }
            })
            .catch(() => {
              if (!this.stopped && !this.manualOverride) this.runPlayoutNext(hlsChannelDir, 0);
            });
          return;
        }
      }
      setTimeout(() => this.runPlayoutNext(hlsChannelDir, 0), 250);
    });
  }

  private runTimeShiftMux(channel: Channel, hlsChannelDir: string): void {
    if (this.stopped) return;

    if (!channel.ts_video_url.trim() || !channel.ts_audio_url.trim()) {
      this.state.status = 'error';
      this.state.errorMessage =
        'يرجى إدخال رابط الفيديو (القناة الأجنبية) ورابط الصوت (الراديو/التعليق العربي) أولاً.';
      this.emitState();
      this.manager.log(this.channelId, 'error', this.state.errorMessage);
      return;
    }

    const delayMs = Math.round(Number(channel.ts_audio_delay_ms || 0));
    const absDelayMs = Math.abs(delayMs);
    const delaySec = absDelayMs / 1000;
    const isVideoRemote = /^https?:\/\/|^rtmp:\/\//i.test(channel.ts_video_url);
    const isAudioRemote = /^https?:\/\/|^rtmp:\/\//i.test(channel.ts_audio_url);
    const isVideoCopy = channel.video_codec === 'copy' || channel.quality_preset === 'stream_copy';

    this.state.currentTitle = channel.ts_match_title || `${channel.name} (Time-Shift Live)`;
    this.state.currentType = 'timeshift';
    this.state.currentDuration = 0;
    this.state.itemStartedAt = Date.now();
    this.state.nextTitle = `تزامن الصوت: ${delayMs >= 0 ? '+' : ''}${delayMs} ms`;
    this.state.audioDelayMs = delayMs;
    this.emitState();

    const args: string[] = ['-hide_banner', '-loglevel', 'warning', '-stats', '-fflags', '+genpts+discardcorrupt'];

    // Input 0: Foreign Video Stream
    if (isVideoRemote) {
      args.push(
        '-user_agent', 'VLC/3.0.20 LibVLC/3.0.20',
        '-rw_timeout', '30000000',
        '-reconnect', '1',
        '-reconnect_at_eof', '1',
        '-reconnect_streamed', '1',
        '-reconnect_on_network_error', '1',
        '-reconnect_delay_max', '5'
      );
    } else {
      args.push('-re', '-stream_loop', '-1');
    }
    // In Stream Copy mode we cannot use tpad on video, so use -itsoffset on input 0 when delaying video (delayMs < 0).
    // In Transcode/ABR modes we use exact physical tpad frame buffering instead (100% immune to IPTV PTS mismatch!).
    if (isVideoCopy && delayMs < 0) args.push('-itsoffset', delaySec.toFixed(3));
    args.push('-i', channel.ts_video_url.trim());

    // Input 1: Arabic Commentary / Radio Audio Stream (only [1:a] is mapped, so FFmpeg never decodes [1:v]!)
    if (isAudioRemote) {
      args.push(
        '-user_agent', 'VLC/3.0.20 LibVLC/3.0.20',
        '-rw_timeout', '30000000',
        '-reconnect', '1',
        '-reconnect_at_eof', '1',
        '-reconnect_streamed', '1',
        '-reconnect_on_network_error', '1',
        '-reconnect_delay_max', '5'
      );
    } else {
      args.push('-re', '-stream_loop', '-1');
    }
    args.push('-i', channel.ts_audio_url.trim());

    const origVol = Math.max(0, Math.min(channel.ts_orig_volume ?? 0.2, 2.0)).toFixed(2);
    const commVol = Math.max(0, Math.min(channel.ts_audio_volume ?? 1.0, 3.0)).toFixed(2);

    // Physical sample-accurate delay via adelay (immune to arbitrary IPTV MPEG-TS PTS clocks!):
    // delayMs > 0 -> Arabic is AHEAD -> physically delay Arabic [1:a] by delayMs ms
    // delayMs < 0 -> Foreign is AHEAD -> physically delay Foreign video (tpad/itsoffset) + Foreign stadium audio [0:a] by |delayMs| ms
    const commDelayFilter = delayMs > 0 ? `,adelay=${absDelayMs}:all=1` : '';
    const origDelayFilter = delayMs < 0 ? `,adelay=${absDelayMs}:all=1` : '';
    const videoShiftFilter =
      delayMs < 0
        ? `setpts=PTS-STARTPTS,tpad=start_duration=${delaySec.toFixed(3)}:start_mode=clone`
        : `setpts=PTS-STARTPTS`;

    const audioFilter =
      channel.ts_keep_orig_audio === 1
        ? `[0:a]asetpts=PTS-STARTPTS,aresample=48000:async=1${origDelayFilter},volume=${origVol}[aorig];[1:a]asetpts=PTS-STARTPTS,aresample=48000:async=1${commDelayFilter},volume=${commVol}[acomm];[aorig][acomm]amix=inputs=2:duration=longest:dropout_transition=2[aout]`
        : `[1:a]asetpts=PTS-STARTPTS,aresample=48000:async=1${commDelayFilter},volume=${commVol}[aout]`;

    const tsHlsOutput = [
      '-max_muxing_queue_size', '16384',
      '-avoid_negative_ts', 'make_zero',
      '-f', 'hls',
      '-hls_time', '6',
      '-hls_list_size', '12',
      '-hls_delete_threshold', '8',
      '-hls_flags', 'delete_segments+append_list+discont_start+omit_endlist+independent_segments+temp_file',
      '-hls_segment_filename', path.join(hlsChannelDir, 'seg_%05d.ts'),
      path.join(hlsChannelDir, 'index.m3u8')
    ];

    if (isVideoCopy) {
      // ZERO-CPU Video Stream Copy! Keeps 4K/FHD video untouched, only muxes physically synced Arabic audio!
      args.push('-filter_complex', audioFilter);
      args.push('-map', '0:v:0', '-map', '[aout]');
      args.push('-c:v', 'copy');
      args.push('-c:a', 'aac', '-b:a', channel.audio_bitrate || '192k', '-ar', '48000', '-ac', '2');
      args.push(...tsHlsOutput);
      this.manager.log(
        this.channelId,
        'info',
        `⚡ Time-Shift STREAM COPY (Sync: ${delayMs >= 0 ? `تأخير الصوت +${delayMs}ms بـ adelay` : `تأخير الفيديو -${absDelayMs}ms`})`
      );
    } else if (channel.abr_enabled === 1) {
      // 4-Tier ABR: Track 0 = Original 4K/Source (with Logo at CRF 18 if overlay enabled, or Stream Copy if no overlay!) + 1080p + 720p + 480p
      const logoDiskPath = this.resolveLogoDiskPath(channel);
      const hasLogo = Boolean(logoDiskPath);
      if (hasLogo && logoDiskPath) {
        if (/\.(gif|webp|webm|mov)$/i.test(logoDiskPath)) args.push('-stream_loop', '-1', '-i', logoDiskPath);
        else if ((channel.logo_animation || 'none') !== 'none') args.push('-loop', '1', '-r', String(channel.fps || 25), '-i', logoDiskPath);
        else args.push('-i', logoDiskPath);
      }
      const hasVisualOverlay =
        hasLogo ||
        Boolean(channel.ticker_enabled && channel.ticker_text.trim()) ||
        Boolean(channel.timer_enabled) ||
        Boolean(channel.overlay_show_live);
      // Always keep native source resolution (4K/FHD) before splitting ABR tiers!
      const abrCh: Channel = { ...channel, resolution: 'original' };
      const videoFilter = this.buildVideoFilterGraph(abrCh, hasLogo, 2);
      const gop = '60';
      const useNvenc = channel.hw_accel === 'nvenc' && isEncoderWorking('h264_nvenc');
      const vEnc = (idx: number, br: string) =>
        useNvenc
          ? [`-c:v:${idx}`, 'h264_nvenc', '-preset', 'p1', '-tune', 'll', '-pix_fmt', 'yuv420p', '-g', gop, `-b:v:${idx}`, br, `-maxrate:v:${idx}`, br]
          : [`-c:v:${idx}`, 'libx264', '-preset', 'ultrafast', '-tune', 'zerolatency', '-pix_fmt', 'yuv420p', '-g', gop, `-b:v:${idx}`, br, `-maxrate:v:${idx}`, br];

      if (hasVisualOverlay) {
        // 3 smooth tiers (Original 4K + 1080p + 720p) — respects user-chosen 4K bitrate & stays >= 1.0x with zero stutter!
        const abrGraph = `${videoFilter};[vout]${videoShiftFilter}[vts];${audioFilter};[aout]asplit=3[a0][a1][a2];[vts]split=3[vsrc][v1in][v2in];[v1in]scale=1920:1080:force_original_aspect_ratio=decrease,pad=1920:1080:(ow-iw)/2:(oh-ih)/2[v1080];[v2in]scale=1280:720:force_original_aspect_ratio=decrease,pad=1280:720:(ow-iw)/2:(oh-ih)/2[v720]`;
        const chosenBr = channel.video_bitrate || '7500k';
        const isAuto4k = chosenBr === 'crf18';
        const brNum = parseInt(chosenBr, 10) || 7500;
        const brBuf = `${Math.max(brNum * 2, 10000)}k`;
        const srcEnc = useNvenc
          ? isAuto4k
            ? ['-c:v:0', 'h264_nvenc', '-preset', 'p1', '-tune', 'll', '-rc', 'vbr', '-cq', '23', '-pix_fmt', 'yuv420p', '-g', gop, '-b:v:0', '7500k', '-maxrate:v:0', '9500k', '-bufsize:v:0', '19000k']
            : ['-c:v:0', 'h264_nvenc', '-preset', 'p1', '-tune', 'll', '-pix_fmt', 'yuv420p', '-g', gop, '-b:v:0', chosenBr, '-maxrate:v:0', chosenBr, '-bufsize:v:0', brBuf]
          : isAuto4k
            ? ['-c:v:0', 'libx264', '-preset', 'ultrafast', '-tune', 'zerolatency', '-pix_fmt', 'yuv420p', '-g', gop, '-crf:v:0', '23', '-maxrate:v:0', '9000k', '-bufsize:v:0', '18000k']
            : ['-c:v:0', 'libx264', '-preset', 'ultrafast', '-tune', 'zerolatency', '-pix_fmt', 'yuv420p', '-g', gop, '-b:v:0', chosenBr, '-maxrate:v:0', chosenBr, '-bufsize:v:0', brBuf];
        args.push(
          '-max_muxing_queue_size', '16384',
          '-avoid_negative_ts', 'make_zero',
          '-filter_complex', abrGraph,
          '-map', '[vsrc]', '-map', '[a0]',
          '-map', '[v1080]', '-map', '[a1]',
          '-map', '[v720]', '-map', '[a2]',
          ...srcEnc,
          ...vEnc(1, '4000k'),
          ...vEnc(2, '2000k'),
          '-c:a', 'aac', '-b:a', '128k', '-ar', '48000', '-ac', '2',
          '-f', 'hls', '-hls_time', '6', '-hls_list_size', '12', '-hls_delete_threshold', '8',
          '-hls_flags', 'delete_segments+append_list+discont_start+omit_endlist+independent_segments+temp_file',
          '-master_pl_name', 'index.m3u8',
          '-var_stream_map', 'v:0,a:0,name:source v:1,a:1,name:1080p v:2,a:2,name:720p',
          '-hls_segment_filename', path.join(hlsChannelDir, 'v%v_seg_%05d.ts'),
          path.join(hlsChannelDir, 'v%v_prog.m3u8')
        );
        this.manager.log(
          this.channelId,
          'info',
          `📶 Time-Shift 3-Tier ABR مع اللوجو (الأصلية 4K + 1080p + 720p | Sync: ${delayMs >= 0 ? `تأخير الصوت +${delayMs}ms` : `تأخير الفيديو -${absDelayMs}ms`})`
        );
      } else {
        const abrGraph = `${videoFilter};[vout]${videoShiftFilter}[vts];${audioFilter};[aout]asplit=3[a0][a1][a2];[vts]split=2[v1in][v2in];[v1in]scale=1920:1080:force_original_aspect_ratio=decrease,pad=1920:1080:(ow-iw)/2:(oh-ih)/2[v1080];[v2in]scale=1280:720:force_original_aspect_ratio=decrease,pad=1280:720:(ow-iw)/2:(oh-ih)/2[v720]`;
        args.push(
          '-max_muxing_queue_size', '16384',
          '-avoid_negative_ts', 'make_zero',
          '-filter_complex', abrGraph,
          '-map', '0:v:0', '-map', '[a0]',
          '-map', '[v1080]', '-map', '[a1]',
          '-map', '[v720]', '-map', '[a2]',
          '-c:v:0', 'copy',
          ...vEnc(1, '4000k'),
          ...vEnc(2, '2000k'),
          '-c:a', 'aac', '-b:a', '128k', '-ar', '48000', '-ac', '2',
          '-f', 'hls', '-hls_time', '6', '-hls_list_size', '12', '-hls_delete_threshold', '8',
          '-hls_flags', 'delete_segments+append_list+discont_start+omit_endlist+independent_segments+temp_file',
          '-master_pl_name', 'index.m3u8',
          '-var_stream_map', 'v:0,a:0,name:source v:1,a:1,name:1080p v:2,a:2,name:720p',
          '-hls_segment_filename', path.join(hlsChannelDir, 'v%v_seg_%05d.ts'),
          path.join(hlsChannelDir, 'v%v_prog.m3u8')
        );
        this.manager.log(
          this.channelId,
          'info',
          `📶 Time-Shift 3-Tier ABR (الأصلية Stream Copy + 1080p + 720p | Sync: ${delayMs >= 0 ? `تأخير الصوت +${delayMs}ms` : `تأخير الفيديو -${absDelayMs}ms`})`
        );
      }
    } else {
      const logoDiskPath = this.resolveLogoDiskPath(channel);
      const hasLogo = Boolean(logoDiskPath);
      if (hasLogo && logoDiskPath) {
        if (/\.(gif|webp|webm|mov)$/i.test(logoDiskPath)) args.push('-stream_loop', '-1', '-i', logoDiskPath);
        else if ((channel.logo_animation || 'none') !== 'none') args.push('-loop', '1', '-r', String(channel.fps || 25), '-i', logoDiskPath);
        else args.push('-i', logoDiskPath);
      }
      const videoFilter = this.buildVideoFilterGraph(channel, hasLogo, 2);
      args.push('-filter_complex', `${videoFilter};[vout]${videoShiftFilter}[vts];${audioFilter}`);
      args.push('-map', '[vts]', '-map', '[aout]');
      args.push(...this.getVideoEncoderArgs(channel));
      args.push('-c:a', 'aac', '-b:a', channel.audio_bitrate || '192k', '-ar', '48000', '-ac', '2');
      args.push(...tsHlsOutput);
      this.manager.log(
        this.channelId,
        'info',
        `🎙️ بدء Time-Shift Mux (Sync: ${delayMs >= 0 ? `تأخير الصوت +${delayMs}ms` : `تأخير الفيديو -${absDelayMs}ms`})`
      );
    }

    const proc = spawn(FFMPEG_BIN, args, { stdio: ['ignore', 'pipe', 'pipe'] });
    this.process = proc;

    this.attachProcessHandlers(proc, (code) => {
      if (this.stopped || this.manualOverride) return;
      this.manager.log(this.channelId, 'warn', `انقطع بث Time-Shift (كود ${code}) — إعادة الاتصال خلال 3 ثوانٍ...`);
      if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
      this.reconnectTimer = setTimeout(() => {
        this.reconnectTimer = null;
        const refreshed = getChannelById(this.channelId);
        if (refreshed && !this.stopped) {
          this.runTimeShiftMux(refreshed, hlsChannelDir);
        }
      }, 3000);
    });
  }

  private attachProcessHandlers(proc: ChildProcess, onExit: (code: number | null) => void): void {
    let stderrBuf = '';

    proc.stderr?.on('data', (chunk: Buffer) => {
      if (this.stopped || this.process !== proc) return;
      const text = chunk.toString();
      stderrBuf += text;

      const fpsMatch = text.match(/fps=\s*([\d.]+)/);
      const bitrateMatch = text.match(/bitrate=\s*([\d.]+\w+\/s)/);
      const speedMatch = text.match(/speed=\s*([\d.]+x)/);

      if (fpsMatch || bitrateMatch || speedMatch) {
        if (this.state.status !== 'live') {
          this.state.status = 'live';
          this.state.retryCount = 0;
        }
        if (fpsMatch) this.state.fps = Math.round(parseFloat(fpsMatch[1]));
        if (bitrateMatch) this.state.bitrate = bitrateMatch[1];
        if (speedMatch) this.state.speed = speedMatch[1];
        this.emitState();
      }

      const lines = text
        .split(/\r?\n/)
        .map((l) => l.trim())
        .filter((l) => l.length > 0 && !l.startsWith('frame='));
      for (const line of lines.slice(-3)) {
        this.manager.log(this.channelId, 'ffmpeg', line);
      }
    });

    proc.on('error', (err) => {
      if (this.stopped || this.process !== proc) return;
      this.state.status = 'error';
      this.state.errorMessage = `فشل تشغيل FFmpeg: ${err.message}`;
      this.emitState();
      this.manager.log(this.channelId, 'error', this.state.errorMessage);
    });

    proc.on('close', (code) => {
      if (this.process === proc) this.process = null;
      if (!this.stopped && !this.manualOverride && code !== 0 && code !== null) {
        const lastErr = stderrBuf.trim().split(/\r?\n/).slice(-2).join(' | ');
        if (lastErr) {
          this.manager.log(this.channelId, 'warn', `FFmpeg انتهى بكود ${code}: ${lastErr}`);
        }
      }
      onExit(code);
    });
  }

  private emitState(): void {
    this.manager.emit('state', this.state);
  }
}

export class PlayoutManager extends EventEmitter {
  private runners = new Map<string, ChannelRunner>();
  private logs: LogEntry[] = [];

  public getOrCreateRunner(channelId: string): ChannelRunner {
    let runner = this.runners.get(channelId);
    if (!runner) {
      runner = new ChannelRunner(channelId, this);
      this.runners.set(channelId, runner);
    }
    return runner;
  }

  public startChannel(channelId: string): ChannelRuntimeState {
    const r = this.getOrCreateRunner(channelId);
    r.start();
    return r.state;
  }

  public stopChannel(channelId: string): ChannelRuntimeState {
    const r = this.getOrCreateRunner(channelId);
    r.stop();
    return r.state;
  }

  public restartChannel(channelId: string): ChannelRuntimeState {
    const r = this.getOrCreateRunner(channelId);
    r.start();
    return r.state;
  }

  public hotReloadChannel(channelId: string): ChannelRuntimeState {
    const r = this.getOrCreateRunner(channelId);
    r.hotReload();
    return r.state;
  }

  public skipChannel(channelId: string): void {
    this.runners.get(channelId)?.skip();
  }

  public prevChannel(channelId: string): void {
    this.runners.get(channelId)?.prev();
  }

  public playMediaNow(channelId: string, mediaId: string): void {
    this.getOrCreateRunner(channelId).playMediaNow(mediaId);
  }

  public seekChannel(channelId: string, seconds: number): void {
    this.runners.get(channelId)?.seekTo(seconds);
  }

  public injectLive(channelId: string, url: string, title?: string): void {
    this.getOrCreateRunner(channelId).injectExternalLive(url, title);
  }

  public returnToSchedule(channelId: string): void {
    this.runners.get(channelId)?.returnToSchedule();
  }

  public setNextMovie(channelId: string, mediaId: string): void {
    this.getOrCreateRunner(channelId).setNextMovie(mediaId);
  }

  public skipInterstitial(channelId: string): void {
    this.runners.get(channelId)?.skipInterstitial();
  }

  public async playCinemaAssetNow(
    channelId: string,
    kind: 'promo' | 'coming_next' | 'schedule' | 'ident' | 'now_showing'
  ): Promise<void> {
    await this.getOrCreateRunner(channelId).playCinemaAssetNow(kind);
  }

  public recordViewerBySlug(slug: string, clientKey: string): void {
    for (const r of this.runners.values()) {
      if (r.state.slug === slug) {
        r.recordViewer(clientKey);
        break;
      }
    }
  }

  public removeChannel(channelId: string): void {
    const runner = this.runners.get(channelId);
    if (runner) {
      runner.stop();
      this.runners.delete(channelId);
    }
  }

  public getStates(): Record<string, ChannelRuntimeState> {
    const result: Record<string, ChannelRuntimeState> = {};
    for (const ch of listChannels()) {
      const runner = this.getOrCreateRunner(ch.id);
      runner.state.slug = ch.slug;
      runner.state.mode = ch.mode;
      runner.state.hlsUrl = `/live/${ch.slug}/index.m3u8`;
      runner.state.tsUrl = `/live/${ch.slug}.ts`;
      runner.state.audioDelayMs = ch.ts_audio_delay_ms || 0;
      result[ch.id] = runner.state;
    }
    return result;
  }

  public getTotalActiveBitrateMbps(): number {
    let mbps = 0;
    for (const r of this.runners.values()) {
      if (r.state.status === 'live') {
        const num = parseFloat(r.state.bitrate) || 2500;
        mbps += num / 1000;
      }
    }
    return mbps;
  }

  public getTotalViewers(): number {
    let total = 0;
    for (const r of this.runners.values()) {
      total += r.state.viewers || 0;
    }
    return total;
  }

  public getLogs(channelId?: string, search = ''): LogEntry[] {
    let list = channelId && channelId !== 'all' ? this.logs.filter((l) => l.channelId === channelId) : this.logs;
    if (search.trim()) {
      const q = search.trim().toLowerCase();
      list = list.filter((l) => l.message.toLowerCase().includes(q));
    }
    return list.slice(-200);
  }

  public log(channelId: string, level: LogEntry['level'], message: string): void {
    const entry: LogEntry = {
      timestamp: new Date().toISOString(),
      channelId,
      level,
      message
    };
    this.logs.push(entry);
    if (this.logs.length > 800) {
      this.logs.splice(0, this.logs.length - 800);
    }
    this.emit('log', entry);
  }

  public stopAll(): void {
    for (const runner of this.runners.values()) {
      runner.stop();
    }
  }
}

export const playoutManager = new PlayoutManager();
