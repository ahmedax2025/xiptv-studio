import fs from 'node:fs';
import path from 'node:path';
import { db, getChannelById, getChannelSchedule, listChannels, listMedia, listNodes, listOverlayTemplates, listPackages } from './db.js';
import { BACKUPS_DIR } from './paths.js';

export interface SystemBackupPayload {
  version: string;
  exportedAt: string;
  type: 'full' | 'channel';
  packages?: unknown[];
  channels?: unknown[];
  media_items?: unknown[];
  schedule_items?: unknown[];
  overlay_templates?: unknown[];
  nodes?: unknown[];
}

export function createFullBackup(): { filename: string; payload: SystemBackupPayload } {
  const channels = listChannels();
  const schedule_items = db.prepare('SELECT * FROM schedule_items').all();
  const payload: SystemBackupPayload = {
    version: '2.0.0',
    exportedAt: new Date().toISOString(),
    type: 'full',
    packages: listPackages(),
    channels,
    media_items: listMedia(),
    schedule_items,
    overlay_templates: listOverlayTemplates(),
    nodes: listNodes()
  };

  const filename = `xiptv-backup-${new Date().toISOString().replace(/[:.]/g, '-')}.json`;
  fs.writeFileSync(path.join(BACKUPS_DIR, filename), JSON.stringify(payload, null, 2), 'utf8');
  return { filename, payload };
}

export function createChannelBackup(channelId: string): SystemBackupPayload {
  const channel = getChannelById(channelId);
  if (!channel) throw new Error('القناة غير موجودة');
  const schedule = getChannelSchedule(channelId);
  return {
    version: '2.0.0',
    exportedAt: new Date().toISOString(),
    type: 'channel',
    channels: [channel],
    schedule_items: schedule.map(({ media: _m, ...rest }) => rest)
  };
}

export function listBackupFiles(): { filename: string; sizeBytes: number; createdAt: string }[] {
  if (!fs.existsSync(BACKUPS_DIR)) return [];
  return fs
    .readdirSync(BACKUPS_DIR)
    .filter((f) => f.endsWith('.json'))
    .map((filename) => {
      const stat = fs.statSync(path.join(BACKUPS_DIR, filename));
      return {
        filename,
        sizeBytes: stat.size,
        createdAt: stat.mtime.toISOString()
      };
    })
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

export function restoreBackupPayload(payload: SystemBackupPayload): { restoredChannels: number; restoredPackages: number } {
  let restoredPackages = 0;
  let restoredChannels = 0;

  if (Array.isArray(payload.packages)) {
    const insPkg = db.prepare(`
      INSERT INTO packages (id, name, slug, description, color, sort_order, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET name = excluded.name, description = excluded.description, color = excluded.color
    `);
    for (const p of payload.packages as Record<string, unknown>[]) {
      insPkg.run(
        String(p.id),
        String(p.name),
        String(p.slug),
        String(p.description || ''),
        String(p.color || '#6366F1'),
        Number(p.sort_order || 0),
        String(p.created_at || new Date().toISOString())
      );
      restoredPackages++;
    }
  }

  if (Array.isArray(payload.channels)) {
    const insCh = db.prepare(`
      INSERT INTO channels (
        id, name, slug, mode, channel_type, package_id, description, category, epg_id,
        resolution, fps, video_bitrate, audio_bitrate, hw_accel,
        logo_path, logo_position, logo_scale, logo_opacity, logo_margin,
        ticker_enabled, ticker_text, ticker_bg_color, ticker_text_color, ticker_speed,
        rtmp_enabled, rtmp_url, ad_interval,
        ts_video_url, ts_audio_url, ts_audio_delay_ms, ts_keep_orig_audio, ts_orig_volume, ts_audio_volume, ts_match_title,
        auto_start, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        name = excluded.name, slug = excluded.slug, resolution = excluded.resolution,
        logo_path = excluded.logo_path, ticker_text = excluded.ticker_text, updated_at = excluded.updated_at
    `);

    for (const c of payload.channels as Record<string, unknown>[]) {
      insCh.run(
        String(c.id),
        String(c.name),
        String(c.slug),
        String(c.mode || 'playout'),
        String(c.channel_type || 'movies'),
        String(c.package_id || ''),
        String(c.description || ''),
        String(c.category || 'عام'),
        String(c.epg_id || ''),
        String(c.resolution || '1280x720'),
        Number(c.fps || 25),
        String(c.video_bitrate || '2800k'),
        String(c.audio_bitrate || '128k'),
        String(c.hw_accel || 'cpu_ultrafast'),
        String(c.logo_path || ''),
        String(c.logo_position || 'top-right'),
        Number(c.logo_scale || 140),
        Number(c.logo_opacity ?? 0.9),
        Number(c.logo_margin ?? 24),
        Number(c.ticker_enabled || 0),
        String(c.ticker_text || ''),
        String(c.ticker_bg_color || '#0F172A'),
        String(c.ticker_text_color || '#FFFFFF'),
        Number(c.ticker_speed || 90),
        Number(c.rtmp_enabled || 0),
        String(c.rtmp_url || ''),
        Number(c.ad_interval || 1),
        String(c.ts_video_url || ''),
        String(c.ts_audio_url || ''),
        Number(c.ts_audio_delay_ms || 0),
        Number(c.ts_keep_orig_audio || 0),
        Number(c.ts_orig_volume ?? 0.2),
        Number(c.ts_audio_volume ?? 1.0),
        String(c.ts_match_title || ''),
        Number(c.auto_start || 0),
        String(c.created_at || new Date().toISOString()),
        new Date().toISOString()
      );
      restoredChannels++;
    }
  }

  return { restoredChannels, restoredPackages };
}
