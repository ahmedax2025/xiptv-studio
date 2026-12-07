import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export const ROOT_DIR = path.resolve(__dirname, '..', '..');
export const STORAGE_DIR = process.env.XIPTV_STORAGE_DIR
  ? path.resolve(process.env.XIPTV_STORAGE_DIR)
  : path.join(ROOT_DIR, 'storage');

export const DB_PATH = path.join(STORAGE_DIR, 'xiptv.db');
export const UPLOADS_MEDIA_DIR = path.join(STORAGE_DIR, 'uploads', 'media');
export const UPLOADS_LOGOS_DIR = path.join(STORAGE_DIR, 'uploads', 'logos');
export const UPLOADS_THUMBS_DIR = path.join(STORAGE_DIR, 'uploads', 'thumbs');
export const HLS_DIR = path.join(STORAGE_DIR, 'hls');
export const SAMPLE_DIR = path.join(STORAGE_DIR, 'samples');
export const PREPROCESSED_DIR = path.join(STORAGE_DIR, 'preprocessed');
export const BACKUPS_DIR = path.join(STORAGE_DIR, 'backups');
export const CINEMA_CACHE_DIR = path.join(STORAGE_DIR, 'cinema_cache');
export const UPLOADS_SUBTITLES_DIR = path.join(STORAGE_DIR, 'uploads', 'subtitles');
export const UPLOADS_AUDIO_DIR = path.join(STORAGE_DIR, 'uploads', 'audio');
export const REMOTE_MOUNTS_DIR = path.join(STORAGE_DIR, 'remote_mounts');

export function ensureStorageDirs(): void {
  for (const dir of [
    STORAGE_DIR,
    UPLOADS_MEDIA_DIR,
    UPLOADS_LOGOS_DIR,
    UPLOADS_THUMBS_DIR,
    UPLOADS_SUBTITLES_DIR,
    UPLOADS_AUDIO_DIR,
    HLS_DIR,
    SAMPLE_DIR,
    PREPROCESSED_DIR,
    BACKUPS_DIR,
    CINEMA_CACHE_DIR,
    REMOTE_MOUNTS_DIR
  ]) {
    fs.mkdirSync(dir, { recursive: true });
  }
}
