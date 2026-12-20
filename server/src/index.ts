import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import cors from 'cors';
import express from 'express';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import multer from 'multer';
import { v4 as uuidv4 } from 'uuid';
import { WebSocketServer } from 'ws';
import { analyzeAutoSync } from './autoSync.js';
import { createCinemaRouter } from './cinemaRoutes.js';
import {
  clearMediaFilter,
  clearOutputFolderFiles,
  detectAiEngineStatus,
  ensureContentFilterTable,
  exportCleanMovieCopy,
  getFolderFilterJobStatus,
  listFolderVideosOnly,
  listMediaWithFilters,
  parseManualTimestamps,
  resetAiEngineCache,
  resetFolderFilterJobState,
  saveMediaFilterRanges,
  scanMediaFast,
  setGeminiFilterApiKey,
  setGroqFilterApiKey,
  startFolderFilterJob,
  stopFolderFilterJob,
  testGeminiApiKeyLive,
  testGroqApiKeyLive,
  type CutRange
} from './contentFilter.js';
import { autoMountAllOnBoot } from './remoteStorage.js';
import { detectChannelWatermark } from './logoDetector.js';
import {
  createChannelBackup,
  createFullBackup,
  listBackupFiles,
  restoreBackupPayload
} from './backup.js';
import {
  db,
  getChannelById,
  getChannelBySlug,
  getChannelSchedule,
  getMediaById,
  getPackageBySlug,
  getSetting,
  listAlerts,
  listApiKeys,
  listAuditLogs,
  listChannels,
  listMedia,
  listNodes,
  listOverlayTemplates,
  listPackages,
  listUsers,
  setSetting
} from './db.js';
import { generateM3U, generateXMLTV } from './epgGenerator.js';
import { collectHardwareTelemetry } from './hardwareDetect.js';
import {
  FFMPEG_BIN,
  checkFfmpegAvailable,
  generateSampleBroadcastKit,
  generateThumbnail,
  probeMedia
} from './mediaProbe.js';
import { emitAlert } from './notifications.js';
import {
  BACKUPS_DIR,
  CINEMA_CACHE_DIR,
  HLS_DIR,
  ROOT_DIR,
  STORAGE_DIR,
  UPLOADS_LOGOS_DIR,
  UPLOADS_MEDIA_DIR,
  ensureStorageDirs
} from './paths.js';
import { playoutManager } from './playoutEngine.js';
import { ensureMultiViewTable, getMultiViewById, listMultiViews, multiviewEngine } from './multiviewEngine.js';
import { ensureXSportLogos } from './xsportLogos.js';
import { preprocessEngine } from './preprocessEngine.js';
import { recoveryEngine } from './recoveryEngine.js';
import {
  authenticateRequest,
  findUserByUsername,
  hashApiKey,
  hashPassword,
  ipWhitelistMiddleware,
  isSafeMediaInput,
  logAudit,
  rateLimitMiddleware,
  requireRole,
  signSessionToken,
  verifyPassword,
  verifyTotp
} from './security.js';
import { bulkImportList, detectDuplicates, searchTmdb, validateMediaSource } from './tmdb.js';

ensureStorageDirs();
ensureMultiViewTable();
ensureContentFilterTable();
ensureXSportLogos().catch(() => {});

const app = express();
const PORT = Number(process.env.PORT || 8444);

app.use(cors());
app.use(express.json({ limit: '30mb' }));
app.use(ipWhitelistMiddleware);

// Security Headers
app.use((_req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'SAMEORIGIN');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  next();
});

// Helper for stream token check + viewer tracking
function streamAccessMiddleware(req: express.Request, res: express.Response, next: express.NextFunction) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  const parts = req.path.split('/').filter(Boolean);
  const slug = (parts[0] || '').replace(/\.ts$/i, '');
  if (slug) {
    const ch = getChannelBySlug(slug);
    if (ch && ch.stream_token_required === 1 && ch.stream_token) {
      const provided = String(req.query.token || '');
      if (provided !== ch.stream_token) {
        return res.status(403).send('Invalid Stream Token');
      }
    }
    const clientIp = req.ip || req.socket.remoteAddress || 'viewer';
    playoutManager.recordViewerBySlug(slug, clientIp);
  }

  if (req.path.endsWith('.m3u8')) {
    res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
    res.setHeader('Content-Type', 'application/vnd.apple.mpegurl');
  } else if (req.path.endsWith('.ts')) {
    res.setHeader('Cache-Control', 'public, max-age=10');
    res.setHeader('Content-Type', 'video/mp2t');
  }
  next();
}

// Live MPEG-TS continuous stream output: /live/:slug.ts
app.get('/live/:slug.ts', (req, res) => {
  const slug = String(req.params.slug || '');
  const ch = getChannelBySlug(slug);
  const mv = listMultiViews().find((m) => m.slug === slug);
  if (!ch && !mv) return res.status(404).send('Channel not found');
  if (ch && ch.stream_token_required === 1 && ch.stream_token && req.query.token !== ch.stream_token) {
    return res.status(403).send('Invalid Stream Token');
  }

  const vsourcePath = path.join(HLS_DIR, slug, 'vsource_prog.m3u8');
  const m3u8Path = fs.existsSync(vsourcePath) ? vsourcePath : path.join(HLS_DIR, slug, 'index.m3u8');
  if (!fs.existsSync(m3u8Path)) {
    return res.status(503).send('Channel is currently offline');
  }

  playoutManager.recordViewerBySlug(slug, req.ip || 'ts-viewer');
  res.setHeader('Content-Type', 'video/mp2t');
  res.setHeader('Cache-Control', 'no-cache');

  // Use -re with -live_start_index -3 (18s safe cushion behind live edge) so MPEG-TS streams at steady 1.0x real-time without burst-stall stuttering in VLC/IPTV!
  const remux = spawn(
    FFMPEG_BIN,
    [
      '-hide_banner',
      '-loglevel',
      'error',
      '-re',
      '-live_start_index',
      '-3',
      '-i',
      m3u8Path,
      '-map',
      '0:v:0',
      '-map',
      '0:a:0?',
      '-c',
      'copy',
      '-f',
      'mpegts',
      'pipe:1'
    ],
    { stdio: ['ignore', 'pipe', 'ignore'] }
  );

  remux.stdout.pipe(res);
  req.on('close', () => {
    try {
      remux.kill('SIGTERM');
    } catch {
      // ignore
    }
  });
});

// Stable HLS output paths (both /live/:slug/index.m3u8 and /hls/:slug/index.m3u8)
// Disable ETag & Last-Modified so VLC NEVER gets 304 Not Modified on live .m3u8 playlists!
app.use('/live', streamAccessMiddleware, express.static(HLS_DIR, { etag: false, lastModified: false }));
app.use('/hls', streamAccessMiddleware, express.static(HLS_DIR, { etag: false, lastModified: false }));
app.use('/uploads', express.static(path.join(STORAGE_DIR, 'uploads')));
app.use('/cinema-cache', express.static(CINEMA_CACHE_DIR));

const mediaStorage = multer.diskStorage({
  destination: (_req, _file, cb) => cb(null, UPLOADS_MEDIA_DIR),
  filename: (_req, file, cb) => {
    const ext = path.extname(file.originalname) || '.mp4';
    cb(null, `${Date.now()}-${uuidv4().slice(0, 8)}${ext}`);
  }
});
const uploadMedia = multer({ storage: mediaStorage, limits: { fileSize: 8 * 1024 * 1024 * 1024 } });

const logoStorage = multer.diskStorage({
  destination: (_req, _file, cb) => cb(null, UPLOADS_LOGOS_DIR),
  filename: (_req, file, cb) => {
    const ext = path.extname(file.originalname) || '.png';
    cb(null, `logo-${Date.now()}-${uuidv4().slice(0, 6)}${ext}`);
  }
});
const uploadLogo = multer({ storage: logoStorage, limits: { fileSize: 20 * 1024 * 1024 } });

function getPublicBaseUrl(req: express.Request): string {
  if (process.env.PUBLIC_URL) return process.env.PUBLIC_URL.replace(/\/+$/, '');
  const proto = (req.headers['x-forwarded-proto'] as string) || req.protocol || 'http';
  const host = (req.headers['x-forwarded-host'] as string) || req.get('host') || `localhost:${PORT}`;
  return `${proto}://${host}`;
}

function slugify(input: string): string {
  const ascii = input
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return ascii || `ch-${uuidv4().slice(0, 6)}`;
}

// ============================================================
// PUBLIC IPTV ENDPOINTS (M3U, PACKAGE M3U, XMLTV EPG)
// ============================================================

app.get('/playlist.m3u', (req, res) => {
  const content = generateM3U(getPublicBaseUrl(req));
  res.setHeader('Content-Type', 'audio/x-mpegurl; charset=utf-8');
  res.setHeader('Content-Disposition', 'inline; filename="xiptv-playlist.m3u"');
  res.send(content);
});

app.get('/packages/:slug/playlist.m3u', (req, res) => {
  const pkg = getPackageBySlug(String(req.params.slug));
  if (!pkg) return res.status(404).send('Package not found');
  const content = generateM3U(getPublicBaseUrl(req), pkg.id);
  res.setHeader('Content-Type', 'audio/x-mpegurl; charset=utf-8');
  res.setHeader('Content-Disposition', `inline; filename="${pkg.slug}.m3u"`);
  res.send(content);
});

app.get('/epg.xml', (req, res) => {
  const content = generateXMLTV(getPublicBaseUrl(req));
  res.setHeader('Content-Type', 'application/xml; charset=utf-8');
  res.send(content);
});

// ============================================================
// AUTHENTICATION ENDPOINTS (PUBLIC LOGIN)
// ============================================================

app.use('/api', rateLimitMiddleware(300));

