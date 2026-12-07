import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { v4 as uuidv4 } from 'uuid';
import { db, getChannelById, getChannelSchedule, getMediaById, listPreprocessJobs } from './db.js';
import { FFMPEG_BIN } from './mediaProbe.js';
import { emitAlert } from './notifications.js';
import { PREPROCESSED_DIR } from './paths.js';
import type { PreprocessJob } from './types.js';

class PreprocessEngine {
  private running = false;

  public computeHash(sourcePath: string, resolution: string, bitrate: string): string {
    return crypto
      .createHash('sha1')
      .update(`${sourcePath}|${resolution}|${bitrate}`)
      .digest('hex')
      .slice(0, 14);
  }

  public queueMedia(mediaId: string, channelId = ''): PreprocessJob {
    const media = getMediaById(mediaId);
    if (!media) throw new Error('الملف غير موجود');

    const ch = channelId ? getChannelById(channelId) : undefined;
    const resolution = ch?.resolution || '1280x720';
    const bitrate = ch?.video_bitrate || '2800k';
    const hash = this.computeHash(media.source_path, resolution, bitrate);
    const outPath = path.join(PREPROCESSED_DIR, `${hash}.mp4`);

    // Reuse already-processed file if identical hash exists!
    if (fs.existsSync(outPath) && fs.statSync(outPath).size > 1024) {
      const size = fs.statSync(outPath).size;
      db.prepare('UPDATE media_items SET preprocessed_path = ?, preprocessed_hash = ? WHERE id = ?').run(
        outPath,
        hash,
        media.id
      );
      const id = uuidv4();
      const now = new Date().toISOString();
      db.prepare(`
        INSERT INTO preprocess_jobs (id, channel_id, media_id, media_title, status, progress, eta_seconds, output_path, output_size_bytes, error_message, created_at, updated_at)
        VALUES (?, ?, ?, ?, 'completed', 100, 0, ?, ?, '', ?, ?)
      `).run(id, channelId, media.id, media.title, outPath, size, now, now);
      return db.prepare('SELECT * FROM preprocess_jobs WHERE id = ?').get(id) as unknown as PreprocessJob;
    }

    const id = uuidv4();
    const now = new Date().toISOString();
    db.prepare(`
      INSERT INTO preprocess_jobs (id, channel_id, media_id, media_title, status, progress, eta_seconds, output_path, output_size_bytes, error_message, created_at, updated_at)
      VALUES (?, ?, ?, ?, 'queued', 0, 0, ?, 0, '', ?, ?)
    `).run(id, channelId, media.id, media.title, outPath, now, now);

    this.processNext();
    return db.prepare('SELECT * FROM preprocess_jobs WHERE id = ?').get(id) as unknown as PreprocessJob;
  }

  public queueChannel(channelId: string): PreprocessJob[] {
    const schedule = getChannelSchedule(channelId);
    const jobs: PreprocessJob[] = [];
    const seen = new Set<string>();
    for (const item of schedule) {
      if (!item.media || seen.has(item.media.id)) continue;
      seen.add(item.media.id);
      jobs.push(this.queueMedia(item.media.id, channelId));
    }
    return jobs;
  }

