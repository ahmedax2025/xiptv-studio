import { execFile } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import express from 'express';
import multer from 'multer';
import { v4 as uuidv4 } from 'uuid';
import {
  DEFAULT_CINEMA_CYCLE,
  DEFAULT_COMING_NEXT_OVERLAY,
  DEFAULT_SUBTITLE_CONFIG,
  formatShowtime,
  parseCinemaCycle,
  preRenderChannelCinemaPack,
  renderChannelIdentVideo,
  renderCinematicPromoVideo,
  renderComingNextVideo,
  renderNowShowingVideo,
  renderOnAirScheduleVideo
} from './cinemaRenderEngine.js';
import {
  db,
  getChannelById,
  getChannelSchedule,
  getMediaById,
  listCinemaTemplates,
  listMedia,
  listRenderedAssets
} from './db.js';
import { FFMPEG_BIN, generateThumbnail, isEncoderWorking, probeMedia } from './mediaProbe.js';
import { REMOTE_MOUNTS_DIR, SAMPLE_DIR, UPLOADS_AUDIO_DIR, UPLOADS_LOGOS_DIR, UPLOADS_SUBTITLES_DIR } from './paths.js';
import { playoutManager } from './playoutEngine.js';
import {
  browseMountedStorage,
  encryptSecret,
  getRemoteStorageById,
  isMounted,
  listRemoteStorages,
  mountRemoteStorage,
  unmountRemoteStorage,
  validateSshParams
} from './remoteStorage.js';
import { logAudit, requireRole } from './security.js';
import { searchTmdb } from './tmdb.js';
import type { MediaItem } from './types.js';

const execFileAsync = promisify(execFile);

const subStorage = multer.diskStorage({
  destination: (_req, _file, cb) => cb(null, UPLOADS_SUBTITLES_DIR),
  filename: (_req, file, cb) => {
    const ext = path.extname(file.originalname) || '.srt';
    cb(null, `sub-${Date.now()}-${uuidv4().slice(0, 6)}${ext}`);
  }
});
const uploadSubtitle = multer({ storage: subStorage, limits: { fileSize: 20 * 1024 * 1024 } });

const audioStorage = multer.diskStorage({
  destination: (_req, _file, cb) => cb(null, UPLOADS_AUDIO_DIR),
  filename: (_req, file, cb) => {
    const ext = path.extname(file.originalname) || '.mp3';
    cb(null, `music-${Date.now()}-${uuidv4().slice(0, 6)}${ext}`);
  }
});
const uploadMusic = multer({ storage: audioStorage, limits: { fileSize: 50 * 1024 * 1024 } });

export const CINEMA_NETWORK_PRESETS = [
  { key: 'xcinema-1', name: 'XCINEMA 1', category: 'أفلام عالمية', template: 'hollywood_premiere', desc: 'القناة الرئيسية لأضخم أفلام هوليوود والعروض الأولى 24/7' },
  { key: 'xcinema-2', name: 'XCINEMA 2', category: 'دراما وإثارة', template: 'red_carpet', desc: 'أفلام الدراما والجوائز العالمية على مدار الساعة' },
  { key: 'xcinema-action', name: 'XCINEMA ACTION', category: 'أكشن ومغامرة', template: 'action_edition', desc: 'أقوى أفلام الأكشن والإثارة المتواصلة' },
  { key: 'xcinema-horror', name: 'XCINEMA HORROR', category: 'رعب وغموض', template: 'horror_edition', desc: 'ليالي الرعب والغموض السينمائي' },
  { key: 'xcinema-comedy', name: 'XCINEMA COMEDY', category: 'كوميديا', template: 'minimal_cinema', desc: 'أجمل أفلام الكوميديا العالمية والعربية' },
  { key: 'xcinema-arabic', name: 'XCINEMA ARABIC', category: 'سينما عربية', template: 'arabic_cinema', desc: 'روائع السينما المصرية والعربية الحديثة والكلاسيكية' },
  { key: 'xcinema-classic', name: 'XCINEMA CLASSIC', category: 'كلاسيكيات', template: 'luxury_metallic', desc: 'أعظم كلاسيكيات السينما العالمية الخالدة' },
  { key: 'xcinema-family', name: 'XCINEMA FAMILY', category: 'عائلي وأنيميشن', template: 'minimal_cinema', desc: 'أفلام عائلية وأنيميشن آمنة للجميع' },
  { key: 'xcinema-series', name: 'XCINEMA SERIES', category: 'مسلسلات', template: 'dark_cinema', desc: 'ماراثونات المسلسلات والمواسم بالترتيب التلقائي' },
  { key: 'xcinema-premiere', name: 'XCINEMA PREMIERE', category: 'عروض أولى حصرية', template: 'hollywood_premiere', desc: 'العروض الأولى الحصرية وأفلام السهرة بدقة فائقة' }
];