app.post('/api/auth/login', (req, res) => {
  const username = String(req.body?.username || '').trim();
  const password = String(req.body?.password || '');
  const totp = String(req.body?.totp || '');

  const user = findUserByUsername(username);
  if (!user || !verifyPassword(password, user.password_hash)) {
    return res.status(401).json({ error: 'اسم المستخدم أو كلمة المرور غير صحيحة' });
  }
  if (user.totp_enabled === 1 && !verifyTotp(user.totp_secret, totp)) {
    return res.status(401).json({ error: 'رمز التحقق الثنائي (2FA) غير صحيح' });
  }

  const token = signSessionToken({ userId: user.id, username: user.username, role: user.role });
  logAudit(user.username, 'LOGIN', 'auth', 'تسجيل دخول ناجح', req.ip || '');
  res.json({
    token,
    user: { id: user.id, username: user.username, role: user.role, totp_enabled: user.totp_enabled }
  });
});

// Protect all other /api routes
app.use('/api', authenticateRequest);
app.use('/api/cinema', createCinemaRouter());

app.get('/api/auth/me', (req, res) => {
  res.json({ user: req.auth });
});

app.get('/api/auth/users', requireRole('admin'), (_req, res) => {
  res.json(listUsers());
});

app.post('/api/auth/users', requireRole('admin'), (req, res) => {
  const username = String(req.body?.username || '').trim();
  const password = String(req.body?.password || '');
  const role = ['admin', 'operator', 'viewer'].includes(req.body?.role) ? req.body.role : 'operator';
  if (!username || password.length < 6) {
    return res.status(400).json({ error: 'اسم المستخدم وكلمة مرور (6 أحرف على الأقل) مطلوبان' });
  }
  const id = uuidv4();
  const totpSecret = req.body?.totp_enabled ? crypto.randomBytes(16).toString('hex') : '';
  try {
    db.prepare(
      'INSERT INTO users (id, username, password_hash, role, totp_enabled, totp_secret, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)'
    ).run(id, username, hashPassword(password), role, totpSecret ? 1 : 0, totpSecret, new Date().toISOString());
    logAudit(req.auth!.username, 'CREATE_USER', username, `Role: ${role}`, req.ip || '');
    res.status(201).json({ id, username, role, totp_secret: totpSecret || undefined });
  } catch {
    res.status(409).json({ error: 'اسم المستخدم موجود بالفعل' });
  }
});

app.delete('/api/auth/users/:id', requireRole('admin'), (req, res) => {
  if (req.params.id === req.auth?.userId) return res.status(400).json({ error: 'لا يمكنك حذف حسابك الحالي' });
  db.prepare('DELETE FROM users WHERE id = ?').run(String(req.params.id));
  logAudit(req.auth!.username, 'DELETE_USER', String(req.params.id), '', req.ip || '');
  res.json({ ok: true });
});

// API Keys for Integration API (StreamCreed / External Panels)
app.get('/api/auth/api-keys', requireRole('admin'), (_req, res) => {
  res.json(listApiKeys());
});

app.post('/api/auth/api-keys', requireRole('admin'), (req, res) => {
  const name = String(req.body?.name || 'Integration Key').trim();
  const role = ['admin', 'operator', 'viewer'].includes(req.body?.role) ? req.body.role : 'operator';
  const rawKey = `xiptv_${crypto.randomBytes(24).toString('hex')}`;
  const id = uuidv4();
  db.prepare(
    'INSERT INTO api_keys (id, name, key_hash, key_prefix, role, created_at, last_used_at) VALUES (?, ?, ?, ?, ?, ?, ?)'
  ).run(id, name, hashApiKey(rawKey), rawKey.slice(0, 14) + '...', role, new Date().toISOString(), '');
  logAudit(req.auth!.username, 'CREATE_API_KEY', name, `Role: ${role}`, req.ip || '');
  res.status(201).json({ id, name, role, apiKey: rawKey });
});

app.delete('/api/auth/api-keys/:id', requireRole('admin'), (req, res) => {
  db.prepare('DELETE FROM api_keys WHERE id = ?').run(String(req.params.id));
  res.json({ ok: true });
});

app.get('/api/auth/audit-logs', (_req, res) => {
  res.json(listAuditLogs(80));
});

// ============================================================
// SYSTEM STATUS, HARDWARE TELEMETRY, ALERTS & SETTINGS
// ============================================================

app.get('/api/system/status', async (req, res) => {
  const [ffmpeg, hw] = await Promise.all([
    checkFfmpegAvailable(),
    collectHardwareTelemetry(playoutManager.getTotalActiveBitrateMbps())
  ]);
  const states = Object.values(playoutManager.getStates());
  const liveCount = states.filter((s) => s.status === 'live' || s.status === 'starting').length;
  const errorCount = states.filter((s) => s.status === 'error').length;
  const offlineCount = states.length - liveCount - errorCount;

  // Update primary node hardware metadata
  db.prepare('UPDATE nodes SET cpu_cores = ?, gpu_name = ?, last_heartbeat = ? WHERE id = ?').run(
    hw.cpu.cores,
    hw.gpu.name,
    new Date().toISOString(),
    'primary-node'
  );

  res.json({
    brand: 'XIPTV STUDIO',
    version: '2.0.0 Enterprise',
    port: PORT,
    publicBaseUrl: getPublicBaseUrl(req),
    ffmpeg,
    ...hw,
    stats: {
      totalChannels: states.length,
      liveChannels: liveCount,
      offlineChannels: offlineCount,
      errorChannels: errorCount,
      totalPackages: listPackages().length,
      totalMedia: listMedia().length,
      totalNodes: listNodes().length,
      activeViewers: playoutManager.getTotalViewers()
    }
  });
});

app.get('/api/logs', (req, res) => {
  const channelId = typeof req.query.channelId === 'string' ? req.query.channelId : undefined;
  const search = typeof req.query.search === 'string' ? req.query.search : '';
  res.json(playoutManager.getLogs(channelId, search));
});

app.get('/api/alerts', (_req, res) => {
  res.json(listAlerts(50));
});

app.post('/api/alerts/:id/ack', (req, res) => {
  db.prepare('UPDATE alerts SET acknowledged = 1 WHERE id = ?').run(String(req.params.id));
  res.json({ ok: true });
});

app.get('/api/settings', requireRole('admin', 'operator'), (_req, res) => {
  res.json({
    tmdb_api_key: getSetting('tmdb_api_key', ''),
    telegram_bot_token: getSetting('telegram_bot_token', ''),
    telegram_chat_id: getSetting('telegram_chat_id', ''),
    webhook_url: getSetting('webhook_url', ''),
    ip_whitelist: getSetting('ip_whitelist', ''),
    max_cpu_percent: getSetting('max_cpu_percent', '85'),
    default_timezone: getSetting('default_timezone', 'Africa/Cairo')
  });
});

app.put('/api/settings', requireRole('admin'), (req, res) => {
  const allowed = [
    'tmdb_api_key',
    'telegram_bot_token',
    'telegram_chat_id',
    'webhook_url',
    'ip_whitelist',
    'max_cpu_percent',
    'default_timezone'
  ];
  for (const key of allowed) {
    if (req.body?.[key] !== undefined) {
      setSetting(key, String(req.body[key]));
    }
  }
  logAudit(req.auth!.username, 'UPDATE_SETTINGS', 'system', 'تم تحديث إعدادات النظام', req.ip || '');
  res.json({ ok: true });
});

app.post('/api/settings/test-notification', requireRole('admin'), async (_req, res) => {
  const alert = await emitAlert('info', 'test', 'اختبار إشعارات XIPTV STUDIO', 'نظام الإشعارات متصل ويعمل بنجاح!');
  res.json({ ok: true, alert });
});