  private processNext(): void {
    if (this.running) return;
    const nextJob = db
      .prepare("SELECT * FROM preprocess_jobs WHERE status = 'queued' ORDER BY created_at ASC LIMIT 1")
      .get() as unknown as PreprocessJob | undefined;
    if (!nextJob) return;

    this.running = true;
    const media = getMediaById(nextJob.media_id);
    if (!media) {
      this.failJob(nextJob.id, 'الملف غير موجود');
      this.running = false;
      this.processNext();
      return;
    }

    const ch = nextJob.channel_id ? getChannelById(nextJob.channel_id) : undefined;
    const [w, h] = (ch?.resolution || '1280x720').split('x').map((n) => parseInt(n, 10) || 720);
    const fps = ch?.fps || 25;
    const bitrate = ch?.video_bitrate || '2800k';
    const hash = this.computeHash(media.source_path, ch?.resolution || '1280x720', bitrate);

    db.prepare("UPDATE preprocess_jobs SET status = 'running', updated_at = ? WHERE id = ?").run(
      new Date().toISOString(),
      nextJob.id
    );

    const args = [
      '-y',
      '-hide_banner',
      '-i',
      media.source_path,
      '-vf',
      `scale=${w}:${h}:force_original_aspect_ratio=decrease,pad=${w}:${h}:(ow-iw)/2:(oh-ih)/2:black,setsar=1,fps=${fps},format=yuv420p`,
      '-c:v',
      'libx264',
      '-preset',
      'veryfast',
      '-b:v',
      bitrate,
      '-maxrate',
      bitrate,
      '-bufsize',
      `${Math.max(parseInt(bitrate, 10) * 2 || 4000, 2000)}k`,
      '-g',
      String(fps * 2),
      '-c:a',
      'aac',
      '-b:a',
      ch?.audio_bitrate || '128k',
      '-ar',
      '48000',
      '-ac',
      '2',
      '-movflags',
      '+faststart',
      nextJob.output_path
    ];

    const startedAt = Date.now();
    const totalDur = Math.max(media.duration || 10, 1);
    const proc = spawn(FFMPEG_BIN, args, { stdio: ['ignore', 'pipe', 'pipe'] });

    proc.stderr?.on('data', (chunk: Buffer) => {
      const text = chunk.toString();
      const timeMatch = text.match(/time=(\d+):(\d+):([\d.]+)/);
      if (timeMatch) {
        const curSec =
          parseInt(timeMatch[1], 10) * 3600 +
          parseInt(timeMatch[2], 10) * 60 +
          parseFloat(timeMatch[3]);
        const pct = Math.min(99, Math.max(1, Math.round((curSec / totalDur) * 100)));
        const elapsed = (Date.now() - startedAt) / 1000;
        const eta = pct > 2 ? Math.max(0, Math.round((elapsed / pct) * (100 - pct))) : 0;
        db.prepare('UPDATE preprocess_jobs SET progress = ?, eta_seconds = ?, updated_at = ? WHERE id = ?').run(
          pct,
          eta,
          new Date().toISOString(),
          nextJob.id
        );
      }
    });

    proc.on('close', (code) => {
      this.running = false;
      if (code === 0 && fs.existsSync(nextJob.output_path)) {
        const size = fs.statSync(nextJob.output_path).size;
        db.prepare('UPDATE media_items SET preprocessed_path = ?, preprocessed_hash = ? WHERE id = ?').run(
          nextJob.output_path,
          hash,
          media.id
        );
        db.prepare(
          "UPDATE preprocess_jobs SET status = 'completed', progress = 100, eta_seconds = 0, output_size_bytes = ?, updated_at = ? WHERE id = ?"
        ).run(size, new Date().toISOString(), nextJob.id);
        emitAlert('info', 'preprocess', 'اكتمال التجهيز المسبق', `تم تجهيز "${media.title}" بنجاح لوضع Stream Copy.`, nextJob.channel_id);
      } else {
        this.failJob(nextJob.id, `فشلت عملية التجهيز (كود ${code})`);
      }
      this.processNext();
    });

    proc.on('error', (err) => {
      this.running = false;
      this.failJob(nextJob.id, err.message);
      this.processNext();
    });
  }

  private failJob(id: string, msg: string): void {
    db.prepare("UPDATE preprocess_jobs SET status = 'failed', error_message = ?, updated_at = ? WHERE id = ?").run(
      msg,
      new Date().toISOString(),
      id
    );
  }

  public getCacheStats(): { fileCount: number; totalBytes: number; jobs: PreprocessJob[] } {
    let fileCount = 0;
    let totalBytes = 0;
    if (fs.existsSync(PREPROCESSED_DIR)) {
      for (const f of fs.readdirSync(PREPROCESSED_DIR)) {
        const p = path.join(PREPROCESSED_DIR, f);
        if (fs.statSync(p).isFile()) {
          fileCount++;
          totalBytes += fs.statSync(p).size;
        }
      }
    }
    return { fileCount, totalBytes, jobs: listPreprocessJobs() };
  }

  public cleanCache(): { deletedFiles: number } {
    let deletedFiles = 0;
    if (fs.existsSync(PREPROCESSED_DIR)) {
      for (const f of fs.readdirSync(PREPROCESSED_DIR)) {
        const p = path.join(PREPROCESSED_DIR, f);
        try {
          fs.unlinkSync(p);
          deletedFiles++;
        } catch {
          // ignore
        }
      }
    }
    db.prepare("UPDATE media_items SET preprocessed_path = '', preprocessed_hash = ''").run();
    return { deletedFiles };
  }
}

export const preprocessEngine = new PreprocessEngine();
