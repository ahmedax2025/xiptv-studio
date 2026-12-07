import { v4 as uuidv4 } from 'uuid';
import { db, getMediaById, getSetting, listMedia } from './db.js';
import { probeMedia } from './mediaProbe.js';
import { isSafeMediaInput } from './security.js';
import type { MediaItem } from './types.js';

export interface TmdbSearchResult {
  tmdb_id: string;
  title: string;
  year: string;
  poster_url: string;
  description: string;
  media_type: 'movie' | 'series';
}

export async function searchTmdb(query: string, type: 'movie' | 'tv' = 'movie'): Promise<TmdbSearchResult[]> {
  const apiKey = getSetting('tmdb_api_key', '').trim();

  // 1) If TMDB API key is configured, use TMDB directly (Arabic metadata + posters)
  if (apiKey) {
    const endpoint = `https://api.themoviedb.org/3/search/${type}?api_key=${encodeURIComponent(
      apiKey
    )}&language=ar&query=${encodeURIComponent(query)}`;

    const res = await fetch(endpoint, { signal: AbortSignal.timeout(8000) });
    if (res.ok) {
      const data = (await res.json()) as { results?: Record<string, unknown>[] };
      return (data.results || []).slice(0, 10).map((item) => ({
        tmdb_id: String(item.id || ''),
        title: String(item.title || item.name || ''),
        year: String(item.release_date || item.first_air_date || '').slice(0, 4),
        poster_url: item.poster_path ? `https://image.tmdb.org/t/p/w500${item.poster_path}` : '',
        description: String(item.overview || ''),
        media_type: type === 'tv' ? 'series' : 'movie'
      }));
    }
  }

  // 2) Free Zero-Key Fallback: IMDb Public Suggestion API (official HD posters for Movies & Series, ZERO API key needed!)
  const cleanQ = query.trim().toLowerCase();
  const firstChar = /^[a-z0-9]/.test(cleanQ) ? cleanQ[0] : 'x';
  const imdbUrl = `https://v3.sg.media-imdb.com/suggestion/${encodeURIComponent(firstChar)}/${encodeURIComponent(cleanQ)}.json`;
  const res = await fetch(imdbUrl, {
    headers: { 'User-Agent': 'Mozilla/5.0' },
    signal: AbortSignal.timeout(8000)
  });
  if (!res.ok) throw new Error(`فشل جلب بيانات البوستر (${res.status})`);
  const data = (await res.json()) as {
    d?: { id?: string; l?: string; y?: number; q?: string; s?: string; i?: { imageUrl?: string } }[];
  };
  const items = (data.d || []).filter((item) => {
    if (!item.l || !item.i?.imageUrl) return false;
    const q = (item.q || '').toLowerCase();
    if (type === 'tv') return q.includes('tv') || q.includes('series') || !q;
    return q.includes('feature') || q.includes('movie') || q === 'video' || !q;
  });
  return items.slice(0, 10).map((item) => ({
    tmdb_id: String(item.id || ''),
    title: String(item.l || ''),
    year: item.y ? String(item.y) : '',
    poster_url: String(item.i?.imageUrl || '').replace(/_V1_\.jpg$/i, '_V1_UX600_.jpg'),
    description: item.s ? `بطولة: ${item.s}` : '',
    media_type: type === 'tv' ? 'series' : 'movie'
  }));
}

/**
 * Parses bulk M3U / M3U8 / plain TXT URL lists into MediaItem entries.
 */
export async function bulkImportList(
  rawText: string,
  defaultType: MediaItem['type'] = 'movie',
  defaultCategory = 'استيراد جماعي'
): Promise<{ imported: MediaItem[]; skipped: number }> {
  const lines = rawText
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  const entries: { title: string; url: string; poster?: string; category?: string }[] = [];
  let pendingTitle = '';
  let pendingPoster = '';
  let pendingGroup = '';

  for (const line of lines) {
    if (line.startsWith('#EXTINF')) {
      const commaIdx = line.lastIndexOf(',');
      pendingTitle = commaIdx >= 0 ? line.slice(commaIdx + 1).trim() : '';
      const logoMatch = line.match(/tvg-logo="([^"]+)"/i);
      const groupMatch = line.match(/group-title="([^"]+)"/i);
      pendingPoster = logoMatch ? logoMatch[1] : '';
      pendingGroup = groupMatch ? groupMatch[1] : '';
    } else if (!line.startsWith('#')) {
      if (isSafeMediaInput(line)) {
        entries.push({
          title: pendingTitle || line.split('/').pop()?.replace(/\.[^.]+$/, '') || 'محتوى مستورد',
          url: line,
          poster: pendingPoster,
          category: pendingGroup || defaultCategory
        });
      }
      pendingTitle = '';
      pendingPoster = '';
      pendingGroup = '';
    }
  }

  const imported: MediaItem[] = [];
  let skipped = 0;
  const now = new Date().toISOString();

  const ins = db.prepare(`
    INSERT INTO media_items (
      id, title, type, source_type, source_path, duration, width, height, codec, size_bytes,
      thumbnail, poster_url, source_status, description, category, created_at
    ) VALUES (?, ?, ?, 'url', ?, 3600, 1920, 1080, 'h264', 0, '', ?, 'unchecked', '', ?, ?)
  `);

  for (const e of entries) {
    const exists = db.prepare('SELECT id FROM media_items WHERE source_path = ?').get(e.url);
    if (exists) {
      skipped++;
      continue;
    }
    const id = uuidv4();
    ins.run(id, e.title, defaultType, e.url, e.poster || '', e.category || defaultCategory, now);
    const created = getMediaById(id);
    if (created) imported.push(created);
  }

  return { imported, skipped };
}

export async function validateMediaSource(mediaId: string): Promise<{ ok: boolean; duration: number; width: number; height: number }> {
  const item = getMediaById(mediaId);
  if (!item) throw new Error('الملف غير موجود');

  const probe = await probeMedia(item.source_path);
  const ok = probe.duration > 0 || probe.width > 0;
  db.prepare(
    'UPDATE media_items SET source_status = ?, duration = ?, width = ?, height = ?, codec = ? WHERE id = ?'
  ).run(ok ? 'ok' : 'broken', probe.duration || item.duration, probe.width, probe.height, probe.codec, item.id);

  return { ok, duration: probe.duration, width: probe.width, height: probe.height };
}

export function detectDuplicates(): { duplicates: { key: string; items: MediaItem[] }[] } {
  const all = listMedia();
  const byTitle = new Map<string, MediaItem[]>();
  for (const m of all) {
    const key = m.title.trim().toLowerCase();
    const list = byTitle.get(key) || [];
    list.push(m);
    byTitle.set(key, list);
  }
  const duplicates = [...byTitle.entries()]
    .filter(([, items]) => items.length > 1)
    .map(([key, items]) => ({ key, items }));
  return { duplicates };
}