app.post('/api/system/generate-sample-kit', requireRole('admin', 'operator'), async (req, res) => {
  try {
    const kit = await generateSampleBroadcastKit();
    const now = new Date().toISOString();
    const insertMedia = db.prepare(`
      INSERT INTO media_items (id, title, type, source_type, source_path, duration, width, height, codec, size_bytes, thumbnail, description, category, created_at)
      VALUES (?, ?, ?, 'local', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    const itemsToEnsure = [
      { title: 'فيلم تجريبي — XIPTV Action Demo', type: 'movie', path: kit.moviePath, desc: 'فيلم تجريبي بجودة HD', cat: 'أكشن' },
      { title: 'إعلان تجاري — XIPTV VIP Promo', type: 'ad', path: kit.adPath, desc: 'فاصل إعلاني تجريبي', cat: 'إعلانات' },
      { title: 'فاصل القناة — XIPTV Station ID', type: 'bumper', path: kit.bumperPath, desc: 'فاصل هوية القناة', cat: 'فواصل' }
    ];

    const createdIds: string[] = [];
    for (const item of itemsToEnsure) {
      const existing = db.prepare('SELECT id FROM media_items WHERE source_path = ?').get(item.path) as
        | { id: string }
        | undefined;
      if (existing) {
        createdIds.push(existing.id);
        continue;
      }
      const probe = await probeMedia(item.path);
      const thumb = await generateThumbnail(item.path);
      const id = uuidv4();
      insertMedia.run(
        id,
        item.title,
        item.type,
        item.path,
        probe.duration || 15,
        probe.width,
        probe.height,
        probe.codec,
        probe.sizeBytes,
        thumb,
        item.desc,
        item.cat,
        now
      );
      createdIds.push(id);
    }

    const channels = listChannels();
    const playoutCh = channels.find((c) => c.mode === 'playout');
    if (playoutCh) {
      if (!playoutCh.logo_path) {
        db.prepare('UPDATE channels SET logo_path = ?, updated_at = ? WHERE id = ?').run(
          kit.logoPublicPath,
          now,
          playoutCh.id
        );
      }
      if (getChannelSchedule(playoutCh.id).length === 0) {
        const insSched = db.prepare(
          'INSERT INTO schedule_items (id, channel_id, media_id, position, scheduled_time, enabled, created_at) VALUES (?, ?, ?, ?, ?, 1, ?)'
        );
        createdIds.forEach((mediaId, idx) => insSched.run(uuidv4(), playoutCh.id, mediaId, idx, '', now));
      }
    }

    const tsCh = channels.find((c) => c.mode === 'timeshift_mux');
    if (tsCh && (!tsCh.ts_video_url || !tsCh.ts_audio_url)) {
      db.prepare(
        "UPDATE channels SET ts_video_url = ?, ts_audio_url = ?, logo_path = COALESCE(NULLIF(logo_path, ''), ?), updated_at = ? WHERE id = ?"
      ).run(kit.moviePath, kit.adPath, kit.logoPublicPath, now, tsCh.id);
    }

    logAudit(req.auth!.username, 'GENERATE_SAMPLE_KIT', 'system', 'توليد حزمة البث التجريبية', req.ip || '');
    res.json({ ok: true, message: 'تم إنشاء حزمة البث التجريبية بنجاح!', mediaIds: createdIds });
  } catch (err) {
    res.status(500).json({ error: (err as Error).message });
  }
});

// ============================================================
// PACKAGES CRUD
// ============================================================

app.get('/api/packages', (_req, res) => {
  const pkgs = listPackages();
  const chs = listChannels();
  res.json(
    pkgs.map((p) => ({
      ...p,
      channelCount: chs.filter((c) => c.package_id === p.id).length
    }))
  );
});

app.post('/api/packages', requireRole('admin', 'operator'), (req, res) => {
  const name = String(req.body?.name || '').trim();
  if (!name) return res.status(400).json({ error: 'اسم الباقة مطلوب' });
  const id = uuidv4();
  const slug = slugify(req.body?.slug || name);
  db.prepare(
    'INSERT INTO packages (id, name, slug, description, color, sort_order, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)'
  ).run(
    id,
    name,
    slug,
    String(req.body?.description || ''),
    String(req.body?.color || '#6366F1'),
    Number(req.body?.sort_order || 0),
    new Date().toISOString()
  );
  logAudit(req.auth!.username, 'CREATE_PACKAGE', name, '', req.ip || '');
  res.status(201).json(db.prepare('SELECT * FROM packages WHERE id = ?').get(id));
});

app.put('/api/packages/:id', requireRole('admin', 'operator'), (req, res) => {
  const id = String(req.params.id);
  const existing = db.prepare('SELECT * FROM packages WHERE id = ?').get(id) as { id: string; name: string; slug: string; description: string; color: string } | undefined;
  if (!existing) return res.status(404).json({ error: 'الباقة غير موجودة' });
  const name = String(req.body?.name || existing.name).trim();
  const slug = req.body?.slug ? slugify(String(req.body.slug)) : slugify(name);
  const desc = req.body?.description !== undefined ? String(req.body.description) : existing.description;
  const color = req.body?.color ? String(req.body.color) : existing.color;
  db.prepare('UPDATE packages SET name = ?, slug = ?, description = ?, color = ? WHERE id = ?').run(name, slug, desc, color, id);
  logAudit(req.auth!.username, 'UPDATE_PACKAGE', name, '', req.ip || '');
  res.json(db.prepare('SELECT * FROM packages WHERE id = ?').get(id));
});

app.delete('/api/packages/:id', requireRole('admin'), (req, res) => {
  db.prepare("UPDATE channels SET package_id = '' WHERE package_id = ?").run(String(req.params.id));
  db.prepare('DELETE FROM packages WHERE id = ?').run(String(req.params.id));
  res.json({ ok: true });
});

// ============================================================
// CHANNELS CRUD & LIVE CONTROL ROOM
// ============================================================

app.get('/api/channels', (_req, res) => {
  const channels = listChannels();
  const states = playoutManager.getStates();
  res.json(
    channels.map((ch) => ({
      ...ch,
      runtime: states[ch.id] || null,
      scheduleCount: getChannelSchedule(ch.id).length
    }))
  );
});

app.post('/api/channels', requireRole('admin', 'operator'), (req, res) => {
  const b = req.body || {};
  const name = String(b.name || '').trim();
  if (!name) return res.status(400).json({ error: 'اسم القناة مطلوب' });

  const id = uuidv4();
  let slug = b.slug ? slugify(String(b.slug)) : slugify(name);
  if (db.prepare('SELECT id FROM channels WHERE slug = ?').get(slug)) {
    slug = `${slug}-${id.slice(0, 4)}`;
  }

  const now = new Date().toISOString();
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
      auto_start, created_at, updated_at
    ) VALUES (${Array(61).fill('?').join(',')})
  `).run(
    id,
    name,
    slug,
    b.mode === 'timeshift_mux' ? 'timeshift_mux' : 'playout',
    String(b.channel_type || 'movies'),
    String(b.package_id || ''),
    String(b.description || ''),
    String(b.category || 'XIPTV CINEMA'),
    String(b.epg_id || `xiptv.${slug}`),
    String(b.resolution || '1280x720'),
    Number(b.fps || 25),
    String(b.video_bitrate || '2800k'),
    String(b.audio_bitrate || '128k'),
    String(b.video_codec || 'h264'),
    String(b.audio_codec || 'aac'),
    String(b.quality_preset || 'balanced'),
    String(b.hw_accel || 'cpu_ultrafast'),
    Number(b.cpu_threads || 0),
    String(b.playback_mode || 'loop'),
    b.is_saved_channel ? 1 : 0,
    String(b.backup_source_url || ''),
    b.stream_token_required ? 1 : 0,
    String(b.stream_token || crypto.randomBytes(8).toString('hex')),
    String(b.node_id || 'primary-node'),
    String(b.logo_path || ''),
    String(b.logo_position || 'top-right'),
    Number(b.logo_x ?? -1),
    Number(b.logo_y ?? -1),
    Number(b.logo_scale || 140),
    Number(b.logo_opacity ?? 0.9),
    Number(b.logo_margin ?? 24),
    b.ticker_enabled ? 1 : 0,
    String(b.ticker_text || ''),
    String(b.ticker_bg_color || '#0F172A'),
    String(b.ticker_text_color || '#FFFFFF'),
    Number(b.ticker_speed || 90),
    b.overlay_show_now ? 1 : 0,
    b.overlay_show_next ? 1 : 0,
    b.overlay_show_live ? 1 : 0,
    String(b.overlay_watermark || ''),
    b.timer_enabled ? 1 : 0,
    String(b.timer_mode || 'remaining'),
    Number(b.timer_show_last_mins || 0),
    String(b.timer_position || 'bottom-left'),
    String(b.timer_style || 'pill'),
    String(b.timer_bg_color || '#0F172A'),
    String(b.timer_text_color || '#F59E0B'),
    String(b.timer_label || 'القادم بعد'),
    b.rtmp_enabled ? 1 : 0,
    String(b.rtmp_url || ''),
    Number(b.ad_interval || 1),
    String(b.ts_video_url || ''),
    String(b.ts_audio_url || ''),
    Number(b.ts_audio_delay_ms || 0),
    b.ts_keep_orig_audio ? 1 : 0,
    Number(b.ts_orig_volume ?? 0.2),
    Number(b.ts_audio_volume ?? 1.0),
    String(b.ts_match_title || ''),
    b.auto_start ? 1 : 0,
    now,
    now
  );

  logAudit(req.auth!.username, 'CREATE_CHANNEL', name, `Slug: ${slug}`, req.ip || '');
  res.status(201).json(getChannelById(id));
});

app.put('/api/channels/:id', requireRole('admin', 'operator'), (req, res) => {
  const existing = getChannelById(String(req.params.id));
  if (!existing) return res.status(404).json({ error: 'القناة غير موجودة' });

  const b = req.body || {};
  const now = new Date().toISOString();

  const pick = <K extends keyof typeof existing>(key: K, transform?: (v: unknown) => unknown) => {
    if (b[key] === undefined) return existing[key];
    return transform ? transform(b[key]) : b[key];
  };

  db.prepare(`
    UPDATE channels SET
      name=?, mode=?, channel_type=?, package_id=?, description=?, category=?, epg_id=?,
      resolution=?, fps=?, video_bitrate=?, audio_bitrate=?, video_codec=?, audio_codec=?, quality_preset=?, abr_enabled=?,
      hw_accel=?, cpu_threads=?, playback_mode=?, is_saved_channel=?, backup_source_url=?,
      stream_token_required=?, stream_token=?, node_id=?,
      logo_path=?, logo_position=?, logo_x=?, logo_y=?, logo_scale=?, logo_opacity=?, logo_margin=?, logo_animation=?,
      delogo_x=?, delogo_y=?, delogo_w=?, delogo_h=?,
      ticker_enabled=?, ticker_text=?, ticker_bg_color=?, ticker_text_color=?, ticker_speed=?,
      overlay_show_now=?, overlay_show_next=?, overlay_show_live=?, overlay_watermark=?,
      timer_enabled=?, timer_mode=?, timer_show_last_mins=?, timer_position=?, timer_style=?, timer_bg_color=?, timer_text_color=?, timer_label=?,
      rtmp_enabled=?, rtmp_url=?, ad_interval=?,
      ts_video_url=?, ts_audio_url=?, ts_audio_delay_ms=?, ts_keep_orig_audio=?, ts_orig_volume=?, ts_audio_volume=?, ts_match_title=?,
      auto_start=?, updated_at=?
    WHERE id = ?
  `).run(
    pick('name', String),
    pick('mode', String),
    pick('channel_type', String),
    pick('package_id', String),
    pick('description', String),
    pick('category', String),
    pick('epg_id', String),
    pick('resolution', String),
    pick('fps', Number),
    pick('video_bitrate', String),
    pick('audio_bitrate', String),
    pick('video_codec', String),
    pick('audio_codec', String),
    pick('quality_preset', String),
    pick('abr_enabled', (v) => (v ? 1 : 0)),
    pick('hw_accel', String),
    pick('cpu_threads', Number),
    pick('playback_mode', String),
    pick('is_saved_channel', (v) => (v ? 1 : 0)),
    pick('backup_source_url', String),
    pick('stream_token_required', (v) => (v ? 1 : 0)),
    pick('stream_token', String),
    pick('node_id', String),
    pick('logo_path', String),
    pick('logo_position', String),
    pick('logo_x', Number),
    pick('logo_y', Number),
    pick('logo_scale', Number),
    pick('logo_opacity', Number),
    pick('logo_margin', Number),
    pick('logo_animation', String),
    pick('delogo_x', Number),
    pick('delogo_y', Number),
    pick('delogo_w', Number),
    pick('delogo_h', Number),
    pick('ticker_enabled', (v) => (v ? 1 : 0)),
    pick('ticker_text', String),
    pick('ticker_bg_color', String),
    pick('ticker_text_color', String),
    pick('ticker_speed', Number),
    pick('overlay_show_now', (v) => (v ? 1 : 0)),
    pick('overlay_show_next', (v) => (v ? 1 : 0)),
    pick('overlay_show_live', (v) => (v ? 1 : 0)),
    pick('overlay_watermark', String),
    pick('timer_enabled', (v) => (v ? 1 : 0)),
    pick('timer_mode', String),
    pick('timer_show_last_mins', Number),
    pick('timer_position', String),
    pick('timer_style', String),
    pick('timer_bg_color', String),
    pick('timer_text_color', String),
    pick('timer_label', String),
    pick('rtmp_enabled', (v) => (v ? 1 : 0)),
    pick('rtmp_url', String),
    pick('ad_interval', Number),
    pick('ts_video_url', String),
    pick('ts_audio_url', String),
    pick('ts_audio_delay_ms', Number),
    pick('ts_keep_orig_audio', (v) => (v ? 1 : 0)),
    pick('ts_orig_volume', Number),
    pick('ts_audio_volume', Number),
    pick('ts_match_title', String),
    pick('auto_start', (v) => (v ? 1 : 0)),
    now,
    existing.id
  );

  logAudit(req.auth!.username, 'UPDATE_CHANNEL', existing.name, '', req.ip || '');
  res.json(getChannelById(existing.id));
});

app.delete('/api/channels/:id', requireRole('admin'), (req, res) => {
  const id = String(req.params.id);
  playoutManager.removeChannel(id);
  db.prepare('DELETE FROM channels WHERE id = ?').run(id);
  logAudit(req.auth!.username, 'DELETE_CHANNEL', id, '', req.ip || '');
  res.json({ ok: true });
});

app.post('/api/channels/:id/logo', requireRole('admin', 'operator'), uploadLogo.single('logo'), (req, res) => {
  const ch = getChannelById(String(req.params.id));
  if (!ch) return res.status(404).json({ error: 'القناة غير موجودة' });
  if (!req.file) return res.status(400).json({ error: 'لم يتم رفع أي ملف' });
  const logoUrl = `/uploads/logos/${req.file.filename}`;
  db.prepare('UPDATE channels SET logo_path = ?, updated_at = ? WHERE id = ?').run(
    logoUrl,
    new Date().toISOString(),
    ch.id
  );
  res.json({ logo_path: logoUrl, channel: getChannelById(ch.id) });
});

// Live Control Room Actions
app.post('/api/channels/:id/start', requireRole('admin', 'operator'), (req, res) => {
  const ch = getChannelById(String(req.params.id));
  if (!ch) return res.status(404).json({ error: 'القناة غير موجودة' });
  const state = playoutManager.startChannel(ch.id);
  logAudit(req.auth!.username, 'START_CHANNEL', ch.name, '', req.ip || '');
  res.json(state);
});

app.post('/api/channels/:id/stop', requireRole('admin', 'operator'), (req, res) => {
  const ch = getChannelById(String(req.params.id));
  if (!ch) return res.status(404).json({ error: 'القناة غير موجودة' });
  const state = playoutManager.stopChannel(ch.id);
  logAudit(req.auth!.username, 'STOP_CHANNEL', ch.name, '', req.ip || '');
  res.json(state);
});

app.post('/api/channels/:id/restart', requireRole('admin', 'operator'), (req, res) => {
  const ch = getChannelById(String(req.params.id));
  if (!ch) return res.status(404).json({ error: 'القناة غير موجودة' });
  res.json(playoutManager.restartChannel(ch.id));
});

app.post('/api/channels/:id/skip', requireRole('admin', 'operator'), (req, res) => {
  playoutManager.skipChannel(String(req.params.id));
  res.json({ ok: true });
});

app.post('/api/channels/:id/prev', requireRole('admin', 'operator'), (req, res) => {
  playoutManager.prevChannel(String(req.params.id));
  res.json({ ok: true });
});

app.post('/api/channels/:id/play-now', requireRole('admin', 'operator'), (req, res) => {
  const mediaId = String(req.body?.media_id || '');
  if (!mediaId) return res.status(400).json({ error: 'media_id مطلوب' });
  playoutManager.playMediaNow(String(req.params.id), mediaId);
  res.json({ ok: true });
});

app.post('/api/channels/:id/seek', requireRole('admin', 'operator'), (req, res) => {
  const seconds = Number(req.body?.seconds || 0);
  playoutManager.seekChannel(String(req.params.id), seconds);
  res.json({ ok: true });
});

app.post('/api/channels/:id/inject-live', requireRole('admin', 'operator'), (req, res) => {
  const url = String(req.body?.url || '').trim();
  const title = String(req.body?.title || 'بث خارجي مباشر');
  if (!isSafeMediaInput(url)) return res.status(400).json({ error: 'رابط غير صالح' });
  playoutManager.injectLive(String(req.params.id), url, title);
  res.json({ ok: true });
});

app.post('/api/channels/:id/return-to-schedule', requireRole('admin', 'operator'), (req, res) => {
  playoutManager.returnToSchedule(String(req.params.id));
  res.json({ ok: true });
});

app.post('/api/channels/:id/auto-cover-logo', requireRole('admin', 'operator'), async (req, res) => {
  const ch = getChannelById(String(req.params.id));
  if (!ch) return res.status(404).json({ error: 'القناة غير موجودة' });
  const streamUrl = String(req.body?.stream_url || ch.ts_video_url || '').trim();
  if (!isSafeMediaInput(streamUrl)) {
    return res.status(400).json({ error: 'أدخل رابط القناة الأجنبية أولاً' });
  }
  const preferredCorner = ['top-right', 'top-left', 'bottom-right', 'bottom-left'].includes(req.body?.preferred_corner)
    ? req.body.preferred_corner
    : undefined;
  const [targetW] = (ch.resolution || '1280x720').split('x').map((n) => parseInt(n, 10) || 1280);
  const result = await detectChannelWatermark(streamUrl, targetW, preferredCorner);

  // Auto-save detected coordinates, exact delogo eraser box & disable Stream Copy so logo covers the watermark immediately!
  db.prepare(`
    UPDATE channels
    SET logo_position = ?, logo_x = ?, logo_y = ?, logo_scale = ?, logo_opacity = 1.0,
        delogo_x = ?, delogo_y = ?, delogo_w = ?, delogo_h = ?,
        video_codec = CASE WHEN video_codec = 'copy' THEN 'h264' ELSE video_codec END,
        quality_preset = CASE WHEN quality_preset = 'stream_copy' THEN 'balanced' ELSE quality_preset END,
        updated_at = ?
    WHERE id = ?
  `).run(
    result.corner,
    result.logo_x,
    result.logo_y,
    result.logo_scale,
    result.delogo_x,
    result.delogo_y,
    result.delogo_w,
    result.delogo_h,
    new Date().toISOString(),
    ch.id
  );

  const states = playoutManager.getStates();
  if (!req.body?.no_restart && (states[ch.id]?.status === 'live' || states[ch.id]?.status === 'starting')) {
    playoutManager.restartChannel(ch.id);
  }

  res.json({ ...result, channel: getChannelById(ch.id) });
});

// Time-Shift Sync & Auto-Sync OCR
app.post('/api/channels/:id/timeshift/apply', requireRole('admin', 'operator'), (req, res) => {
  const ch = getChannelById(String(req.params.id));
  if (!ch) return res.status(404).json({ error: 'القناة غير موجودة' });
  const b = req.body || {};
  db.prepare(
    'UPDATE channels SET ts_audio_delay_ms = ?, ts_keep_orig_audio = ?, ts_orig_volume = ?, ts_audio_volume = ?, updated_at = ? WHERE id = ?'
  ).run(
    Number(b.ts_audio_delay_ms ?? ch.ts_audio_delay_ms),
    b.ts_keep_orig_audio !== undefined ? (b.ts_keep_orig_audio ? 1 : 0) : ch.ts_keep_orig_audio,
    Number(b.ts_orig_volume ?? ch.ts_orig_volume),
    Number(b.ts_audio_volume ?? ch.ts_audio_volume),
    new Date().toISOString(),
    ch.id
  );
  const states = playoutManager.getStates();
  const isRunning = states[ch.id]?.status === 'live' || states[ch.id]?.status === 'starting';
  if (isRunning) playoutManager.restartChannel(ch.id);
  res.json({ ok: true, restarted: isRunning, channel: getChannelById(ch.id) });
});

app.post('/api/channels/:id/timeshift/auto-sync', requireRole('admin', 'operator'), async (req, res) => {
  const ch = getChannelById(String(req.params.id));
  if (!ch) return res.status(404).json({ error: 'القناة غير موجودة' });
  const videoUrl = String(req.body?.ts_video_url || ch.ts_video_url || '').trim();
  const audioUrl = String(req.body?.ts_audio_url || ch.ts_audio_url || '').trim();
  if (!isSafeMediaInput(videoUrl) || !isSafeMediaInput(audioUrl)) {
    return res.status(400).json({ error: 'يرجى إدخال روابط صالحة للقناة الأجنبية والقناة العربية' });
  }
  const method = ['auto', 'audio', 'ocr'].includes(req.body?.method) ? req.body.method : 'auto';
  const result = await analyzeAutoSync(videoUrl, audioUrl, method);
  if (result.success && result.calculatedDelayMs !== null && Boolean(req.body?.autoApply ?? true)) {
    db.prepare('UPDATE channels SET ts_audio_delay_ms = ?, updated_at = ? WHERE id = ?').run(
      result.calculatedDelayMs,
      new Date().toISOString(),
      ch.id
    );
    const states = playoutManager.getStates();
    if (states[ch.id]?.status === 'live' || states[ch.id]?.status === 'starting') {
      playoutManager.restartChannel(ch.id);
    }
  }
  res.json({ ...result, channel: getChannelById(ch.id) });
});

// ============================================================
// OVERLAY TEMPLATES
// ============================================================

app.get('/api/overlays', (_req, res) => {
  res.json(listOverlayTemplates());
});

app.post('/api/overlays', requireRole('admin', 'operator'), (req, res) => {
  const name = String(req.body?.name || '').trim();
  if (!name) return res.status(400).json({ error: 'اسم القالب مطلوب' });
  const id = uuidv4();
  db.prepare('INSERT INTO overlay_templates (id, name, config_json, created_at) VALUES (?, ?, ?, ?)').run(
    id,
    name,
    JSON.stringify(req.body?.config || {}),
    new Date().toISOString()
  );
  res.status(201).json(db.prepare('SELECT * FROM overlay_templates WHERE id = ?').get(id));
});

app.delete('/api/overlays/:id', requireRole('admin', 'operator'), (req, res) => {
  db.prepare('DELETE FROM overlay_templates WHERE id = ?').run(String(req.params.id));
  res.json({ ok: true });
});

// ============================================================
// MEDIA LIBRARY, TMDB, BULK IMPORT, HEALTH CHECK & DUPLICATES
// ============================================================

app.get('/api/media', (req, res) => {
  const type = typeof req.query.type === 'string' ? req.query.type : undefined;
  res.json(listMedia(type));
});

app.post('/api/media/upload', requireRole('admin', 'operator'), uploadMedia.single('file'), async (req, res) => {
  if (!req.file) return res.status(400).json({ error: 'لم يتم رفع أي ملف فيديو' });
  const filePath = req.file.path;
  const title = String(req.body.title || path.parse(req.file.originalname).name);
  const probe = await probeMedia(filePath);
  const thumb = await generateThumbnail(filePath);
  const id = uuidv4();
  db.prepare(`
    INSERT INTO media_items (id, title, type, source_type, source_path, duration, width, height, codec, size_bytes, thumbnail, poster_url, year, season, episode, description, category, created_at)
    VALUES (?, ?, ?, 'upload', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    id,
    title,
    String(req.body.type || 'movie'),
    filePath,
    probe.duration,
    probe.width,
    probe.height,
    probe.codec,
    req.file.size || probe.sizeBytes,
    thumb,
    String(req.body.poster_url || ''),
    String(req.body.year || ''),
    Number(req.body.season || 0),
    Number(req.body.episode || 0),
    String(req.body.description || ''),
    String(req.body.category || 'عام'),
    new Date().toISOString()
  );
  res.status(201).json(getMediaById(id));
});

app.post('/api/media/url', requireRole('admin', 'operator'), async (req, res) => {
  const b = req.body || {};
  const url = String(b.url || '').trim();
  if (!isSafeMediaInput(url)) return res.status(400).json({ error: 'الرابط غير صالح' });
  const probe = await probeMedia(url);
  const id = uuidv4();
  db.prepare(`
    INSERT INTO media_items (id, title, type, source_type, source_path, duration, width, height, codec, size_bytes, thumbnail, poster_url, year, season, episode, source_status, description, category, created_at)
    VALUES (?, ?, ?, 'url', ?, ?, ?, ?, ?, ?, '', ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    id,
    String(b.title || 'رابط خارجي').trim(),
    String(b.type || 'movie'),
    url,
    probe.duration || Number(b.duration || 3600),
    probe.width,
    probe.height,
    probe.codec,
    probe.sizeBytes,
    String(b.poster_url || ''),
    String(b.year || ''),
    Number(b.season || 0),
    Number(b.episode || 0),
    probe.duration > 0 || probe.width > 0 ? 'ok' : 'unchecked',
    String(b.description || ''),
    String(b.category || 'VOD'),
    new Date().toISOString()
  );
  res.status(201).json(getMediaById(id));
});

app.post('/api/media/scan-folder', requireRole('admin', 'operator'), async (req, res) => {
  try {
    const folderPath = String(req.body?.folderPath || '').trim().replace(/^["']|["']$/g, '');
    if (!folderPath || !fs.existsSync(folderPath)) {
      return res.status(400).json({ error: `المسار غير موجود على السيرفر: ${folderPath}` });
    }
    const allowedExt = new Set(['.mp4', '.mkv', '.mov', '.ts', '.webm', '.avi', '.m4v']);
    const foundFiles: { name: string; fullPath: string; sizeBytes: number }[] = [];

    const walk = (dir: string, depth: number) => {
      if (depth > 3 || foundFiles.length >= 2000) return;
      let entries: fs.Dirent[];
      try {
        entries = fs.readdirSync(dir, { withFileTypes: true });
      } catch {
        return;
      }
      for (const entry of entries) {
        if (foundFiles.length >= 2000) break;
        if (entry.name.startsWith('.')) continue;
        const fullPath = path.join(dir, entry.name);
        if (entry.isDirectory()) {
          walk(fullPath, depth + 1);
        } else if (entry.isFile() && allowedExt.has(path.extname(entry.name).toLowerCase())) {
          let sizeBytes = 0;
          try {
            sizeBytes = fs.statSync(fullPath).size;
          } catch {
            // ignore
          }
          foundFiles.push({ name: entry.name, fullPath, sizeBytes });
        }
      }
    };

    walk(folderPath, 0);

    const imported: ReturnType<typeof getMediaById>[] = [];
    const toProbe: { id: string; fullPath: string }[] = [];
    const now = new Date().toISOString();
    const mediaType = String(req.body?.type || 'movie');
    const category = String(req.body?.category || 'مجلد محلي');

    for (const f of foundFiles) {
      if (db.prepare('SELECT id FROM media_items WHERE source_path = ?').get(f.fullPath)) continue;
      const id = uuidv4();
      db.prepare(`
        INSERT INTO media_items (id, title, type, source_type, source_path, duration, width, height, codec, size_bytes, thumbnail, description, category, created_at)
        VALUES (?, ?, ?, 'local', ?, 0, 1920, 1080, 'h264', ?, '', '', ?, ?)
      `).run(
        id,
        path.parse(f.name).name,
        mediaType,
        f.fullPath,
        f.sizeBytes,
        category,
        now
      );
      imported.push(getMediaById(id));
      toProbe.push({ id, fullPath: f.fullPath });
    }

    // Return immediately so large / network folders (like S:\custom) NEVER timeout with "Failed to fetch"!
    res.json({
      ok: true,
      importedCount: imported.length,
      totalFound: foundFiles.length,
      items: imported
    });

    // Background non-blocking metadata probe & thumbnail generation
    if (toProbe.length > 0) {
      setImmediate(async () => {
        for (const item of toProbe.slice(0, 100)) {
          try {
            const probe = await probeMedia(item.fullPath);
            const thumb = await generateThumbnail(item.fullPath).catch(() => '');
            db.prepare(`
              UPDATE media_items
              SET duration = ?, width = ?, height = ?, codec = ?, size_bytes = ?, thumbnail = CASE WHEN ? != '' THEN ? ELSE thumbnail END
              WHERE id = ?
            `).run(
              probe.duration || 0,
              probe.width || 1920,
              probe.height || 1080,
              probe.codec || 'h264',
              probe.sizeBytes || 0,
              thumb,
              thumb,
              item.id
            );
          } catch {
            // ignore individual probe failures
          }
        }
      });
    }
  } catch (err) {
    res.status(500).json({ error: `فشل مسح المجلد: ${(err as Error).message}` });
  }
});

app.post('/api/media/bulk-import', requireRole('admin', 'operator'), async (req, res) => {
  const rawText = String(req.body?.content || '');
  if (!rawText.trim()) return res.status(400).json({ error: 'القائمة فارغة' });
  const result = await bulkImportList(
    rawText,
    req.body?.type || 'movie',
    String(req.body?.category || 'استيراد جماعي')
  );
  res.json(result);
});

app.get('/api/media/tmdb/search', async (req, res) => {
  try {
    const q = String(req.query.q || '').trim();
    const type = req.query.type === 'tv' ? 'tv' : 'movie';
    if (!q) return res.json([]);
    const results = await searchTmdb(q, type);
    res.json(results);
  } catch (err) {
    res.status(400).json({ error: (err as Error).message });
  }
});

app.post('/api/media/:id/validate', requireRole('admin', 'operator'), async (req, res) => {
  try {
    const result = await validateMediaSource(String(req.params.id));
    res.json(result);
  } catch (err) {
    res.status(400).json({ error: (err as Error).message });
  }
});

app.get('/api/media/duplicates', (_req, res) => {
  res.json(detectDuplicates());
});

app.delete('/api/media/:id', requireRole('admin', 'operator'), (req, res) => {
  const item = getMediaById(String(req.params.id));
  if (item && item.source_type === 'upload' && fs.existsSync(item.source_path)) {
    try {
      fs.unlinkSync(item.source_path);
    } catch {
      // ignore
    }
  }
  db.prepare('DELETE FROM media_items WHERE id = ?').run(String(req.params.id));
  res.json({ ok: true });
});

// ============================================================
// SMART SCHEDULING & AUTO COMMERCIALS
// ============================================================

app.get('/api/channels/:id/schedule', (req, res) => {
  res.json(getChannelSchedule(String(req.params.id)));
});

app.post('/api/channels/:id/schedule', requireRole('admin', 'operator'), (req, res) => {
  const channelId = String(req.params.id);
  const mediaId = String(req.body?.media_id || '');
  if (!getChannelById(channelId) || !getMediaById(mediaId)) {
    return res.status(404).json({ error: 'القناة أو الملف غير موجود' });
  }
  const maxPos = (
    db.prepare('SELECT COALESCE(MAX(position), -1) as m FROM schedule_items WHERE channel_id = ?').get(channelId) as {
      m: number;
    }
  ).m;
  db.prepare(
    'INSERT INTO schedule_items (id, channel_id, media_id, position, scheduled_time, day_of_week, timezone, enabled, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?)'
  ).run(
    uuidv4(),
    channelId,
    mediaId,
    maxPos + 1,
    String(req.body?.scheduled_time || ''),
    String(req.body?.day_of_week || 'daily'),
    String(req.body?.timezone || 'Africa/Cairo'),
    new Date().toISOString()
  );
  res.status(201).json(getChannelSchedule(channelId));
});

app.put('/api/channels/:id/schedule/reorder', requireRole('admin', 'operator'), (req, res) => {
  const channelId = String(req.params.id);
  const orderedIds: string[] = Array.isArray(req.body?.orderedIds) ? req.body.orderedIds : [];
  const upd = db.prepare('UPDATE schedule_items SET position = ? WHERE id = ? AND channel_id = ?');
  orderedIds.forEach((id, idx) => upd.run(idx, id, channelId));
  res.json(getChannelSchedule(channelId));
});

app.delete('/api/channels/:id/schedule/:itemId', requireRole('admin', 'operator'), (req, res) => {
  db.prepare('DELETE FROM schedule_items WHERE id = ? AND channel_id = ?').run(
    String(req.params.itemId),
    String(req.params.id)
  );
  res.json(getChannelSchedule(String(req.params.id)));
});

app.post('/api/channels/:id/schedule/auto-ads', requireRole('admin', 'operator'), (req, res) => {
  const channelId = String(req.params.id);
  const everyN = Math.max(1, Number(req.body?.everyN || 1));
  const includeBumpers = Boolean(req.body?.includeBumpers ?? true);
  const current = getChannelSchedule(channelId);
  const contentOnly = current.filter(
    (s) => s.media && (s.media.type === 'movie' || s.media.type === 'series' || s.media.type === 'live')
  );
  const ads = listMedia('ad');
  const bumpers = includeBumpers ? [...listMedia('bumper'), ...listMedia('intro'), ...listMedia('promo')] : [];
  if (contentOnly.length === 0) return res.status(400).json({ error: 'أضف أفلاماً أو مسلسلات للجدول أولاً' });
  if (ads.length === 0 && bumpers.length === 0) return res.status(400).json({ error: 'لا توجد إعلانات أو فواصل في المكتبة' });

  db.prepare('DELETE FROM schedule_items WHERE channel_id = ?').run(channelId);
  const ins = db.prepare(
    'INSERT INTO schedule_items (id, channel_id, media_id, position, scheduled_time, day_of_week, timezone, enabled, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?)'
  );
  const now = new Date().toISOString();
  let pos = 0;
  let adIdx = 0;
  let bumperIdx = 0;

  contentOnly.forEach((item, idx) => {
    ins.run(uuidv4(), channelId, item.media_id, pos++, item.scheduled_time, item.day_of_week || 'daily', item.timezone || 'Africa/Cairo', now);
    if ((idx + 1) % everyN === 0) {
      if (bumpers.length > 0) {
        ins.run(uuidv4(), channelId, bumpers[bumperIdx++ % bumpers.length].id, pos++, '', 'daily', 'Africa/Cairo', now);
      }
      if (ads.length > 0) {
        ins.run(uuidv4(), channelId, ads[adIdx++ % ads.length].id, pos++, '', 'daily', 'Africa/Cairo', now);
      }
    }
  });

  res.json(getChannelSchedule(channelId));
});

// ============================================================
// SMART PREPROCESSING & SAVED CHANNELS
// ============================================================

app.get('/api/preprocess/status', (_req, res) => {
  res.json(preprocessEngine.getCacheStats());
});

app.post('/api/preprocess/media/:mediaId', requireRole('admin', 'operator'), (req, res) => {
  try {
    const job = preprocessEngine.queueMedia(String(req.params.mediaId), String(req.body?.channelId || ''));
    res.status(201).json(job);
  } catch (err) {
    res.status(400).json({ error: (err as Error).message });
  }
});

app.post('/api/preprocess/channel/:channelId', requireRole('admin', 'operator'), (req, res) => {
  const jobs = preprocessEngine.queueChannel(String(req.params.channelId));
  res.status(201).json({ ok: true, queuedCount: jobs.length, jobs });
});

app.post('/api/preprocess/clean', requireRole('admin'), (_req, res) => {
  res.json(preprocessEngine.cleanCache());
});

// ============================================================
// MULTI-SERVER NODES MANAGEMENT
// ============================================================

app.get('/api/nodes', (_req, res) => {
  const nodes = listNodes();
  const chs = listChannels();
  res.json(
    nodes.map((n) => ({
      ...n,
      assignedChannels: chs.filter((c) => c.node_id === n.id).length
    }))
  );
});

app.post('/api/nodes', requireRole('admin'), (req, res) => {
  const b = req.body || {};
  const name = String(b.name || '').trim();
  const host = String(b.host || '').trim();
  if (!name || !host) return res.status(400).json({ error: 'اسم السيرفر والـ Host مطلوبان' });
  const id = uuidv4();
  const now = new Date().toISOString();
  db.prepare(
    'INSERT INTO nodes (id, name, host, port, role, max_channels, status, api_key, cpu_cores, gpu_name, last_heartbeat, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
  ).run(
    id,
    name,
    host,
    Number(b.port || 8444),
    'worker',
    Number(b.max_channels || 20),
    'online',
    String(b.api_key || ''),
    Number(b.cpu_cores || 8),
    String(b.gpu_name || 'CPU / Remote'),
    now,
    now
  );
  logAudit(req.auth!.username, 'ADD_NODE', name, host, req.ip || '');
  res.status(201).json(db.prepare('SELECT * FROM nodes WHERE id = ?').get(id));
});

app.delete('/api/nodes/:id', requireRole('admin'), (req, res) => {
  if (req.params.id === 'primary-node') return res.status(400).json({ error: 'لا يمكن حذف السيرفر الرئيسي' });
  db.prepare("UPDATE channels SET node_id = 'primary-node' WHERE node_id = ?").run(String(req.params.id));
  db.prepare('DELETE FROM nodes WHERE id = ?').run(String(req.params.id));
  res.json({ ok: true });
});

// ============================================================
// LIVE FOOTBALL SCORES FEED (FOR MULTIVIEW & SPORTS TICKER)
// ============================================================

interface LiveMatchItem {
  home: string;
  away: string;
  homeLogo: string;
  awayLogo: string;
  score: string;
  clock: string;
  state: 'in' | 'pre' | 'post';
  kickoffCairo: string;
  league: string;
}

let scoresCache: {
  fetchedAt: number;
  dayNameAr: string;
  bannerLabel: string;
  hasImportantMatches: boolean;
  emptyMessage: string;
  ticker: string;
  matches: LiveMatchItem[];
} | null = null;

const ARABIC_DAYS = ['الأحد', 'الإثنين', 'الثلاثاء', 'الأربعاء', 'الخميس', 'الجمعة', 'السبت'];

app.get('/api/sports/live-scores', async (_req, res) => {
  if (scoresCache && Date.now() - scoresCache.fetchedAt < 60_000) {
    return res.json(scoresCache);
  }
  const now = new Date();
  const cairoParts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Africa/Cairo',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit'
  }).formatToParts(now);
  const y = cairoParts.find((p) => p.type === 'year')?.value || String(now.getFullYear());
  const m = cairoParts.find((p) => p.type === 'month')?.value || String(now.getMonth() + 1).padStart(2, '0');
  const d = cairoParts.find((p) => p.type === 'day')?.value || String(now.getDate()).padStart(2, '0');
  const todayYmd = `${y}${m}${d}`;
  const todayIso = `${y}-${m}-${d}`;

  const dayNameAr = ARABIC_DAYS[now.getDay()];
  const tomorrowNameAr = ARABIC_DAYS[(now.getDay() + 1) % 7];
  const leagues = ['eng.1', 'esp.1', 'ita.1', 'ger.1', 'fra.1', 'uefa.champions', 'ksa.1'];
  const matches: LiveMatchItem[] = [];

  await Promise.all(
    leagues.map(async (lg) => {
      try {
        const r = await fetch(
          `https://site.api.espn.com/apis/site/v2/sports/soccer/${lg}/scoreboard?dates=${todayYmd}`,
          { signal: AbortSignal.timeout(4500) }
        );
        if (!r.ok) return;
        const json = (await r.json()) as { leagues?: { name?: string }[]; events?: Record<string, unknown>[] };
        const leagueName = json.leagues?.[0]?.name || lg.toUpperCase();
        for (const ev of (json.events || []).slice(0, 8)) {
          const evDate = ev.date ? new Date(String(ev.date)) : now;
          const evCairoIso = new Intl.DateTimeFormat('en-CA', {
            timeZone: 'Africa/Cairo',
            year: 'numeric',
            month: '2-digit',
            day: '2-digit'
          }).format(evDate);
          if (evCairoIso !== todayIso) continue;

          const comp = (ev.competitions as Record<string, unknown>[])?.[0];
          const competitors = (comp?.competitors as Record<string, unknown>[]) || [];
          const home = competitors.find((c) => c.homeAway === 'home') as Record<string, unknown> | undefined;
          const away = competitors.find((c) => c.homeAway === 'away') as Record<string, unknown> | undefined;
          const statusObj = (ev.status as Record<string, unknown>)?.type as Record<string, unknown> | undefined;
          if (!home || !away) continue;

          const stateRaw = String(statusObj?.state || 'pre');
          const state: LiveMatchItem['state'] =
            stateRaw === 'in' ? 'in' : stateRaw === 'post' ? 'post' : 'pre';

          const kickoffCairo = evDate.toLocaleTimeString('en-GB', {
            timeZone: 'Africa/Cairo',
            hour: '2-digit',
            minute: '2-digit'
          });

          const hTeam = (home.team as Record<string, unknown>) || {};
          const aTeam = (away.team as Record<string, unknown>) || {};
          const hName = String(hTeam.shortDisplayName || hTeam.abbreviation || '');
          const aName = String(aTeam.shortDisplayName || aTeam.abbreviation || '');
          const homeLogo = String(hTeam.logo || '');
          const awayLogo = String(aTeam.logo || '');
          const hScore = String(home.score ?? '0');
          const aScore = String(away.score ?? '0');
          const clock = state === 'pre' ? kickoffCairo : String(statusObj?.shortDetail || '');

          matches.push({
            home: hName,
            away: aName,
            homeLogo,
            awayLogo,
            score: state === 'pre' ? 'VS' : `${hScore} - ${aScore}`,
            clock,
            state,
            kickoffCairo,
            league: leagueName
          });
        }
      } catch {
        // ignore single league failure
      }
    })
  );

  // Sort: live ('in') first, then upcoming ('pre'), then finished ('post')
  const order = { in: 0, pre: 1, post: 2 };
  matches.sort((a, b) => order[a.state] - order[b.state]);

  const liveCount = matches.filter((m) => m.state === 'in').length;
  const upcomingCount = matches.filter((m) => m.state === 'pre').length;
  const hasImportantMatches = matches.length > 0;

  let bannerLabel = `مباريات ${dayNameAr}`;
  if (liveCount > 0) bannerLabel = `مباشر الآن — ${dayNameAr}`;
  else if (upcomingCount > 0) bannerLabel = `مباريات ${dayNameAr}`;
  else if (matches.length > 0) bannerLabel = `نتائج ${dayNameAr}`;
  else bannerLabel = `X SPORT — ${dayNameAr}`;

  const emptyMessage = `لا يوجد حدث رياضي مهم اليوم (${dayNameAr}) — ترقبوا جدول مباريات ${tomorrowNameAr} حصرياً على قنوات X SPORT`;

  const ticker = hasImportantMatches
    ? matches.slice(0, 20).map((m) => `${m.home} ${m.score} ${m.away} (${m.clock})`).join('   |   ')
    : emptyMessage;

  scoresCache = {
    fetchedAt: Date.now(),
    dayNameAr,
    bannerLabel,
    hasImportantMatches,
    emptyMessage,
    ticker,
    matches: matches.slice(0, 24)
  };
  res.json(scoresCache);
});

// ============================================================
// MULTIVIEW STUDIO (2 / 3 / 4 MATCHES + MULTI-AUDIO REMOTE)
// ============================================================

app.get('/api/multiviews', (_req, res) => {
  const list = listMultiViews();
  res.json(
    list.map((mv) => ({
      ...mv,
      runtime: multiviewEngine.getState(mv.id, mv.slug)
    }))
  );
});

app.post('/api/multiviews', requireRole('admin', 'operator'), (req, res) => {
  const b = req.body || {};
  const id = uuidv4();
  const name = String(b.name || 'X SPORT MULTIVIEW').trim();
  const slug = slugify(b.slug || `${name}-${id.slice(0, 4)}`);
  const now = new Date().toISOString();
  const defaultSlots = [
    { label: 'SPORT 1', url: '', audioTitle: 'SPORT 1 - تعليق عربي' },
    { label: 'SPORT 2', url: '', audioTitle: 'SPORT 2 - تعليق عربي' },
    { label: 'SPORT 3', url: '', audioTitle: 'SPORT 3 - تعليق عربي' },
    { label: 'SPORT 4', url: '', audioTitle: 'SPORT 4 - تعليق عربي' }
  ];
  db.prepare(`
    INSERT INTO multiviews (id, name, slug, layout, brand_title, brand_subtitle, header_title, ticker_text, resolution, video_bitrate, hw_accel, logo_path, slots_json, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '', ?, ?, ?)
  `).run(
    id,
    name,
    slug,
    ['2', '3', '4'].includes(String(b.layout)) ? String(b.layout) : '4',
    String(b.brand_title || 'X SPORT'),
    String(b.brand_subtitle || 'LIVE MULTIVIEW'),
    String(b.header_title || 'مباريات اليوم'),
    String(
      b.ticker_text ||
        'فقط وحصرياً على سيرفر إكس .. يمكنكم مشاهدة أكثر من مباراة في نفس الوقت واختيار صوت المباراة المفضلة لديكم من خلال إعدادات الصوت أو زرار Audio'
    ),
    String(b.resolution || '1920x1080'),
    String(b.video_bitrate || '4500k'),
    String(b.hw_accel || 'cpu_ultrafast'),
    JSON.stringify(b.slots || defaultSlots),
    now,
    now
  );
  res.status(201).json(getMultiViewById(id));
});

app.put('/api/multiviews/:id', requireRole('admin', 'operator'), (req, res) => {
  const existing = getMultiViewById(String(req.params.id));
  if (!existing) return res.status(404).json({ error: 'MultiView غير موجود' });
  const b = req.body || {};
  db.prepare(`
    UPDATE multiviews SET
      name=?, layout=?, brand_title=?, brand_subtitle=?, header_title=?, ticker_text=?,
      resolution=?, video_bitrate=?, abr_enabled=?, hw_accel=?, slots_json=?, updated_at=?
    WHERE id = ?
  `).run(
    b.name !== undefined ? String(b.name) : existing.name,
    b.layout !== undefined ? String(b.layout) : existing.layout,
    b.brand_title !== undefined ? String(b.brand_title) : existing.brand_title,
    b.brand_subtitle !== undefined ? String(b.brand_subtitle) : existing.brand_subtitle,
    b.header_title !== undefined ? String(b.header_title) : existing.header_title,
    b.ticker_text !== undefined ? String(b.ticker_text) : existing.ticker_text,
    b.resolution !== undefined ? String(b.resolution) : existing.resolution,
    b.video_bitrate !== undefined ? String(b.video_bitrate) : existing.video_bitrate,
    b.abr_enabled !== undefined ? (b.abr_enabled ? 1 : 0) : (existing.abr_enabled || 0),
    b.hw_accel !== undefined ? String(b.hw_accel) : existing.hw_accel,
    b.slots !== undefined ? JSON.stringify(b.slots) : existing.slots_json,
    new Date().toISOString(),
    existing.id
  );
  res.json(getMultiViewById(existing.id));
});

app.post('/api/multiviews/:id/start', requireRole('admin', 'operator'), async (req, res) => {
  const mv = getMultiViewById(String(req.params.id));
  if (!mv) return res.status(404).json({ error: 'MultiView غير موجود' });
  const state = await multiviewEngine.start(mv);
  res.json(state);
});

app.post('/api/multiviews/:id/stop', requireRole('admin', 'operator'), (req, res) => {
  multiviewEngine.stop(String(req.params.id));
  res.json({ ok: true });
});

app.delete('/api/multiviews/:id', requireRole('admin'), (req, res) => {
  multiviewEngine.stop(String(req.params.id));
  db.prepare('DELETE FROM multiviews WHERE id = ?').run(String(req.params.id));
  res.json({ ok: true });
});

// ============================================================
// BACKUP & RESTORE
// ============================================================

app.get('/api/backups', requireRole('admin'), (_req, res) => {
  res.json(listBackupFiles());
});

app.post('/api/backups/full', requireRole('admin'), (req, res) => {
  const result = createFullBackup();
  logAudit(req.auth!.username, 'CREATE_BACKUP', result.filename, 'نسخة احتياطية كاملة', req.ip || '');
  res.status(201).json(result);
});

app.get('/api/backups/channel/:id', requireRole('admin'), (req, res) => {
  try {
    res.json(createChannelBackup(String(req.params.id)));
  } catch (err) {
    res.status(404).json({ error: (err as Error).message });
  }
});

app.get('/api/backups/download/:filename', requireRole('admin'), (req, res) => {
  const safeName = path.basename(String(req.params.filename));
  const fullPath = path.join(BACKUPS_DIR, safeName);
  if (!fs.existsSync(fullPath)) return res.status(404).json({ error: 'الملف غير موجود' });
  res.download(fullPath);
});

app.post('/api/backups/restore', requireRole('admin'), (req, res) => {
  try {
    const result = restoreBackupPayload(req.body);
    logAudit(req.auth!.username, 'RESTORE_BACKUP', 'system', JSON.stringify(result), req.ip || '');
    res.json({ ok: true, ...result });
  } catch (err) {
    res.status(400).json({ error: (err as Error).message });
  }
});

// ============================================================
// AI FAST FAMILY CONTENT FILTER (2-Stage 1-Sec Precision + Zero-Wait Cut)
// ============================================================

app.get('/api/content-filter/ai-status', requireRole('admin', 'operator'), (_req, res) => {
  res.json(detectAiEngineStatus());
});

app.post('/api/content-filter/ai-config', requireRole('admin'), (req, res) => {
  if (typeof req.body?.geminiApiKey === 'string') {
    setGeminiFilterApiKey(req.body.geminiApiKey);
  }
  if (typeof req.body?.groqApiKey === 'string') {
    setGroqFilterApiKey(req.body.groqApiKey);
  }
  resetAiEngineCache();
  res.json({ ok: true, status: detectAiEngineStatus() });
});

app.post('/api/content-filter/test-gemini', requireRole('admin', 'operator'), async (req, res) => {
  const key = typeof req.body?.geminiApiKey === 'string' && req.body.geminiApiKey.trim() ? req.body.geminiApiKey.trim() : undefined;
  const result = await testGeminiApiKeyLive(key);
  res.json(result);
});

app.post('/api/content-filter/test-groq', requireRole('admin', 'operator'), async (req, res) => {
  const key = typeof req.body?.groqApiKey === 'string' && req.body.groqApiKey.trim() ? req.body.groqApiKey.trim() : undefined;
  const result = await testGroqApiKeyLive(key);
  res.json(result);
});

app.get('/api/content-filter/list', requireRole('admin', 'operator'), (_req, res) => {
  res.json({
    ai: detectAiEngineStatus(),
    items: listMediaWithFilters()
  });
});

app.post('/api/content-filter/scan/:mediaId', requireRole('admin', 'operator'), async (req, res) => {
  try {
    const sens = req.body?.sensitivity === 'low' || req.body?.sensitivity === 'strict' ? req.body.sensitivity : 'medium';
    const result = await scanMediaFast(String(req.params.mediaId), sens);
    logAudit(req.auth!.username, 'SCAN_CONTENT_FILTER', String(req.params.mediaId), `sensitivity=${sens}`, req.ip || '');
    res.json({ ok: true, filter: result, ai: detectAiEngineStatus() });
  } catch (err) {
    res.status(400).json({ error: (err as Error).message });
  }
});

app.put('/api/content-filter/:mediaId', requireRole('admin', 'operator'), (req, res) => {
  try {
    const ranges = Array.isArray(req.body?.ranges) ? (req.body.ranges as CutRange[]) : [];
    const sens = req.body?.sensitivity === 'low' || req.body?.sensitivity === 'strict' ? req.body.sensitivity : 'medium';
    const result = saveMediaFilterRanges(String(req.params.mediaId), ranges, sens);
    logAudit(req.auth!.username, 'SAVE_CONTENT_FILTER', String(req.params.mediaId), `ranges=${ranges.length}`, req.ip || '');
    res.json({ ok: true, filter: result });
  } catch (err) {
    res.status(400).json({ error: (err as Error).message });
  }
});

app.post('/api/content-filter/:mediaId/import-timestamps', requireRole('admin', 'operator'), (req, res) => {
  try {
    const raw = String(req.body?.text || '');
    const parsed = parseManualTimestamps(raw);
    if (parsed.length === 0) {
      return res.status(400).json({ error: 'لم يتم العثور على توقيتات صالحة — استخدم صيغة مثل 00:14:20 - 00:15:10' });
    }
    const existing = listMediaWithFilters().find((m) => m.id === String(req.params.mediaId))?.filter.ranges || [];
    const merged = [...existing, ...parsed];
    const result = saveMediaFilterRanges(String(req.params.mediaId), merged, 'medium');
    res.json({ ok: true, added: parsed.length, filter: result });
  } catch (err) {
    res.status(400).json({ error: (err as Error).message });
  }
});

app.post('/api/content-filter/:mediaId/export-clean', requireRole('admin', 'operator'), async (req, res) => {
  try {
    const result = await exportCleanMovieCopy(String(req.params.mediaId));
    logAudit(req.auth!.username, 'EXPORT_CLEAN_MOVIE', String(req.params.mediaId), result.cleanFilePath, req.ip || '');
    res.json({ ok: true, ...result });
  } catch (err) {
    res.status(400).json({ error: (err as Error).message });
  }
});

app.delete('/api/content-filter/:mediaId', requireRole('admin', 'operator'), (req, res) => {
  clearMediaFilter(String(req.params.mediaId));
  res.json({ ok: true });
});

app.post('/api/content-filter/folder-files', requireRole('admin', 'operator'), (req, res) => {
  try {
    const dir = String(req.body?.inputDir || '').trim();
    const videos = listFolderVideosOnly(dir);
    res.json({ ok: true, inputDir: dir, videos });
  } catch (err) {
    res.status(400).json({ error: (err as Error).message });
  }
});

app.post('/api/content-filter/job/start', requireRole('admin', 'operator'), (req, res) => {
  try {
    const inputDir = String(req.body?.inputDir || '').trim();
    const outputDir = String(req.body?.outputDir || '').trim();
    const sens = req.body?.sensitivity === 'low' || req.body?.sensitivity === 'strict' ? req.body.sensitivity : 'medium';
    const selectedFiles = Array.isArray(req.body?.selectedFiles) ? (req.body.selectedFiles as string[]) : undefined;
    const engineMode =
      req.body?.engineMode === 'hybrid_zero_429' ||
      req.body?.engineMode === 'gemini_only_2s' ||
      req.body?.engineMode === 'gemini_groq_verify' ||
      req.body?.engineMode === 'local_only'
        ? req.body.engineMode
        : 'hybrid_zero_429';
    const job = startFolderFilterJob(inputDir, outputDir, sens, selectedFiles, engineMode);
    logAudit(req.auth!.username, 'START_FOLDER_FILTER_JOB', inputDir, `output=${job.outputDir}, files=${job.totalFiles}`, req.ip || '');
    res.json({ ok: true, job });
  } catch (err) {
    res.status(400).json({ error: (err as Error).message });
  }
});

app.post('/api/content-filter/job/stop', requireRole('admin', 'operator'), (_req, res) => {
  const job = stopFolderFilterJob();
  res.json({ ok: true, job });
});

app.get('/api/content-filter/job/status', requireRole('admin', 'operator'), (_req, res) => {
  res.json({ ok: true, job: getFolderFilterJobStatus(), ai: detectAiEngineStatus() });
});

app.post('/api/content-filter/job/clear', requireRole('admin', 'operator'), (_req, res) => {
  try {
    res.json({ ok: true, job: resetFolderFilterJobState() });
  } catch (err) {
    res.status(400).json({ error: (err as Error).message });
  }
});

app.post('/api/content-filter/clear-output', requireRole('admin', 'operator'), (req, res) => {
  try {
    const dir = String(req.body?.outputDir || '').trim();
    if (!dir) return res.status(400).json({ error: 'حدد مجلد OUTPUT أولاً' });
    const result = clearOutputFolderFiles(dir);
    logAudit(req.auth!.username, 'CLEAR_FILTER_OUTPUT', dir, `deleted=${result.deletedCount}`, req.ip || '');
    res.json({ ok: true, ...result });
  } catch (err) {
    res.status(400).json({ error: (err as Error).message });
  }
});

// Local / Desktop / Drives Visual Folder Browser (works on Windows RDP & Ubuntu!)
app.get('/api/fs/browse', requireRole('admin', 'operator'), (req, res) => {
  try {
    const requested = String(req.query.dir || '').trim();
    const homeDir = process.env.USERPROFILE || process.env.HOME || '';
    const desktopDir = homeDir ? path.join(homeDir, 'Desktop') : '';
    const shortcuts: { label: string; path: string }[] = [];

    if (desktopDir && fs.existsSync(desktopDir)) {
      shortcuts.push({ label: '🖥️ سطح المكتب (Desktop)', path: desktopDir });
    }
    if (process.platform === 'win32') {
      for (const letter of 'CDEFGHIJKLMNOPQRSTUVWXYZ') {
        const drv = `${letter}:\\`;
        try {
          if (fs.existsSync(drv)) shortcuts.push({ label: `💾 القرص ${letter}:`, path: drv });
        } catch {
          // ignore
        }
      }
    } else {
      for (const p of ['/mnt', '/media', '/home', '/opt', '/']) {
        if (fs.existsSync(p)) shortcuts.push({ label: `📁 ${p}`, path: p });
      }
    }

    const currentDir = requested && fs.existsSync(requested) ? requested : desktopDir && fs.existsSync(desktopDir) ? desktopDir : shortcuts[0]?.path || process.cwd();
    const parentDir = path.dirname(currentDir);
    const dirs: { name: string; path: string }[] = [];
    let videoCount = 0;
    const videoExts = new Set(['.mp4', '.mkv', '.mov', '.ts', '.webm', '.avi', '.m4v']);

    try {
      const entries = fs.readdirSync(currentDir, { withFileTypes: true });
      for (const e of entries) {
        if (e.name.startsWith('.') || e.name.startsWith('$')) continue;
        const full = path.join(currentDir, e.name);
        if (e.isDirectory()) {
          dirs.push({ name: e.name, path: full });
        } else if (e.isFile() && videoExts.has(path.extname(e.name).toLowerCase())) {
          videoCount++;
        }
      }
    } catch {
      // permission denied on system folder
    }

    dirs.sort((a, b) => a.name.localeCompare(b.name));
    res.json({
      currentDir,
      parentDir: parentDir !== currentDir ? parentDir : null,
      videoCount,
      shortcuts,
      dirs: dirs.slice(0, 200)
    });
  } catch (err) {
    res.status(400).json({ error: (err as Error).message });
  }
});

// Serve Built Frontend in Production
const clientDistDir = path.join(ROOT_DIR, 'client', 'dist');
if (fs.existsSync(clientDistDir)) {
  app.use(express.static(clientDistDir));
  app.get('*', (req, res, next) => {
    if (
      req.path.startsWith('/api') ||
      req.path.startsWith('/live') ||
      req.path.startsWith('/hls') ||
      req.path.startsWith('/uploads') ||
      req.path.startsWith('/packages')
    ) {
      return next();
    }
    res.sendFile(path.join(clientDistDir, 'index.html'));
  });
}

// ============================================================
// HTTP + WEBSOCKET SERVER + AUTO-RECOVERY BOOT
// ============================================================

const server = http.createServer(app);
const wss = new WebSocketServer({ server, path: '/ws' });

function broadcastWs(payload: unknown): void {
  const data = JSON.stringify(payload);
  for (const client of wss.clients) {
    if (client.readyState === 1) client.send(data);
  }
}

wss.on('connection', (ws) => {
  ws.send(JSON.stringify({ type: 'states', data: playoutManager.getStates() }));
});

playoutManager.on('state', (state) => broadcastWs({ type: 'state', data: state }));
playoutManager.on('log', (entry) => broadcastWs({ type: 'log', data: entry }));

recoveryEngine.start();
autoMountAllOnBoot().catch(() => {});

server.listen(PORT, '0.0.0.0', () => {
  console.log(`\n🎬 XIPTV STUDIO Enterprise v2.0 running on http://0.0.0.0:${PORT}`);
  console.log(`📺 M3U Playlist: http://localhost:${PORT}/playlist.m3u`);
  console.log(`📅 XMLTV EPG:    http://localhost:${PORT}/epg.xml`);
  console.log(`🔐 Default Login: admin / xiptv2026\n`);
});

process.on('SIGINT', () => {
  recoveryEngine.stop();
  multiviewEngine.stopAll();
  playoutManager.stopAll();
  process.exit(0);
});

process.on('SIGTERM', () => {
  recoveryEngine.stop();
  multiviewEngine.stopAll();
  playoutManager.stopAll();
  process.exit(0);
});