export function createCinemaRouter(): express.Router {
  const router = express.Router();

  // 1. Network Presets & Templates & Rendered Cache
  router.get('/presets', (_req, res) => {
    res.json(CINEMA_NETWORK_PRESETS);
  });

  router.get('/templates', (_req, res) => {
    res.json(listCinemaTemplates());
  });

  router.post('/templates', requireRole('admin', 'operator'), (req, res) => {
    const b = req.body || {};
    const name = String(b.name || '').trim();
    if (!name) return res.status(400).json({ error: 'اسم القالب مطلوب' });
    const key = String(b.key || name.toLowerCase().replace(/[^a-z0-9]+/g, '_')).slice(0, 48) || `tpl_${uuidv4().slice(0, 6)}`;
    const id = String(b.id || uuidv4());
    const now = new Date().toISOString();
    db.prepare(`
      INSERT INTO cinema_templates (id, key, name, category, genre_match, accent_color, bg_color, text_color, badge_text, layers_json, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(key) DO UPDATE SET
        name = excluded.name,
        category = excluded.category,
        genre_match = excluded.genre_match,
        accent_color = excluded.accent_color,
        bg_color = excluded.bg_color,
        text_color = excluded.text_color,
        badge_text = excluded.badge_text,
        layers_json = excluded.layers_json
    `).run(
      id,
      key,
      name,
      String(b.category || 'visual_editor'),
      String(b.genre_match || ''),
      String(b.accent_color || '#DC2626'),
      String(b.bg_color || '#09090B'),
      String(b.text_color || '#FFFFFF'),
      String(b.badge_text || 'XIPTV CINEMA'),
      typeof b.layers_json === 'string' ? b.layers_json : JSON.stringify(b.layers || []),
      now
    );
    res.status(201).json(listCinemaTemplates().find((t) => t.key === key));
  });

  router.delete('/templates/:id', requireRole('admin'), (req, res) => {
    db.prepare('DELETE FROM cinema_templates WHERE id = ?').run(String(req.params.id));
    res.json({ ok: true });
  });

  router.get('/assets', (req, res) => {
    const channelId = req.query.channelId ? String(req.query.channelId) : undefined;
    res.json(listRenderedAssets(channelId));
  });

  // 2. 1-Click Cinema Network Channel Creator (XCINEMA 1 .. XCINEMA PREMIERE)
  router.post('/channels/preset', requireRole('admin', 'operator'), (req, res) => {
    const presetKey = String(req.body?.presetKey || 'xcinema-1');
    const preset = CINEMA_NETWORK_PRESETS.find((p) => p.key === presetKey) || CINEMA_NETWORK_PRESETS[0];
    const existing = db.prepare('SELECT id FROM channels WHERE slug = ?').get(preset.key) as { id: string } | undefined;
    if (existing) {
      return res.json({ alreadyExists: true, channel: getChannelById(existing.id) });
    }

    const id = uuidv4();
    const now = new Date().toISOString();
    const defaultLogo = fs.existsSync(path.join(UPLOADS_LOGOS_DIR, 'xiptv-server-logo.png'))
      ? '/uploads/logos/xiptv-server-logo.png'
      : '';
    const cycle = {
      ...DEFAULT_CINEMA_CYCLE,
      templateKey: preset.template,
      scheduleTitle: `TONIGHT ON ${preset.name}`
    };

    db.prepare(`
      INSERT INTO channels (
        id, name, slug, mode, channel_type, package_id, description, category, epg_id,
        resolution, fps, video_bitrate, audio_bitrate, video_codec, audio_codec, quality_preset,
        hw_accel, cpu_threads, playback_mode, is_saved_channel, backup_source_url,
        stream_token_required, stream_token, node_id,
        logo_path, logo_position, logo_x, logo_y, logo_scale, logo_opacity, logo_margin,
        ticker_enabled, ticker_text, ticker_bg_color, ticker_text_color, ticker_speed,
        overlay_show_now, overlay_show_next, overlay_show_live, overlay_watermark,
        timer_enabled, timer_mode, timer_show_last_mins, timer_position, timer_style, timer_bg_color, timer_text_color, timer_label,
        rtmp_enabled, rtmp_url, ad_interval,
        ts_video_url, ts_audio_url, ts_audio_delay_ms, ts_keep_orig_audio, ts_orig_volume, ts_audio_volume, ts_match_title,
        auto_start, broadcast_mode, cinema_cycle_json, coming_next_overlay_json, subtitle_config_json, created_at, updated_at
      ) VALUES (${Array(65).fill('?').join(',')})
    `).run(
      id,
      preset.name,
      preset.key,
      'playout',
      preset.key === 'xcinema-series' ? 'series' : 'movies',
      'pkg-movies',
      preset.desc,
      preset.category,
      `xiptv.${preset.key}`,
      '1280x720',
      25,
      '3200k',
      '128k',
      'h264',
      'aac',
      'balanced',
      'cpu_ultrafast',
      0,
      'smart_shuffle',
      0,
      '',
      0,
      crypto.randomBytes(8).toString('hex'),
      'primary-node',
      defaultLogo,
      'top-right',
      -1,
      -1,
      92,
      0.92,
      22,
      0,
      '',
      '#140408',
      '#FFFFFF',
      90,
      0,
      0,
      0,
      '',
      0,
      'remaining',
      0,
      'bottom-left',
      'pill',
      '#09090B',
      '#EF4444',
      'القادم بعد',
      0,
      '',
      1,
      '',
      '',
      0,
      0,
      0.2,
      1.0,
      '',
      0,
      'hybrid',
      JSON.stringify(cycle),
      JSON.stringify(DEFAULT_COMING_NEXT_OVERLAY),
      JSON.stringify(DEFAULT_SUBTITLE_CONFIG),
      now,
      now
    );

    logAudit(req.auth!.username, 'CREATE_CINEMA_CHANNEL', preset.name, preset.key, req.ip || '');
    res.status(201).json({ alreadyExists: false, channel: getChannelById(id) });
  });

  // 3. Update Cinema Channel Config (12-stage cycle, Coming Next overlay, Subtitles/Loudness, Live/Saved/Hybrid mode)
  router.put('/channels/:id/config', requireRole('admin', 'operator'), (req, res) => {
    const ch = getChannelById(String(req.params.id));
    if (!ch) return res.status(404).json({ error: 'القناة غير موجودة' });
    const b = req.body || {};
    const broadcastMode = ['live', 'saved', 'hybrid'].includes(b.broadcast_mode)
      ? b.broadcast_mode
      : ch.broadcast_mode || 'hybrid';
    const cycleJson = b.cinema_cycle ? JSON.stringify(b.cinema_cycle) : ch.cinema_cycle_json || '';
    const cnJson = b.coming_next_overlay ? JSON.stringify(b.coming_next_overlay) : ch.coming_next_overlay_json || '';
    const subJson = b.subtitle_config ? JSON.stringify(b.subtitle_config) : ch.subtitle_config_json || '';
    const isSaved = broadcastMode === 'saved' ? 1 : 0;

    db.prepare(`
      UPDATE channels
      SET broadcast_mode = ?, is_saved_channel = ?, cinema_cycle_json = ?, coming_next_overlay_json = ?, subtitle_config_json = ?, updated_at = ?
      WHERE id = ?
    `).run(broadcastMode, isSaved, cycleJson, cnJson, subJson, new Date().toISOString(), ch.id);

    res.json(getChannelById(ch.id));
  });

  // 4. Upload Subtitle (.srt/.ass/.ssa) or Promo Music (.mp3/.wav)
  router.post('/channels/:id/upload-subtitle', requireRole('admin', 'operator'), uploadSubtitle.single('subtitle'), (req, res) => {
    const ch = getChannelById(String(req.params.id));
    if (!ch) return res.status(404).json({ error: 'القناة غير موجودة' });
    if (!req.file) return res.status(400).json({ error: 'لم يتم رفع ملف ترجمة' });
    res.json({ ok: true, filePath: req.file.path, filename: req.file.originalname });
  });

  router.post('/channels/:id/upload-music', requireRole('admin', 'operator'), uploadMusic.single('music'), (req, res) => {
    const ch = getChannelById(String(req.params.id));
    if (!ch) return res.status(404).json({ error: 'القناة غير موجودة' });
    if (!req.file) return res.status(400).json({ error: 'لم يتم رفع ملف موسيقى' });
    res.json({ ok: true, filePath: req.file.path, filename: req.file.originalname });
  });

  // 5. Real FFmpeg Render Endpoint (Ident / Bumper / Promo 5-60s / Coming Next / Schedule / Now Showing / Full Pack)
  router.post('/channels/:id/render', requireRole('admin', 'operator'), async (req, res) => {
    const ch = getChannelById(String(req.params.id));
    if (!ch) return res.status(404).json({ error: 'القناة غير موجودة' });

    const kind = String(req.body?.kind || 'promo');
    const durationSec = Math.max(4, Math.min(60, Number(req.body?.durationSec || 10)));
    const templateKey = String(req.body?.templateKey || 'auto');
    const scheduleTitle = String(req.body?.scheduleTitle || `TONIGHT ON ${ch.name.toUpperCase()}`);
    const sched = getChannelSchedule(ch.id).filter((s) => s.enabled === 1 && s.media);
    const movies = sched.map((s) => s.media!);
    const movie = (req.body?.mediaId ? getMediaById(String(req.body.mediaId)) : undefined) || movies[0] || listMedia()[0];
    const cycle = parseCinemaCycle(ch);
    const showtime = String(req.body?.showtime || formatShowtime(new Date(Date.now() + 1800000), cycle.timezone));

    try {
      if (kind === 'pack') {
        const result = await preRenderChannelCinemaPack(ch, sched);
        return res.json({ ok: true, ...result });
      }
      if (kind === 'ident' || kind === 'bumper' || kind === 'outro') {
        const asset = await renderChannelIdentVideo(ch, durationSec, kind);
        return res.json({ ok: true, asset });
      }
      if (kind === 'schedule') {
        const srcMovies = movies.length > 0 ? movies : listMedia().slice(0, 4);
        if (srcMovies.length === 0) return res.status(400).json({ error: 'أضف أفلاماً للمكتبة أو الجدول أولاً' });
        let curMs = Date.now();
        const pairs = srcMovies.slice(0, Math.max(2, Math.min(10, Number(req.body?.count || 4)))).map((m) => {
          const st = formatShowtime(new Date(curMs), cycle.timezone);
          curMs += Math.max(60, m.duration || 5400) * 1000;
          return { movie: m, showtime: st };
        });
        const asset = await renderOnAirScheduleVideo(ch, pairs, scheduleTitle, durationSec);
        return res.json({ ok: true, asset });
      }
      if (!movie) return res.status(400).json({ error: 'أضف فيلماً واحداً على الأقل في المكتبة' });
      if (kind === 'coming_next') {
        const asset = await renderComingNextVideo(ch, movie, showtime, durationSec, templateKey);
        return res.json({ ok: true, asset });
      }
      if (kind === 'now_showing') {
        const asset = await renderNowShowingVideo(ch, movie, durationSec, templateKey);
        return res.json({ ok: true, asset });
      }
      const asset = await renderCinematicPromoVideo(ch, movie, showtime, durationSec, templateKey, cycle.promoMusicPath);
      return res.json({ ok: true, asset });
    } catch (err) {
      return res.status(500).json({ error: `فشل الريندر: ${(err as Error).message}` });
    }
  });

  // 6. Live Broadcast Control Room Instant Cinema Actions
  router.post('/channels/:id/live-action', requireRole('admin', 'operator'), async (req, res) => {
    const ch = getChannelById(String(req.params.id));
    if (!ch) return res.status(404).json({ error: 'القناة غير موجودة' });
    const action = String(req.body?.action || '');

    if (action === 'skip_promo') {
      playoutManager.skipInterstitial(ch.id);
      return res.json({ ok: true, message: 'تم تخطي الفاصل والانتقال للفيلم التالي' });
    }
    if (action === 'set_next_movie') {
      const mediaId = String(req.body?.mediaId || '');
      if (!mediaId) return res.status(400).json({ error: 'mediaId مطلوب' });
      playoutManager.setNextMovie(ch.id, mediaId);
      return res.json({ ok: true, message: 'تم تعيين الفيلم القادم بنجاح' });
    }
    if (['promo', 'coming_next', 'schedule', 'ident', 'now_showing'].includes(action)) {
      await playoutManager.playCinemaAssetNow(
        ch.id,
        action as 'promo' | 'coming_next' | 'schedule' | 'ident' | 'now_showing'
      );
      return res.json({ ok: true, message: `تم بث ${action} على الهواء مباشرة!` });
    }
    return res.status(400).json({ error: 'إجراء غير معروف' });
  });

  // 7. Smart Cinema Programming Engine (Auto-Generate Schedule with Timezone, Genre, Year, Rating, No-Repeat)
  router.post('/channels/:id/smart-program', requireRole('admin', 'operator'), (req, res) => {
    const ch = getChannelById(String(req.params.id));
    if (!ch) return res.status(404).json({ error: 'القناة غير موجودة' });
    const b = req.body || {};
    const genre = String(b.genre || '').trim().toLowerCase();
    const minRating = Number(b.minRating || 0);
    const minYear = Number(b.minYear || 0);
    const marathonKeyword = String(b.marathonKeyword || '').trim().toLowerCase();
    const count = Math.max(1, Math.min(40, Number(b.count || 8)));
    const timezone = String(b.timezone || 'Africa/Cairo');
    const commit = Boolean(b.commit);

    let pool: MediaItem[] = listMedia().filter((m) => m.type === 'movie' || m.type === 'series');
    if (genre) pool = pool.filter((m) => `${m.category} ${m.description}`.toLowerCase().includes(genre));
    if (minRating > 0) pool = pool.filter((m) => parseFloat(m.rating || '8') >= minRating);
    if (minYear > 0) pool = pool.filter((m) => parseInt(m.year || '2025', 10) >= minYear);
    if (marathonKeyword) pool = pool.filter((m) => `${m.title} ${m.title_en || ''} ${m.description}`.toLowerCase().includes(marathonKeyword));

    if (pool.length === 0) {
      pool = listMedia();
    }
    if (pool.length === 0) {
      return res.status(400).json({ error: 'المكتبة فارغة — أضف أفلاماً أو أنشئ القناة التجريبية أولاً' });
    }

    // Series episode ordering OR Smart No-Repeat Shuffle
    if (b.orderSeries) {
      pool.sort((a, bItem) => (a.season - bItem.season) || (a.episode - bItem.episode));
    } else {
      for (let i = pool.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [pool[i], pool[j]] = [pool[j], pool[i]];
      }
    }

    const picked: { media: MediaItem; startIso: string; showtime: string }[] = [];
    let cursorMs = Date.now();
    for (let i = 0; i < count; i++) {
      const m = pool[i % pool.length];
      picked.push({
        media: m,
        startIso: new Date(cursorMs).toISOString(),
        showtime: formatShowtime(new Date(cursorMs), timezone)
      });
      cursorMs += Math.max(20, m.duration || 5400) * 1000 + 30000;
    }

    if (commit) {
      db.prepare('DELETE FROM schedule_items WHERE channel_id = ?').run(ch.id);
      const ins = db.prepare(
        'INSERT INTO schedule_items (id, channel_id, media_id, position, scheduled_time, day_of_week, timezone, enabled, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?)'
      );
      const now = new Date().toISOString();
      picked.forEach((p, idx) => {
        ins.run(uuidv4(), ch.id, p.media.id, idx, p.showtime, 'daily', timezone, now);
      });
    }

    res.json({ ok: true, committed: commit, timezone, totalItems: picked.length, plan: picked });
  });

  // 8. Real FFmpeg Server Capacity Benchmark
  router.post('/benchmark', requireRole('admin', 'operator'), async (_req, res) => {
    const t0 = Date.now();
    const cpuCount = os.cpus().length;
    const totalRamGb = Number((os.totalmem() / 1024 ** 3).toFixed(1));
    const nvencWorking = isEncoderWorking('h264_nvenc');
    const qsvWorking = isEncoderWorking('h264_qsv');
    const amfWorking = isEncoderWorking('h264_amf');

    try {
      const { stderr } = await execFileAsync(
        FFMPEG_BIN,
        [
          '-hide_banner',
          '-f', 'lavfi',
          '-i', 'testsrc2=size=1280x720:rate=25:duration=3',
          '-c:v', nvencWorking ? 'h264_nvenc' : 'libx264',
          '-preset', nvencWorking ? 'p4' : 'ultrafast',
          '-b:v', '2800k',
          '-f', 'null',
          '-'
        ],
        { timeout: 15000 }
      );
      const elapsedSec = Math.max(0.1, (Date.now() - t0) / 1000);
      const speedMatch = stderr.match(/speed=\s*([\d.]+)x/);
      const measuredSpeed = speedMatch ? parseFloat(speedMatch[1]) : Number((3 / elapsedSec).toFixed(2));
      const safeLive720 = Math.max(1, Math.floor(measuredSpeed * 0.72));
      const safeLive1080 = Math.max(1, Math.floor(safeLive720 * 0.55));
      const safeLive4k = Math.max(0, Math.floor(safeLive1080 * 0.35));
      const safeSavedCopy = Math.max(15, cpuCount * 10);

      res.json({
        ok: true,
        cpuCores: cpuCount,
        totalRamGb,
        encoders: { nvencWorking, qsvWorking, amfWorking },
        encoderTested: nvencWorking ? 'h264_nvenc (GPU)' : 'libx264 ultrafast (CPU)',
        measured720pSpeedX: measuredSpeed,
        elapsedSec: Number(elapsedSec.toFixed(2)),
        recommendedMaxChannels: {
          live720p: safeLive720,
          live1080p: safeLive1080,
          live4k: safeLive4k,
          savedStreamCopy: safeSavedCopy
        }
      });
    } catch (err) {
      res.status(500).json({ error: `فشل اختبار الأداء: ${(err as Error).message}` });
    }
  });

  // 9. Complete Turnkey Demo Cinema Channel Generator (XCINEMA PREMIERE: 3 Movies + Ident + Promo + Schedule + Coming Next + Now Showing!)
  router.post('/demo-channel', requireRole('admin', 'operator'), async (req, res) => {
    try {
      const demoMoviesSpec = [
        {
          file: 'xcinema_demo_1_action.mp4',
          title: 'مهمة منتصف الليل',
          title_en: 'MIDNIGHT PROTOCOL',
          year: '2026',
          rating: '8.7',
          category: 'أكشن وإثارة',
          desc: 'عملية إنقاذ دولية حابسة للأنفاس في قلب القاهرة ولندن.',
          color: '0x1e0810',
          freq: 220
        },
        {
          file: 'xcinema_demo_2_scifi.mp4',
          title: 'أفق المجرة',
          title_en: 'HORIZON PROTOCOL',
          year: '2025',
          rating: '8.9',
          category: 'خيال علمي',
          desc: 'رحلة استكشافية عبر الزمن لإنقاذ كوكب الأرض من خطر كوني.',
          color: '0x0a1628',
          freq: 294
        },
        {
          file: 'xcinema_demo_3_arabic.mp4',
          title: 'ليلة في الإسكندرية',
          title_en: 'ALEXANDRIA NIGHT',
          year: '2026',
          rating: '8.4',
          category: 'سينما عربية • دراما',
          desc: 'دراما إنسانية راقية تدور أحداثها في ليلة شتوية ساحرة على البحر.',
          color: '0x231208',
          freq: 330
        }
      ];

      const now = new Date().toISOString();
      const mediaIds: string[] = [];

      for (const spec of demoMoviesSpec) {
        const fullPath = path.join(SAMPLE_DIR, spec.file);
        if (!fs.existsSync(fullPath)) {
          await execFileAsync(
            FFMPEG_BIN,
            [
              '-y', '-hide_banner', '-loglevel', 'error',
              '-f', 'lavfi', '-i', `testsrc2=size=1280x720:rate=25:duration=22`,
              '-f', 'lavfi', '-i', `sine=frequency=${spec.freq}:sample_rate=48000:duration=22`,
              '-vf', `drawbox=x=0:y=0:w=1280:h=720:color=${spec.color}@0.45:t=fill,drawbox=x=0:y=580:w=1280:h=140:color=black@0.72:t=fill,drawtext=font=Arial:text='${spec.title_en} (${spec.year})':fontcolor=white:fontsize=44:x=48:y=612,drawtext=font=Arial:text='XIPTV CINEMA STUDIO  |  LICENSED DEMO FEATURE':fontcolor=0xEF4444:fontsize=20:x=48:y=672`,
              '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-b:v', '2200k',
              '-c:a', 'aac', '-b:a', '128k', '-shortest',
              fullPath
            ],
            { timeout: 30000 }
          );
        }

        const existingMedia = db.prepare('SELECT id FROM media_items WHERE source_path = ?').get(fullPath) as { id: string } | undefined;
        if (existingMedia) {
          mediaIds.push(existingMedia.id);
        } else {
          const probe = await probeMedia(fullPath);
          const thumb = await generateThumbnail(fullPath);
          const mid = uuidv4();
          db.prepare(`
            INSERT INTO media_items (id, title, title_en, rating, type, source_type, source_path, duration, width, height, codec, size_bytes, thumbnail, poster_url, year, description, category, created_at)
            VALUES (?, ?, ?, ?, 'movie', 'local', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          `).run(
            mid,
            spec.title,
            spec.title_en,
            spec.rating,
            fullPath,
            probe.duration || 22,
            probe.width || 1280,
            probe.height || 720,
            probe.codec || 'h264',
            probe.sizeBytes || 0,
            thumb,
            thumb,
            spec.year,
            spec.desc,
            spec.category,
            now
          );
          mediaIds.push(mid);
        }
      }

      // Ensure XCINEMA PREMIERE channel exists
      let chRow = db.prepare("SELECT id FROM channels WHERE slug = 'xcinema-premiere'").get() as { id: string } | undefined;
      if (!chRow) {
        const cid = uuidv4();
        const defaultLogo = fs.existsSync(path.join(UPLOADS_LOGOS_DIR, 'xiptv-server-logo.png'))
          ? '/uploads/logos/xiptv-server-logo.png'
          : '';
        db.prepare(`
          INSERT INTO channels (
            id, name, slug, mode, channel_type, package_id, description, category, epg_id,
            resolution, fps, video_bitrate, audio_bitrate, video_codec, audio_codec, quality_preset,
            hw_accel, cpu_threads, playback_mode, is_saved_channel, backup_source_url,
            stream_token_required, stream_token, node_id,
            logo_path, logo_position, logo_x, logo_y, logo_scale, logo_opacity, logo_margin,
            ticker_enabled, ticker_text, ticker_bg_color, ticker_text_color, ticker_speed,
            overlay_show_now, overlay_show_next, overlay_show_live, overlay_watermark,
            timer_enabled, timer_mode, timer_show_last_mins, timer_position, timer_style, timer_bg_color, timer_text_color, timer_label,
            rtmp_enabled, rtmp_url, ad_interval,
            ts_video_url, ts_audio_url, ts_audio_delay_ms, ts_keep_orig_audio, ts_orig_volume, ts_audio_volume, ts_match_title,
            auto_start, broadcast_mode, cinema_cycle_json, coming_next_overlay_json, subtitle_config_json, created_at, updated_at
          ) VALUES (${Array(65).fill('?').join(',')})
        `).run(
          cid,
          'XCINEMA PREMIERE',
          'xcinema-premiere',
          'playout',
          'movies',
          'pkg-movies',
          'قناة سينمائية تجريبية متكاملة بدورة بث 12 مرحلة تلقائية',
          'عروض أولى حصرية',
          'xiptv.xcinema-premiere',
          '1280x720',
          25,
          '3000k',
          '128k',
          'h264',
          'aac',
          'balanced',
          'cpu_ultrafast',
          0,
          'loop',
          0,
          '',
          0,
          crypto.randomBytes(8).toString('hex'),
          'primary-node',
          defaultLogo,
          'top-right',
          -1,
          -1,
          86,
          0.95,
          22,
          0,
          '',
          '#1A0408',
          '#FFFFFF',
          90,
          0,
          0,
          0,
          '',
          0,
          'remaining',
          0,
          'bottom-left',
          'pill',
          '#09090B',
          '#EF4444',
          'القادم بعد',
          0,
          '',
          1,
          '',
          '',
          0,
          0,
          0.2,
          1.0,
          '',
          0,
          'hybrid',
          JSON.stringify({ ...DEFAULT_CINEMA_CYCLE, scheduleTitle: 'TONIGHT ON XCINEMA PREMIERE' }),
          JSON.stringify({ ...DEFAULT_COMING_NEXT_OVERLAY, showBeforeEndSec: 12, durationSec: 7 }),
          JSON.stringify(DEFAULT_SUBTITLE_CONFIG),
          now,
          now
        );
        chRow = { id: cid };
      }

      const channel = getChannelById(chRow.id)!;
      db.prepare('DELETE FROM schedule_items WHERE channel_id = ?').run(channel.id);
      const insSched = db.prepare(
        'INSERT INTO schedule_items (id, channel_id, media_id, position, scheduled_time, day_of_week, timezone, enabled, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?)'
      );
      let cursor = Date.now();
      mediaIds.forEach((mid, idx) => {
        insSched.run(uuidv4(), channel.id, mid, idx, formatShowtime(new Date(cursor), 'Africa/Cairo'), 'daily', 'Africa/Cairo', now);
        cursor += 60000;
      });

      const sched = getChannelSchedule(channel.id);
      const pack = await preRenderChannelCinemaPack(channel, sched);

      logAudit(req.auth!.username, 'CREATE_DEMO_CINEMA', channel.name, `Assets: ${pack.rendered.length}`, req.ip || '');
      res.json({
        ok: true,
        channel,
        movieCount: mediaIds.length,
        renderedAssets: pack.rendered,
        errors: pack.errors,
        hlsUrl: `/live/${channel.slug}/index.m3u8`,
        epgUrl: '/epg.xml'
      });
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  });

  // 10. Auto-Poster Enricher for Entire Library (Zero-Key IMDb / TMDB official HD posters!)
  router.post('/enrich-posters', requireRole('admin', 'operator'), async (_req, res) => {
    const all = listMedia().filter((m) => m.type === 'movie' || m.type === 'series');
    let updated = 0;
    const failed: string[] = [];

    for (const m of all) {
      if (m.poster_url && /^https?:\/\//i.test(m.poster_url)) continue;
      const query = (m.title_en || m.title || '')
        .replace(/\[[^\]]*\]|\([^)]*\)/g, ' ')
        .replace(/\b(1080p|720p|480p|2160p|4k|web-?dl|webrip|bluray|bdrip|hdrip|x264|x265|hevc|aac|dts|ac3|h264|h265|proper|repack)\b.*/gi, '')
        .replace(/[._-]+/g, ' ')
        .trim();
      if (!query || query.length < 2) continue;
      try {
        const results = await searchTmdb(query, m.type === 'series' ? 'tv' : 'movie');
        const best = results.find((r) => r.poster_url) || results[0];
        if (best) {
          db.prepare(
            "UPDATE media_items SET title = ?, poster_url = COALESCE(NULLIF(?, ''), poster_url), year = CASE WHEN year = '' THEN ? ELSE year END, description = CASE WHEN description = '' THEN ? ELSE description END WHERE id = ?"
          ).run(best.title || m.title, best.poster_url || '', best.year || '', best.description || '', m.id);
          updated++;
        }
      } catch {
        failed.push(m.title);
      }
    }

    res.json({ ok: true, updated, scanned: all.length, failedCount: failed.length });
  });

  // 11. Real Plex / Jellyfin / Emby Direct Media Server Importer
  router.post('/import-media-server', requireRole('admin', 'operator'), async (req, res) => {
    const provider = String(req.body?.provider || 'jellyfin').toLowerCase();
    const serverUrl = String(req.body?.serverUrl || '').trim().replace(/\/+$/, '');
    const apiToken = String(req.body?.apiToken || '').trim();
    const limit = Math.max(1, Math.min(200, Number(req.body?.limit || 50)));

    if (!/^https?:\/\//i.test(serverUrl) || !apiToken) {
      return res.status(400).json({ error: 'يرجى إدخال رابط السيرفر (http/https) و الـ API Token' });
    }

    const now = new Date().toISOString();
    const ins = db.prepare(`
      INSERT INTO media_items (id, title, type, source_type, source_path, duration, width, height, codec, size_bytes, thumbnail, poster_url, year, description, category, created_at)
      VALUES (?, ?, ?, 'url', ?, ?, 1920, 1080, 'h264', 0, '', ?, ?, ?, ?, ?)
    `);

    let imported = 0;
    let skipped = 0;

    try {
      if (provider === 'jellyfin' || provider === 'emby') {
        const url = `${serverUrl}/Items?Recursive=true&IncludeItemTypes=Movie,Episode&Fields=Overview,RunTimeTicks,ProductionYear,Genres&Limit=${limit}&api_key=${encodeURIComponent(apiToken)}`;
        const r = await fetch(url, { signal: AbortSignal.timeout(10000) });
        if (!r.ok) throw new Error(`فشل الاتصال بسيرفر ${provider.toUpperCase()} (${r.status})`);
        const data = (await r.json()) as { Items?: Record<string, unknown>[] };
        for (const item of data.Items || []) {
          const itemId = String(item.Id || '');
          if (!itemId) continue;
          const streamUrl = `${serverUrl}/Videos/${itemId}/stream.mp4?static=true&api_key=${encodeURIComponent(apiToken)}`;
          if (db.prepare('SELECT id FROM media_items WHERE source_path = ?').get(streamUrl)) {
            skipped++;
            continue;
          }
          const poster = `${serverUrl}/Items/${itemId}/Images/Primary?maxWidth=600&api_key=${encodeURIComponent(apiToken)}`;
          const durSec = Math.round(Number(item.RunTimeTicks || 54000000000) / 10000000);
          const genres = Array.isArray(item.Genres) ? (item.Genres as string[]).join(' • ') : provider.toUpperCase();
          ins.run(
            uuidv4(),
            String(item.Name || 'Media Item'),
            item.Type === 'Episode' ? 'series' : 'movie',
            streamUrl,
            durSec > 0 ? durSec : 5400,
            poster,
            String(item.ProductionYear || ''),
            String(item.Overview || ''),
            genres || provider.toUpperCase(),
            now
          );
          imported++;
        }
      } else if (provider === 'plex') {
        const url = `${serverUrl}/library/all?X-Plex-Token=${encodeURIComponent(apiToken)}`;
        const r = await fetch(url, {
          headers: { Accept: 'application/json' },
          signal: AbortSignal.timeout(10000)
        });
        if (!r.ok) throw new Error(`فشل الاتصال بسيرفر Plex (${r.status})`);
        const data = (await r.json()) as { MediaContainer?: { Metadata?: Record<string, unknown>[] } };
        for (const item of (data.MediaContainer?.Metadata || []).slice(0, limit)) {
          const mediaArr = (item.Media as { Part?: { key?: string }[] }[] | undefined) || [];
          const partKey = mediaArr[0]?.Part?.[0]?.key;
          if (!partKey) continue;
          const streamUrl = `${serverUrl}${partKey}?X-Plex-Token=${encodeURIComponent(apiToken)}`;
          if (db.prepare('SELECT id FROM media_items WHERE source_path = ?').get(streamUrl)) {
            skipped++;
            continue;
          }
          const thumb = item.thumb ? `${serverUrl}${String(item.thumb)}?X-Plex-Token=${encodeURIComponent(apiToken)}` : '';
          const durSec = Math.round(Number(item.duration || 5400000) / 1000);
          ins.run(
            uuidv4(),
            String(item.title || 'Plex Movie'),
            item.type === 'episode' ? 'series' : 'movie',
            streamUrl,
            durSec > 0 ? durSec : 5400,
            thumb,
            String(item.year || ''),
            String(item.summary || ''),
            'Plex Library',
            now
          );
          imported++;
        }
      } else {
        return res.status(400).json({ error: 'المزود غير مدعوم (اختر jellyfin أو emby أو plex)' });
      }

      logAudit(req.auth!.username, 'IMPORT_MEDIA_SERVER', provider, `Imported ${imported}`, req.ip || '');
      res.json({ ok: true, provider, imported, skipped });
    } catch (err) {
      res.status(502).json({ error: (err as Error).message });
    }
  });

  // 12. Real Broadcast Timeline Calculator (Exact Cairo/Riyadh/UTC Start & End Times + Conflict/Gap Status)
  router.get('/channels/:id/timeline', (req, res) => {
    const ch = getChannelById(String(req.params.id));
    if (!ch) return res.status(404).json({ error: 'القناة غير موجودة' });
    const timezone = String(req.query.timezone || parseCinemaCycle(ch).timezone || 'Africa/Cairo');
    const cycle = parseCinemaCycle(ch);
    const intermissionSec = cycle.enabled
      ? cycle.stages.filter((s) => s.enabled).reduce((acc, s) => acc + (s.durationSec || 5), 0)
      : 0;
    const sched = getChannelSchedule(ch.id).filter((s) => s.enabled === 1 && s.media);

    let cursorMs = Date.now();
    const slots = sched.map((item, idx) => {
      const m = item.media!;
      const durSec = Math.max(15, Math.round(m.duration || 5400));
      const startMs = cursorMs;
      const endMs = startMs + durSec * 1000;
      cursorMs = endMs + intermissionSec * 1000;
      return {
        scheduleId: item.id,
        position: idx,
        mediaId: m.id,
        title: m.title,
        year: m.year,
        category: m.category,
        poster: m.poster_url || m.thumbnail,
        durationSec: durSec,
        intermissionSec,
        startTime: formatShowtime(new Date(startMs), timezone),
        endTime: formatShowtime(new Date(endMs), timezone)
      };
    });

    res.json({
      channelId: ch.id,
      channelName: ch.name,
      timezone,
      intermissionSec,
      totalSlots: slots.length,
      totalMinutes: Math.round(slots.reduce((a, s) => a + s.durationSec + s.intermissionSec, 0) / 60),
      gapsDetected: slots.length === 0 ? 1 : 0,
      slots
    });
  });

  // 13. 1-Click Folder-to-Channel Wizard (Reads Movies + Logo + Fixed Ads from ONE folder and builds the full channel!)
  router.post('/channel-from-folder', requireRole('admin', 'operator'), async (req, res) => {
    const folderPath = String(req.body?.folderPath || '').trim();
    const customName = String(req.body?.channelName || '').trim();
    const logoAnimation = ['none', 'spin3d', 'rotate', 'sway'].includes(req.body?.logoAnimation)
      ? req.body.logoAnimation
      : 'spin3d';
    const adEveryN = Math.max(1, Math.min(10, Number(req.body?.adEveryN || 1)));
    const fetchPosters = req.body?.fetchPosters !== false;

    if (!folderPath || !fs.existsSync(folderPath) || !fs.statSync(folderPath).isDirectory()) {
      return res.status(400).json({ error: 'مسار الفولدر غير موجود على الجهاز — تأكد من المسار مثل D:\\XCINEMA1' });
    }

    const videoExts = new Set(['.mp4', '.mkv', '.mov', '.ts', '.webm', '.avi', '.m4v']);
    const logoExts = new Set(['.png', '.gif', '.webp', '.jpg', '.jpeg']);
    const adRegex = /(^|[\s_\-.])(ad|ads|promo|bumper|ident|intro|outro|اعلان|إعلان|فاصل)/i;

    const movieFiles: string[] = [];
    const adFiles: string[] = [];
    let foundLogoPath = '';

    const scanDir = (dir: string, forceAd = false) => {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) {
          const lowerDir = entry.name.toLowerCase();
          const isAdsSub = /(ad|ads|promo|bumper|ident|اعلان|إعلان|فواصل)/i.test(lowerDir);
          scanDir(full, forceAd || isAdsSub);
        } else if (entry.isFile()) {
          const ext = path.extname(entry.name).toLowerCase();
          const isNamedLogo = /logo|لوجو|شعار/i.test(entry.name);
          if (logoExts.has(ext) || (isNamedLogo && (ext === '.webm' || ext === '.mov'))) {
            if (isNamedLogo || !foundLogoPath) {
              foundLogoPath = full;
            }
          } else if (videoExts.has(ext)) {
            if (forceAd || adRegex.test(entry.name)) {
              adFiles.push(full);
            } else {
              movieFiles.push(full);
            }
          }
        }
      }
    };

    scanDir(folderPath, false);

    if (movieFiles.length === 0 && adFiles.length === 0) {
      return res.status(400).json({ error: 'الفولدر لا يحتوي على أي ملفات فيديو (.mp4 / .mkv / .ts ...)' });
    }

    const channelName = customName || path.basename(folderPath) || 'XCINEMA CHANNEL';
    let slug = channelName
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '');
    if (!slug) slug = `xcinema-${uuidv4().slice(0, 6)}`;
    if (db.prepare('SELECT id FROM channels WHERE slug = ?').get(slug)) {
      slug = `${slug}-${uuidv4().slice(0, 4)}`;
    }

    // Copy logo into storage/uploads/logos/ if found in folder (else fallback to official XIPTV logo)
    let publicLogoPath = fs.existsSync(path.join(UPLOADS_LOGOS_DIR, 'xiptv-server-logo.png'))
      ? '/uploads/logos/xiptv-server-logo.png'
      : '';
    if (foundLogoPath && fs.existsSync(foundLogoPath)) {
      const ext = path.extname(foundLogoPath).toLowerCase() || '.png';
      const destName = `folder-logo-${Date.now()}-${uuidv4().slice(0, 5)}${ext}`;
      fs.copyFileSync(foundLogoPath, path.join(UPLOADS_LOGOS_DIR, destName));
      publicLogoPath = `/uploads/logos/${destName}`;
    }

    const now = new Date().toISOString();
    const ensureMedia = async (filePath: string, type: 'movie' | 'ad'): Promise<string> => {
      const existing = db.prepare('SELECT id FROM media_items WHERE source_path = ?').get(filePath) as
        | { id: string }
        | undefined;
      if (existing) return existing.id;

      const probe = await probeMedia(filePath);
      const thumb = await generateThumbnail(filePath);
      const rawName = path.parse(filePath).name;
      const cleanQuery = rawName
        .replace(/\[[^\]]*\]|\([^)]*\)/g, ' ')
        .replace(/\b(1080p|720p|480p|2160p|4k|web-?dl|webrip|bluray|bdrip|hdrip|x264|x265|hevc|aac|dts|ac3|h264|h265|proper|repack)\b.*/gi, '')
        .replace(/[._-]+/g, ' ')
        .trim();
      let title = cleanQuery || rawName;
      let posterUrl = thumb;
      let year = '';
      let desc = '';

      if (type === 'movie' && fetchPosters && cleanQuery.length >= 2) {
        try {
          const resT = await searchTmdb(cleanQuery, 'movie');
          const best = resT.find((r) => r.poster_url) || resT[0];
          if (best) {
            // Use the official movie title from TMDB/IMDb (not the messy filename!)
            if (best.title) title = best.title;
            if (best.poster_url) posterUrl = best.poster_url;
            year = best.year || '';
            desc = best.description || '';
          }
        } catch {
          // non-fatal
        }
      }

      const mid = uuidv4();
      db.prepare(`
        INSERT INTO media_items (id, title, type, source_type, source_path, duration, width, height, codec, size_bytes, thumbnail, poster_url, year, description, category, created_at)
        VALUES (?, ?, ?, 'local', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        mid,
        title,
        type,
        filePath,
        probe.duration || (type === 'ad' ? 15 : 3600),
        probe.width || 1280,
        probe.height || 720,
        probe.codec || 'h264',
        probe.sizeBytes || 0,
        thumb,
        posterUrl,
        year,
        desc,
        channelName,
        now
      );
      return mid;
    };

    const movieIds: string[] = [];
    for (const f of movieFiles) movieIds.push(await ensureMedia(f, 'movie'));
    const adIds: string[] = [];
    for (const f of adFiles) adIds.push(await ensureMedia(f, 'ad'));

    // Create the channel with full user control afterwards!
    const cid = uuidv4();
    const cycle = {
      ...DEFAULT_CINEMA_CYCLE,
      // If user supplied fixed ads in the folder, disable extra auto-generated intermission stages by default so their fixed ads play cleanly (user can toggle anything anytime!)
      enabled: adIds.length === 0,
      scheduleTitle: `TONIGHT ON ${channelName.toUpperCase()}`
    };

    db.prepare(`
      INSERT INTO channels (
        id, name, slug, mode, channel_type, package_id, description, category, epg_id,
        resolution, fps, video_bitrate, audio_bitrate, video_codec, audio_codec, quality_preset,
        hw_accel, cpu_threads, playback_mode, is_saved_channel, backup_source_url,
        stream_token_required, stream_token, node_id,
        logo_path, logo_position, logo_x, logo_y, logo_scale, logo_opacity, logo_margin, logo_animation,
        ticker_enabled, ticker_text, ticker_bg_color, ticker_text_color, ticker_speed,
        overlay_show_now, overlay_show_next, overlay_show_live, overlay_watermark,
        timer_enabled, timer_mode, timer_show_last_mins, timer_position, timer_style, timer_bg_color, timer_text_color, timer_label,
        rtmp_enabled, rtmp_url, ad_interval,
        ts_video_url, ts_audio_url, ts_audio_delay_ms, ts_keep_orig_audio, ts_orig_volume, ts_audio_volume, ts_match_title,
        auto_start, broadcast_mode, cinema_cycle_json, coming_next_overlay_json, subtitle_config_json, created_at, updated_at
      ) VALUES (${Array(66).fill('?').join(',')})
    `).run(
      cid,
      channelName,
      slug,
      'playout',
      'movies',
      'pkg-movies',
      `قناة مُنشأة تلقائياً من الفولدر: ${folderPath}`,
      channelName,
      `xiptv.${slug}`,
      '1280x720',
      25,
      '3000k',
      '128k',
      'h264',
      'aac',
      'balanced',
      'cpu_ultrafast',
      0,
      'loop',
      0,
      '',
      0,
      crypto.randomBytes(8).toString('hex'),
      'primary-node',
      publicLogoPath,
      'top-right',
      -1,
      -1,
      92,
      0.95,
      22,
      logoAnimation,
      0,
      '',
      '#1A0408',
      '#FFFFFF',
      90,
      0,
      0,
      0,
      '',
      0,
      'remaining',
      0,
      'bottom-left',
      'pill',
      '#09090B',
      '#EF4444',
      'القادم بعد',
      0,
      '',
      adEveryN,
      '',
      '',
      0,
      0,
      0.2,
      1.0,
      '',
      0,
      'hybrid',
      JSON.stringify(cycle),
      JSON.stringify(DEFAULT_COMING_NEXT_OVERLAY),
      JSON.stringify(DEFAULT_SUBTITLE_CONFIG),
      now,
      now
    );

    // Build interleaved schedule: Movie(s) -> Fixed Ad(s) -> Movie(s) -> Fixed Ad(s)...
    const insSched = db.prepare(
      'INSERT INTO schedule_items (id, channel_id, media_id, position, scheduled_time, day_of_week, timezone, enabled, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?)'
    );
    let pos = 0;
    let adCursor = 0;
    const baseList = movieIds.length > 0 ? movieIds : adIds;
    for (let i = 0; i < baseList.length; i++) {
      insSched.run(uuidv4(), cid, baseList[i], pos++, '', 'daily', 'Africa/Cairo', now);
      if (movieIds.length > 0 && adIds.length > 0 && (i + 1) % adEveryN === 0) {
        insSched.run(uuidv4(), cid, adIds[adCursor % adIds.length], pos++, '', 'daily', 'Africa/Cairo', now);
        adCursor++;
      }
    }

    const createdChannel = getChannelById(cid);
    logAudit(req.auth!.username, 'CHANNEL_FROM_FOLDER', channelName, `Movies:${movieIds.length} Ads:${adIds.length}`, req.ip || '');
    res.status(201).json({
      ok: true,
      channel: createdChannel,
      moviesCount: movieIds.length,
      adsCount: adIds.length,
      logoDetected: Boolean(foundLogoPath),
      hlsUrl: `/live/${slug}/index.m3u8`
    });
  });

  // 14. Create Custom Channel Inside Any Package (e.g. Package "XTV PURE" -> "XTV PURE AFLAM", "XTV PURE MOVIES", etc.)
  router.post('/packages/:packageId/channels', requireRole('admin', 'operator'), (req, res) => {
    const packageId = String(req.params.packageId);
    const pkg = db.prepare('SELECT * FROM packages WHERE id = ?').get(packageId) as { id: string; name: string } | undefined;
    if (!pkg) return res.status(404).json({ error: 'الباقة غير موجودة' });

    const suffix = String(req.body?.suffix || '').trim();
    const rawName = String(req.body?.name || '').trim();
    const channelName = rawName || (suffix ? `${pkg.name} ${suffix}` : `${pkg.name} 1`);
    let slug = channelName
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '');
    if (!slug) slug = `ch-${uuidv4().slice(0, 6)}`;
    if (db.prepare('SELECT id FROM channels WHERE slug = ?').get(slug)) {
      slug = `${slug}-${uuidv4().slice(0, 4)}`;
    }

    const cid = uuidv4();
    const now = new Date().toISOString();
    const defaultLogo = fs.existsSync(path.join(UPLOADS_LOGOS_DIR, 'xiptv-server-logo.png'))
      ? '/uploads/logos/xiptv-server-logo.png'
      : '';
    const cycle = {
      ...DEFAULT_CINEMA_CYCLE,
      scheduleTitle: `TONIGHT ON ${channelName.toUpperCase()}`
    };

    db.prepare(`
      INSERT INTO channels (
        id, name, slug, mode, channel_type, package_id, description, category, epg_id,
        resolution, fps, video_bitrate, audio_bitrate, video_codec, audio_codec, quality_preset,
        hw_accel, cpu_threads, playback_mode, is_saved_channel, backup_source_url,
        stream_token_required, stream_token, node_id,
        logo_path, logo_position, logo_x, logo_y, logo_scale, logo_opacity, logo_margin, logo_animation,
        ticker_enabled, ticker_text, ticker_bg_color, ticker_text_color, ticker_speed,
        overlay_show_now, overlay_show_next, overlay_show_live, overlay_watermark,
        timer_enabled, timer_mode, timer_show_last_mins, timer_position, timer_style, timer_bg_color, timer_text_color, timer_label,
        rtmp_enabled, rtmp_url, ad_interval,
        ts_video_url, ts_audio_url, ts_audio_delay_ms, ts_keep_orig_audio, ts_orig_volume, ts_audio_volume, ts_match_title,
        auto_start, broadcast_mode, cinema_cycle_json, coming_next_overlay_json, subtitle_config_json, created_at, updated_at
      ) VALUES (${Array(66).fill('?').join(',')})
    `).run(
      cid,
      channelName,
      slug,
      'playout',
      /series|مسلسلات/i.test(channelName) ? 'series' : 'movies',
      pkg.id,
      `قناة ضمن باقة ${pkg.name}`,
      pkg.name,
      `xiptv.${slug}`,
      '1280x720',
      25,
      '3000k',
      '128k',
      'h264',
      'aac',
      'balanced',
      'cpu_ultrafast',
      0,
      'loop',
      0,
      '',
      0,
      crypto.randomBytes(8).toString('hex'),
      'primary-node',
      defaultLogo,
      'top-right',
      -1,
      -1,
      92,
      0.95,
      22,
      'spin3d',
      0,
      '',
      '#1A0408',
      '#FFFFFF',
      90,
      0,
      0,
      0,
      '',
      0,
      'remaining',
      0,
      'bottom-left',
      'pill',
      '#09090B',
      '#EF4444',
      'القادم بعد',
      0,
      '',
      1,
      '',
      '',
      0,
      0,
      0.2,
      1.0,
      '',
      0,
      'hybrid',
      JSON.stringify(cycle),
      JSON.stringify(DEFAULT_COMING_NEXT_OVERLAY),
      JSON.stringify(DEFAULT_SUBTITLE_CONFIG),
      now,
      now
    );

    logAudit(req.auth!.username, 'CREATE_PACKAGE_CHANNEL', channelName, pkg.name, req.ip || '');
    res.status(201).json({ ok: true, channel: getChannelById(cid) });
  });

  // 15. Remote Ubuntu SSH / SSHFS Zero-Disk Storage Servers
  router.get('/remote-storage', async (_req, res) => {
    const rows = listRemoteStorages();
    const enriched = await Promise.all(
      rows.map(async (r) => {
        if (process.platform === 'linux') {
          const liveMounted = await isMounted(r.mount_path);
          if (liveMounted && r.status !== 'mounted') {
            db.prepare("UPDATE remote_storages SET status = 'mounted', last_error = '' WHERE id = ?").run(r.id);
            return { ...r, status: 'mounted' as const };
          }
          if (!liveMounted && r.status === 'mounted') {
            db.prepare("UPDATE remote_storages SET status = 'unmounted' WHERE id = ?").run(r.id);
            return { ...r, status: 'unmounted' as const };
          }
        }
        return r;
      })
    );
    res.json(enriched);
  });

  router.post('/remote-storage', requireRole('admin', 'operator'), async (req, res) => {
    const b = req.body || {};
    const name = String(b.name || '').trim();
    const host = String(b.host || '').trim();
    const port = Number(b.port || 22);
    const username = String(b.username || 'root').trim();
    const authType = b.auth_type === 'key' ? 'key' : 'password';
    const secret = String(b.secret || '');
    const remotePath = String(b.remote_path || '/').trim();
    const autoMount = b.auto_mount !== false ? 1 : 0;

    if (!name) return res.status(400).json({ error: 'اسم سيرفر التخزين مطلوب' });
    const vErr = validateSshParams({ host, port, username, remote_path: remotePath });
    if (vErr) return res.status(400).json({ error: vErr });
    if (!secret) return res.status(400).json({ error: 'كلمة مرور SSH أو المفتاح السري مطلوب' });

    const id = uuidv4();
    const safeSlug = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || id.slice(0, 6);
    const mountPath = path.join(REMOTE_MOUNTS_DIR, `${safeSlug}-${id.slice(0, 5)}`);
    fs.mkdirSync(mountPath, { recursive: true });

    db.prepare(`
      INSERT INTO remote_storages (id, name, host, port, username, auth_type, secret_enc, remote_path, mount_path, status, last_error, auto_mount, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'unmounted', '', ?, ?)
    `).run(id, name, host, port, username, authType, encryptSecret(secret), remotePath, mountPath, autoMount, new Date().toISOString());

    logAudit(req.auth!.username, 'ADD_REMOTE_SSH', name, `${username}@${host}:${remotePath}`, req.ip || '');

    let mountResult = null;
    if (b.mountNow !== false) {
      mountResult = await mountRemoteStorage(id);
    }
    res.status(201).json({
      ok: true,
      storage: listRemoteStorages().find((x) => x.id === id),
      mountResult
    });
  });

  router.post('/remote-storage/:id/mount', requireRole('admin', 'operator'), async (req, res) => {
    try {
      const result = await mountRemoteStorage(String(req.params.id));
      res.json(result);
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  router.post('/remote-storage/:id/unmount', requireRole('admin', 'operator'), async (req, res) => {
    try {
      const result = await unmountRemoteStorage(String(req.params.id));
      res.json(result);
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  router.get('/remote-storage/:id/browse', (req, res) => {
    try {
      const sub = String(req.query.sub || '');
      const result = browseMountedStorage(String(req.params.id), sub);
      res.json(result);
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  router.delete('/remote-storage/:id', requireRole('admin', 'operator'), async (req, res) => {
    const id = String(req.params.id);
    const rec = getRemoteStorageById(id);
    if (rec) {
      await unmountRemoteStorage(id).catch(() => {});
      db.prepare('DELETE FROM remote_storages WHERE id = ?').run(id);
      logAudit(req.auth!.username, 'DELETE_REMOTE_SSH', rec.name, rec.host, req.ip || '');
    }
    res.json({ ok: true });
  });

  return router;
}
