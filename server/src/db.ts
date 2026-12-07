import crypto from 'node:crypto';
import os from 'node:os';
import { DatabaseSync } from 'node:sqlite';
import { v4 as uuidv4 } from 'uuid';
import { DB_PATH, ensureStorageDirs } from './paths.js';
import type {
  AlertItem,
  ApiKey,
  AuditLog,
  Channel,
  ChannelPackage,
  MediaItem,
  OverlayTemplate,
  PreprocessJob,
  ScheduleItem,
  ServerNode,
  User
} from './types.js';

ensureStorageDirs();

export const db = new DatabaseSync(DB_PATH);
db.exec('PRAGMA journal_mode = WAL;');
db.exec('PRAGMA foreign_keys = ON;');

function hashPasswordSync(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

function safeAddColumn(table: string, column: string, definition: string): void {
  const cols = db.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[];
  if (!cols.some((c) => c.name === column)) {
    db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition};`);
  }
}

db.exec(`
  CREATE TABLE IF NOT EXISTS packages (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    slug TEXT UNIQUE NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    color TEXT NOT NULL DEFAULT '#6366F1',
    sort_order INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS channels (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    slug TEXT UNIQUE NOT NULL,
    mode TEXT NOT NULL DEFAULT 'playout',
    category TEXT NOT NULL DEFAULT 'أفلام ومسلسلات',
    epg_id TEXT NOT NULL DEFAULT '',
    resolution TEXT NOT NULL DEFAULT '1280x720',
    fps INTEGER NOT NULL DEFAULT 25,
    video_bitrate TEXT NOT NULL DEFAULT '2800k',
    audio_bitrate TEXT NOT NULL DEFAULT '128k',
    hw_accel TEXT NOT NULL DEFAULT 'cpu_ultrafast',
    logo_path TEXT NOT NULL DEFAULT '',
    logo_position TEXT NOT NULL DEFAULT 'top-right',
    logo_scale INTEGER NOT NULL DEFAULT 140,
    logo_opacity REAL NOT NULL DEFAULT 0.9,
    logo_margin INTEGER NOT NULL DEFAULT 24,
    ticker_enabled INTEGER NOT NULL DEFAULT 0,
    ticker_text TEXT NOT NULL DEFAULT '',
    ticker_bg_color TEXT NOT NULL DEFAULT '#0F172A',
    ticker_text_color TEXT NOT NULL DEFAULT '#FFFFFF',
    ticker_speed INTEGER NOT NULL DEFAULT 90,
    rtmp_enabled INTEGER NOT NULL DEFAULT 0,
    rtmp_url TEXT NOT NULL DEFAULT '',
    ad_interval INTEGER NOT NULL DEFAULT 1,
    ts_video_url TEXT NOT NULL DEFAULT '',
    ts_audio_url TEXT NOT NULL DEFAULT '',
    ts_audio_delay_ms INTEGER NOT NULL DEFAULT 0,
    ts_keep_orig_audio INTEGER NOT NULL DEFAULT 0,
    ts_orig_volume REAL NOT NULL DEFAULT 0.2,
    ts_audio_volume REAL NOT NULL DEFAULT 1.0,
    ts_match_title TEXT NOT NULL DEFAULT '',
    auto_start INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS media_items (
    id TEXT PRIMARY KEY,
    title TEXT NOT NULL,
    type TEXT NOT NULL DEFAULT 'movie',
    source_type TEXT NOT NULL DEFAULT 'upload',
    source_path TEXT NOT NULL,
    duration REAL NOT NULL DEFAULT 0,
    width INTEGER NOT NULL DEFAULT 0,
    height INTEGER NOT NULL DEFAULT 0,
    codec TEXT NOT NULL DEFAULT '',
    size_bytes INTEGER NOT NULL DEFAULT 0,
    thumbnail TEXT NOT NULL DEFAULT '',
    description TEXT NOT NULL DEFAULT '',
    category TEXT NOT NULL DEFAULT 'عام',
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS schedule_items (
    id TEXT PRIMARY KEY,
    channel_id TEXT NOT NULL,
    media_id TEXT NOT NULL,
    position INTEGER NOT NULL,
    scheduled_time TEXT NOT NULL DEFAULT '',
    enabled INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL,
    FOREIGN KEY (channel_id) REFERENCES channels(id) ON DELETE CASCADE,
    FOREIGN KEY (media_id) REFERENCES media_items(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS overlay_templates (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    config_json TEXT NOT NULL,
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS schedule_templates (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    items_json TEXT NOT NULL,
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS preprocess_jobs (
    id TEXT PRIMARY KEY,
    channel_id TEXT NOT NULL DEFAULT '',
    media_id TEXT NOT NULL,
    media_title TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL DEFAULT 'queued',
    progress INTEGER NOT NULL DEFAULT 0,
    eta_seconds INTEGER NOT NULL DEFAULT 0,
    output_path TEXT NOT NULL DEFAULT '',
    output_size_bytes INTEGER NOT NULL DEFAULT 0,
    error_message TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS nodes (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    host TEXT NOT NULL,
    port INTEGER NOT NULL DEFAULT 8444,
    role TEXT NOT NULL DEFAULT 'worker',
    max_channels INTEGER NOT NULL DEFAULT 20,
    status TEXT NOT NULL DEFAULT 'online',
    api_key TEXT NOT NULL DEFAULT '',
    cpu_cores INTEGER NOT NULL DEFAULT 4,
    gpu_name TEXT NOT NULL DEFAULT 'CPU Only',
    last_heartbeat TEXT NOT NULL,
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS users (
    id TEXT PRIMARY KEY,
    username TEXT UNIQUE NOT NULL,
    password_hash TEXT NOT NULL,
    role TEXT NOT NULL DEFAULT 'admin',
    totp_enabled INTEGER NOT NULL DEFAULT 0,
    totp_secret TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS api_keys (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    key_hash TEXT NOT NULL,
    key_prefix TEXT NOT NULL,
    role TEXT NOT NULL DEFAULT 'admin',
    created_at TEXT NOT NULL,
    last_used_at TEXT NOT NULL DEFAULT ''
  );

  CREATE TABLE IF NOT EXISTS audit_logs (
    id TEXT PRIMARY KEY,
    actor TEXT NOT NULL,
    action TEXT NOT NULL,
    target TEXT NOT NULL DEFAULT '',
    details TEXT NOT NULL DEFAULT '',
    ip TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS alerts (
    id TEXT PRIMARY KEY,
    severity TEXT NOT NULL DEFAULT 'info',
    category TEXT NOT NULL DEFAULT 'system',
    title TEXT NOT NULL,
    message TEXT NOT NULL,
    channel_id TEXT NOT NULL DEFAULT '',
    acknowledged INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS settings (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
  );
`);

// ---- Non-destructive migrations to preserve existing data ----
safeAddColumn('channels', 'channel_type', "TEXT NOT NULL DEFAULT 'movies'");
safeAddColumn('channels', 'package_id', "TEXT NOT NULL DEFAULT ''");
safeAddColumn('channels', 'description', "TEXT NOT NULL DEFAULT ''");
safeAddColumn('channels', 'video_codec', "TEXT NOT NULL DEFAULT 'h264'");
safeAddColumn('channels', 'audio_codec', "TEXT NOT NULL DEFAULT 'aac'");
safeAddColumn('channels', 'quality_preset', "TEXT NOT NULL DEFAULT 'balanced'");
safeAddColumn('channels', 'abr_enabled', 'INTEGER NOT NULL DEFAULT 0');
safeAddColumn('channels', 'cpu_threads', 'INTEGER NOT NULL DEFAULT 0');
safeAddColumn('channels', 'playback_mode', "TEXT NOT NULL DEFAULT 'loop'");
safeAddColumn('channels', 'is_saved_channel', 'INTEGER NOT NULL DEFAULT 0');
safeAddColumn('channels', 'backup_source_url', "TEXT NOT NULL DEFAULT ''");
safeAddColumn('channels', 'stream_token_required', 'INTEGER NOT NULL DEFAULT 0');
safeAddColumn('channels', 'stream_token', "TEXT NOT NULL DEFAULT ''");
safeAddColumn('channels', 'node_id', "TEXT NOT NULL DEFAULT 'primary-node'");
safeAddColumn('channels', 'logo_x', 'INTEGER NOT NULL DEFAULT -1');
safeAddColumn('channels', 'logo_y', 'INTEGER NOT NULL DEFAULT -1');
safeAddColumn('channels', 'logo_animation', "TEXT NOT NULL DEFAULT 'none'");
safeAddColumn('channels', 'delogo_x', 'REAL NOT NULL DEFAULT 0');
safeAddColumn('channels', 'delogo_y', 'REAL NOT NULL DEFAULT 0');
safeAddColumn('channels', 'delogo_w', 'REAL NOT NULL DEFAULT 0');
safeAddColumn('channels', 'delogo_h', 'REAL NOT NULL DEFAULT 0');
safeAddColumn('channels', 'overlay_show_now', 'INTEGER NOT NULL DEFAULT 0');
safeAddColumn('channels', 'overlay_show_next', 'INTEGER NOT NULL DEFAULT 0');
safeAddColumn('channels', 'overlay_show_live', 'INTEGER NOT NULL DEFAULT 0');
safeAddColumn('channels', 'overlay_watermark', "TEXT NOT NULL DEFAULT ''");
safeAddColumn('channels', 'timer_enabled', 'INTEGER NOT NULL DEFAULT 0');
safeAddColumn('channels', 'timer_mode', "TEXT NOT NULL DEFAULT 'remaining'");
safeAddColumn('channels', 'timer_show_last_mins', 'INTEGER NOT NULL DEFAULT 0');
safeAddColumn('channels', 'timer_position', "TEXT NOT NULL DEFAULT 'bottom-left'");
safeAddColumn('channels', 'timer_style', "TEXT NOT NULL DEFAULT 'pill'");
safeAddColumn('channels', 'timer_bg_color', "TEXT NOT NULL DEFAULT '#0F172A'");
safeAddColumn('channels', 'timer_text_color', "TEXT NOT NULL DEFAULT '#F59E0B'");
safeAddColumn('channels', 'timer_label', "TEXT NOT NULL DEFAULT 'القادم بعد'");

safeAddColumn('media_items', 'poster_url', "TEXT NOT NULL DEFAULT ''");
safeAddColumn('media_items', 'year', "TEXT NOT NULL DEFAULT ''");
safeAddColumn('media_items', 'season', 'INTEGER NOT NULL DEFAULT 0');
safeAddColumn('media_items', 'episode', 'INTEGER NOT NULL DEFAULT 0');
safeAddColumn('media_items', 'audio_tracks', "TEXT NOT NULL DEFAULT 'AAC Stereo'");
safeAddColumn('media_items', 'subtitles', "TEXT NOT NULL DEFAULT ''");
safeAddColumn('media_items', 'source_status', "TEXT NOT NULL DEFAULT 'ok'");
safeAddColumn('media_items', 'tmdb_id', "TEXT NOT NULL DEFAULT ''");
safeAddColumn('media_items', 'preprocessed_path', "TEXT NOT NULL DEFAULT ''");
safeAddColumn('media_items', 'preprocessed_hash', "TEXT NOT NULL DEFAULT ''");

safeAddColumn('schedule_items', 'day_of_week', "TEXT NOT NULL DEFAULT 'daily'");
safeAddColumn('schedule_items', 'timezone', "TEXT NOT NULL DEFAULT 'Africa/Cairo'");

// ---- XIPTV CINEMA STUDIO — ULTIMATE BROADCAST EDITION Migrations ----
safeAddColumn('channels', 'broadcast_mode', "TEXT NOT NULL DEFAULT 'hybrid'");
safeAddColumn('channels', 'cinema_cycle_json', "TEXT NOT NULL DEFAULT ''");
safeAddColumn('channels', 'coming_next_overlay_json', "TEXT NOT NULL DEFAULT ''");
safeAddColumn('channels', 'subtitle_config_json', "TEXT NOT NULL DEFAULT ''");

safeAddColumn('media_items', 'title_en', "TEXT NOT NULL DEFAULT ''");
safeAddColumn('media_items', 'rating', "TEXT NOT NULL DEFAULT '8.2'");
safeAddColumn('media_items', 'backdrop_url', "TEXT NOT NULL DEFAULT ''");
safeAddColumn('media_items', 'trailer_url', "TEXT NOT NULL DEFAULT ''");

db.exec(`
  CREATE TABLE IF NOT EXISTS cinema_templates (
    id TEXT PRIMARY KEY,
    key TEXT NOT NULL UNIQUE,
    name TEXT NOT NULL,
    category TEXT NOT NULL DEFAULT 'coming_next',
    genre_match TEXT NOT NULL DEFAULT '',
    accent_color TEXT NOT NULL DEFAULT '#DC2626',
    bg_color TEXT NOT NULL DEFAULT '#09090B',
    text_color TEXT NOT NULL DEFAULT '#FFFFFF',
    badge_text TEXT NOT NULL DEFAULT 'COMING NEXT',
    layers_json TEXT NOT NULL DEFAULT '[]',
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS rendered_assets (
    id TEXT PRIMARY KEY,
    cache_hash TEXT NOT NULL UNIQUE,
    channel_id TEXT NOT NULL,
    asset_type TEXT NOT NULL,
    title TEXT NOT NULL,
    file_path TEXT NOT NULL,
    public_url TEXT NOT NULL,
    duration REAL NOT NULL DEFAULT 0,
    status TEXT NOT NULL DEFAULT 'ready',
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS remote_storages (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    host TEXT NOT NULL,
    port INTEGER NOT NULL DEFAULT 22,
    username TEXT NOT NULL,
    auth_type TEXT NOT NULL DEFAULT 'password',
    secret_enc TEXT NOT NULL DEFAULT '',
    remote_path TEXT NOT NULL,
    mount_path TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'unmounted',
    last_error TEXT NOT NULL DEFAULT '',
    auto_mount INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL
  );
`);

function seedCinemaTemplates(): void {
  const count = (db.prepare('SELECT COUNT(*) as c FROM cinema_templates').get() as { c: number }).c;
  if (count > 0) return;
  const now = new Date().toISOString();
  const ins = db.prepare(`
    INSERT OR IGNORE INTO cinema_templates
    (id, key, name, category, genre_match, accent_color, bg_color, text_color, badge_text, layers_json, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  const defaults = [
    ['tpl-hollywood', 'hollywood_premiere', 'Hollywood Premiere', 'coming_next', 'premiere,drama,sci-fi', '#DC2626', '#09090B', '#FFFFFF', 'HOLLYWOOD PREMIERE', JSON.stringify([{ id: 'l1', type: 'badge', text: 'COMING NEXT • {{channel_name}}', x: 6, y: 8, size: 22, color: '#DC2626' }, { id: 'l2', type: 'title', text: '{{next_movie}}', x: 6, y: 38, size: 54, color: '#FFFFFF' }, { id: 'l3', type: 'meta', text: '{{year}}  •  ★ {{rating}}  •  {{showtime}}', x: 6, y: 58, size: 24, color: '#E2E8F0' }])],
    ['tpl-redcarpet', 'red_carpet', 'Red Carpet', 'coming_next', 'romance,awards', '#E11D48', '#110408', '#FFF1F2', 'RED CARPET EXCLUSIVE', '[]'],
    ['tpl-darkcinema', 'dark_cinema', 'Dark Cinema', 'coming_next', 'thriller,crime,mystery', '#B91C1C', '#050507', '#F8FAFC', 'DARK CINEMA', '[]'],
    ['tpl-action', 'action_edition', 'Action Edition', 'coming_next', 'action,adventure,أكشن', '#EF4444', '#0A0A0C', '#FFFFFF', 'NON-STOP ACTION', '[]'],
    ['tpl-horror', 'horror_edition', 'Horror Edition', 'coming_next', 'horror,رعب', '#991B1B', '#030305', '#FEE2E2', 'HORROR NIGHT', '[]'],
    ['tpl-arabic', 'arabic_cinema', 'Arabic Cinema', 'coming_next', 'arabic,عربي,دراما', '#D97706', '#0C0A09', '#FFFBEB', 'سينما عربية • بعد قليل', '[]'],
    ['tpl-metallic', 'luxury_metallic', 'Luxury Metallic', 'coming_next', 'classic,vip', '#CBD5E1', '#09090B', '#F8FAFC', 'XIPTV LUXURY', '[]'],
    ['tpl-minimal', 'minimal_cinema', 'Minimal Cinema', 'coming_next', 'comedy,family,كوميدي', '#F43F5E', '#0F1115', '#FFFFFF', 'UP NEXT', '[]']
  ];
  for (const row of defaults) {
    ins.run(...row, now);
  }
}
seedCinemaTemplates();

function seedEnterpriseDefaults(): void {
  const now = new Date().toISOString();

  // 1. Seed 8 Official XIPTV Packages
  const pkgCount = (db.prepare('SELECT COUNT(*) as c FROM packages').get() as { c: number }).c;
  if (pkgCount === 0) {
    const insPkg = db.prepare(
      'INSERT INTO packages (id, name, slug, description, color, sort_order, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)'
    );
    const defaultPackages = [
      ['XIPTV CINEMA', 'xiptv-cinema', 'باقة الأفلام الحصرية والسينما العالمية والعربية', '#6366F1'],
      ['XIPTV SERIES', 'xiptv-series', 'باقة المسلسلات والدراما المتواصلة 24/7', '#8B5CF6'],
      ['XIPTV KIDS', 'xiptv-kids', 'باقة أفلام الكرتون والأنيميشن للأطفال', '#06B6D4'],
      ['XIPTV ACTION', 'xiptv-action', 'أقوى أفلام الأكشن والإثارة', '#EF4444'],
      ['XIPTV HORROR', 'xiptv-horror', 'عالم الرعب والغموض الليلي', '#991B1B'],
      ['XIPTV COMEDY', 'xiptv-comedy', 'أفلام ومسرحيات الكوميديا', '#F59E0B'],
      ['XIPTV RAMADAN', 'xiptv-ramadan', 'باقة مسلسلات وبرامج رمضان', '#10B981'],
      ['XIPTV CLASSIC', 'xiptv-classic', 'كلاسيكيات الزمن الجميل والأبيض والأسود', '#64748B']
    ];
    defaultPackages.forEach(([name, slug, desc, color], idx) => {
      insPkg.run(uuidv4(), name, slug, desc, color, idx, now);
    });
  }

  // 2. Seed Primary Local Node
  const nodeCount = (db.prepare('SELECT COUNT(*) as c FROM nodes').get() as { c: number }).c;
  if (nodeCount === 0) {
    db.prepare(
      'INSERT INTO nodes (id, name, host, port, role, max_channels, status, api_key, cpu_cores, gpu_name, last_heartbeat, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
    ).run(
      'primary-node',
      'XIPTV Primary Master Node',
      '127.0.0.1',
      Number(process.env.PORT || 8444),
      'primary',
      25,
      'online',
      '',
      os.cpus().length,
      'Auto-Detecting',
      now,
      now
    );
  }

  // 3. Seed Default Admin User (admin / xiptv2026)
  const userCount = (db.prepare('SELECT COUNT(*) as c FROM users').get() as { c: number }).c;
  if (userCount === 0) {
    db.prepare(
      'INSERT INTO users (id, username, password_hash, role, totp_enabled, totp_secret, created_at) VALUES (?, ?, ?, ?, 0, ?, ?)'
    ).run(uuidv4(), 'admin', hashPasswordSync('xiptv2026'), 'admin', '', now);
  }

  // 4. Seed Default Overlay Template
  const tplCount = (db.prepare('SELECT COUNT(*) as c FROM overlay_templates').get() as { c: number }).c;
  if (tplCount === 0) {
    db.prepare(
      'INSERT INTO overlay_templates (id, name, config_json, created_at) VALUES (?, ?, ?, ?)'
    ).run(
      uuidv4(),
      'XIPTV Cinema Gold Broadcast',
      JSON.stringify({
        logo_position: 'top-right',
        logo_scale: 145,
        logo_opacity: 0.92,
        logo_margin: 24,
        ticker_enabled: 1,
        ticker_bg_color: '#0B1120',
        ticker_text_color: '#F8FAFC',
        overlay_show_live: 1,
        overlay_show_now: 1,
        timer_enabled: 1,
        timer_mode: 'remaining',
        timer_style: 'pill',
        timer_position: 'bottom-left'
      }),
      now
    );
  }

  // 5. Seed Initial Channels if DB is brand new
  const chCount = (db.prepare('SELECT COUNT(*) as c FROM channels').get() as { c: number }).c;
  if (chCount === 0) {
    const cinemaPkg = db.prepare("SELECT id FROM packages WHERE slug = 'xiptv-cinema'").get() as
      | { id: string }
      | undefined;

    const insertChannel = db.prepare(`
      INSERT INTO channels (
        id, name, slug, mode, channel_type, package_id, description, category, epg_id,
        resolution, fps, video_bitrate, audio_bitrate, hw_accel,
        logo_position, logo_scale, logo_opacity, logo_margin,
        ticker_enabled, ticker_text, ticker_bg_color, ticker_text_color, ticker_speed,
        overlay_show_live, overlay_show_now, timer_enabled, timer_mode,
        ts_match_title, ts_audio_delay_ms, ts_keep_orig_audio, ts_orig_volume, ts_audio_volume,
        created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    insertChannel.run(
      uuidv4(),
      'XIPTV Cinema 1',
      'xiptv-cinema-1',
      'playout',
      'movies',
      cinemaPkg?.id || '',
      'قناة أفلام حصرية 24/7 مع فواصل وإعلانات و EPG تلقائي',
      'XIPTV CINEMA',
      'xiptv.cinema1',
      '1280x720',
      25,
      '3000k',
      '128k',
      'cpu_ultrafast',
      'top-right',
      140,
      0.9,
      24,
      1,
      'مرحباً بكم في XIPTV Cinema 1 — أقوى الأفلام الحصرية على مدار 24 ساعة',
      '#0B1120',
      '#F8FAFC',
      90,
      1,
      1,
      1,
      'remaining',
      '',
      0,
      0,
      0.2,
      1.0,
      now,
      now
    );

    insertChannel.run(
      uuidv4(),
      'XIPTV Sports 4K Sync',
      'xiptv-sports-sync',
      'timeshift_mux',
      'live',
      '',
      'قناة مباريات 4K أجنبية مدمجة مع تعليق عربي متزامن لحظياً (Auto-Sync OCR)',
      'XIPTV SPORTS',
      'xiptv.sports1',
      '1920x1080',
      30,
      '4500k',
      '192k',
      'cpu_ultrafast',
      'top-left',
      135,
      0.92,
      24,
      1,
      'بث مباشر بتقنية Time-Shift — صورة فائقة الجودة + تعليق عربي متزامن عبر XIPTV STUDIO',
      '#991B1B',
      '#FFFFFF',
      95,
      1,
      0,
      0,
      'remaining',
      'مباراة اليوم المباشرة — تعليق عربي',
      1500,
      1,
      0.18,
      1.0,
      now,
      now
    );
  }
}

seedEnterpriseDefaults();

// ---- Helper Queries ----

export function listPackages(): ChannelPackage[] {
  return db.prepare('SELECT * FROM packages ORDER BY sort_order ASC, created_at ASC').all() as unknown as ChannelPackage[];
}

export function getPackageBySlug(slug: string): ChannelPackage | undefined {
  return db.prepare('SELECT * FROM packages WHERE slug = ?').get(slug) as unknown as ChannelPackage | undefined;
}

export function listChannels(): Channel[] {
  return db.prepare('SELECT * FROM channels ORDER BY created_at ASC').all() as unknown as Channel[];
}

export function getChannelById(id: string): Channel | undefined {
  return db.prepare('SELECT * FROM channels WHERE id = ?').get(id) as unknown as Channel | undefined;
}

export function getChannelBySlug(slug: string): Channel | undefined {
  return db.prepare('SELECT * FROM channels WHERE slug = ?').get(slug) as unknown as Channel | undefined;
}

export function listMedia(type?: string): MediaItem[] {
  if (type && type !== 'all') {
    return db
      .prepare('SELECT * FROM media_items WHERE type = ? ORDER BY created_at DESC')
      .all(type) as unknown as MediaItem[];
  }
  return db.prepare('SELECT * FROM media_items ORDER BY created_at DESC').all() as unknown as MediaItem[];
}

export function getMediaById(id: string): MediaItem | undefined {
  return db.prepare('SELECT * FROM media_items WHERE id = ?').get(id) as unknown as MediaItem | undefined;
}

export function getChannelSchedule(channelId: string): ScheduleItem[] {
  const rows = db
    .prepare(
      `SELECT s.*,
              m.title as m_title, m.type as m_type, m.source_type as m_source_type,
              m.source_path as m_source_path, m.duration as m_duration,
              m.width as m_width, m.height as m_height, m.codec as m_codec,
              m.size_bytes as m_size_bytes, m.thumbnail as m_thumbnail,
              m.poster_url as m_poster_url, m.year as m_year,
              m.season as m_season, m.episode as m_episode,
              m.audio_tracks as m_audio_tracks, m.subtitles as m_subtitles,
              m.source_status as m_source_status, m.tmdb_id as m_tmdb_id,
              m.preprocessed_path as m_preprocessed_path, m.preprocessed_hash as m_preprocessed_hash,
              m.description as m_description, m.category as m_category,
              m.created_at as m_created_at
       FROM schedule_items s
       JOIN media_items m ON m.id = s.media_id
       WHERE s.channel_id = ?
       ORDER BY s.position ASC`
    )
    .all(channelId) as Record<string, unknown>[];

  return rows.map((r) => ({
    id: r.id as string,
    channel_id: r.channel_id as string,
    media_id: r.media_id as string,
    position: r.position as number,
    scheduled_time: r.scheduled_time as string,
    day_of_week: (r.day_of_week as string) || 'daily',
    timezone: (r.timezone as string) || 'Africa/Cairo',
    enabled: r.enabled as number,
    created_at: r.created_at as string,
    media: {
      id: r.media_id as string,
      title: r.m_title as string,
      type: r.m_type as MediaItem['type'],
      source_type: r.m_source_type as MediaItem['source_type'],
      source_path: r.m_source_path as string,
      duration: r.m_duration as number,
      width: r.m_width as number,
      height: r.m_height as number,
      codec: r.m_codec as string,
      size_bytes: r.m_size_bytes as number,
      thumbnail: r.m_thumbnail as string,
      poster_url: (r.m_poster_url as string) || '',
      year: (r.m_year as string) || '',
      season: Number(r.m_season || 0),
      episode: Number(r.m_episode || 0),
      audio_tracks: (r.m_audio_tracks as string) || 'AAC Stereo',
      subtitles: (r.m_subtitles as string) || '',
      source_status: (r.m_source_status as MediaItem['source_status']) || 'ok',
      tmdb_id: (r.m_tmdb_id as string) || '',
      preprocessed_path: (r.m_preprocessed_path as string) || '',
      preprocessed_hash: (r.m_preprocessed_hash as string) || '',
      description: r.m_description as string,
      category: r.m_category as string,
      created_at: r.m_created_at as string
    }
  }));
}

export function listOverlayTemplates(): OverlayTemplate[] {
  return db.prepare('SELECT * FROM overlay_templates ORDER BY created_at DESC').all() as unknown as OverlayTemplate[];
}

export function listPreprocessJobs(): PreprocessJob[] {
  return db.prepare('SELECT * FROM preprocess_jobs ORDER BY created_at DESC LIMIT 100').all() as unknown as PreprocessJob[];
}

export function listNodes(): ServerNode[] {
  return db.prepare('SELECT * FROM nodes ORDER BY role DESC, created_at ASC').all() as unknown as ServerNode[];
}

export function listUsers(): Omit<User, 'password_hash' | 'totp_secret'>[] {
  return db
    .prepare('SELECT id, username, role, totp_enabled, created_at FROM users ORDER BY created_at ASC')
    .all() as unknown as Omit<User, 'password_hash' | 'totp_secret'>[];
}

export function listApiKeys(): ApiKey[] {
  return db.prepare('SELECT * FROM api_keys ORDER BY created_at DESC').all() as unknown as ApiKey[];
}

export function listAuditLogs(limit = 60): AuditLog[] {
  return db.prepare('SELECT * FROM audit_logs ORDER BY created_at DESC LIMIT ?').all(limit) as unknown as AuditLog[];
}

export function listAlerts(limit = 50): AlertItem[] {
  return db.prepare('SELECT * FROM alerts ORDER BY created_at DESC LIMIT ?').all(limit) as unknown as AlertItem[];
}

export function getSetting(key: string, fallback = ''): string {
  const row = db.prepare('SELECT value FROM settings WHERE key = ?').get(key) as { value: string } | undefined;
  return row ? row.value : fallback;
}

export function setSetting(key: string, value: string): void {
  db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(
    key,
    value
  );
}

export function listCinemaTemplates(): import('./types.js').CinemaTemplateRecord[] {
  return db
    .prepare('SELECT * FROM cinema_templates ORDER BY created_at ASC')
    .all() as unknown as import('./types.js').CinemaTemplateRecord[];
}

export function getCinemaTemplateByKey(key: string): import('./types.js').CinemaTemplateRecord | undefined {
  return db
    .prepare('SELECT * FROM cinema_templates WHERE key = ?')
    .get(key) as unknown as import('./types.js').CinemaTemplateRecord | undefined;
}

export function listRenderedAssets(channelId?: string): import('./types.js').RenderedAssetRecord[] {
  if (channelId) {
    return db
      .prepare('SELECT * FROM rendered_assets WHERE channel_id = ? ORDER BY created_at DESC LIMIT 80')
      .all(channelId) as unknown as import('./types.js').RenderedAssetRecord[];
  }
  return db
    .prepare('SELECT * FROM rendered_assets ORDER BY created_at DESC LIMIT 120')
    .all() as unknown as import('./types.js').RenderedAssetRecord[];
}

export function getCachedAssetByHash(cacheHash: string): import('./types.js').RenderedAssetRecord | undefined {
  return db
    .prepare('SELECT * FROM rendered_assets WHERE cache_hash = ? AND status = ?')
    .get(cacheHash, 'ready') as unknown as import('./types.js').RenderedAssetRecord | undefined;
}

export function saveRenderedAsset(asset: import('./types.js').RenderedAssetRecord): void {
  db.prepare(`
    INSERT INTO rendered_assets (id, cache_hash, channel_id, asset_type, title, file_path, public_url, duration, status, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(cache_hash) DO UPDATE SET
      file_path = excluded.file_path,
      public_url = excluded.public_url,
      duration = excluded.duration,
      status = excluded.status,
      created_at = excluded.created_at
  `).run(
    asset.id,
    asset.cache_hash,
    asset.channel_id,
    asset.asset_type,
    asset.title,
    asset.file_path,
    asset.public_url,
    asset.duration,
    asset.status,
    asset.created_at
  );
}
