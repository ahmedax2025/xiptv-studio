import crypto from 'node:crypto';
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import { Resvg } from '@resvg/resvg-js';
import { v4 as uuidv4 } from 'uuid';
import {
  getCachedAssetByHash,
  getCinemaTemplateByKey,
  listCinemaTemplates,
  saveRenderedAsset
} from './db.js';
import { FFMPEG_BIN } from './mediaProbe.js';
import { CINEMA_CACHE_DIR, STORAGE_DIR } from './paths.js';
import type {
  Channel,
  CinemaCycleConfig,
  CinemaTemplateRecord,
  ComingNextOverlayConfig,
  MediaItem,
  RenderedAssetRecord,
  ScheduleItem,
  SubtitleAudioConfig
} from './types.js';

const execFileAsync = promisify(execFile);

export const DEFAULT_CINEMA_CYCLE: CinemaCycleConfig = {
  enabled: true,
  stages: [
    { id: 'ident', label: 'ظهور لوجو القناة المتحرك (Channel Ident)', enabled: true, durationSec: 4 },
    { id: 'bumper', label: 'فاصل سينمائي قصير (Cinematic Bumper)', enabled: false, durationSec: 4 },
    { id: 'promo', label: 'إعلان تشويقي للفيلم القادم (Auto Promo)', enabled: true, durationSec: 10 },
    { id: 'coming_next', label: 'شاشة الفيلم القادم بالعد التنازلي (Coming Next)', enabled: true, durationSec: 6 },
    { id: 'schedule', label: 'جدول الأفلام القادمة المتحرك (On-Air Schedule)', enabled: true, durationSec: 8 },
    { id: 'cross_promo', label: 'فاصل ترويجي للقنوات الأخرى (Cross-Channel)', enabled: false, durationSec: 6 },
    { id: 'now_showing', label: 'شاشة يُعرض الآن (NOW SHOWING)', enabled: true, durationSec: 4 }
  ],
  templateKey: 'auto',
  scheduleTitle: 'TONIGHT ON XCINEMA',
  scheduleCount: 4,
  timezone: 'Africa/Cairo',
  promoMusicPath: '',
  fallbackBumperPath: ''
};

export const DEFAULT_COMING_NEXT_OVERLAY: ComingNextOverlayConfig = {
  enabled: true,
  showBeforeEndSec: 18,
  durationSec: 10,
  repeatCount: 1,
  position: 'top-left',
  scale: 340,
  opacity: 0.94,
  accentColor: '#DC2626',
  bgColor: '#09090B',
  textColor: '#FFFFFF',
  label: 'COMING NEXT • بعد قليل'
};

export const DEFAULT_SUBTITLE_CONFIG: SubtitleAudioConfig = {
  enabled: false,
  subtitlePath: '',
  fontSize: 24,
  fontColor: '#FFFFFF',
  marginV: 28,
  syncOffsetMs: 0,
  audioTrackIndex: 0,
  loudnessNormalize: true,
  targetLufs: -16
};

export function parseCinemaCycle(channel: Channel): CinemaCycleConfig {
  try {
    if (channel.cinema_cycle_json) {
      const parsed = JSON.parse(channel.cinema_cycle_json);
      return {
        ...DEFAULT_CINEMA_CYCLE,
        ...parsed,
        stages: Array.isArray(parsed.stages) && parsed.stages.length > 0 ? parsed.stages : DEFAULT_CINEMA_CYCLE.stages
      };
    }
  } catch {
    // fallback
  }
  return { ...DEFAULT_CINEMA_CYCLE, stages: DEFAULT_CINEMA_CYCLE.stages.map((s) => ({ ...s })) };
}

export function parseComingNextOverlay(channel: Channel): ComingNextOverlayConfig {
  try {
    if (channel.coming_next_overlay_json) {
      return { ...DEFAULT_COMING_NEXT_OVERLAY, ...JSON.parse(channel.coming_next_overlay_json) };
    }
  } catch {
    // fallback
  }
  return { ...DEFAULT_COMING_NEXT_OVERLAY };
}

export function parseSubtitleConfig(channel: Channel): SubtitleAudioConfig {
  try {
    if (channel.subtitle_config_json) {
      return { ...DEFAULT_SUBTITLE_CONFIG, ...JSON.parse(channel.subtitle_config_json) };
    }
  } catch {
    // fallback
  }
  return { ...DEFAULT_SUBTITLE_CONFIG };
}

function escapeXml(str: string): string {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function trimText(str: string, max = 34): string {
  const s = String(str || '').trim();
  return s.length > max ? s.slice(0, max - 1) + '…' : s;
}

export function formatShowtime(date: Date, timezone = 'Africa/Cairo'): string {
  try {
    return new Intl.DateTimeFormat('en-GB', {
      timeZone: timezone,
      hour: '2-digit',
      minute: '2-digit',
      hour12: false
    }).format(date);
  } catch {
    return date.toTimeString().slice(0, 5);
  }
}

export function selectTemplateForMovie(templateKey: string, movie?: MediaItem | null): CinemaTemplateRecord {
  const all = listCinemaTemplates();
  if (templateKey && templateKey !== 'auto') {
    const exact = getCinemaTemplateByKey(templateKey);
    if (exact) return exact;
  }
  if (movie) {
    const hay = `${movie.category || ''} ${movie.title || ''} ${movie.description || ''}`.toLowerCase();
    for (const tpl of all) {
      const tokens = tpl.genre_match
        .split(',')
        .map((t) => t.trim().toLowerCase())
        .filter(Boolean);
      if (tokens.some((tok) => hay.includes(tok))) {
        return tpl;
      }
    }
  }
  return (
    all[0] || {
      id: 'tpl-default',
      key: 'hollywood_premiere',
      name: 'Hollywood Premiere',
      category: 'coming_next',
      genre_match: '',
      accent_color: '#DC2626',
      bg_color: '#09090B',
      text_color: '#FFFFFF',
      badge_text: 'HOLLYWOOD PREMIERE',
      layers_json: '[]',
      created_at: new Date().toISOString()
    }
  );
}

function hashPayload(obj: unknown): string {
  return crypto.createHash('sha256').update(JSON.stringify(obj)).digest('hex').slice(0, 24);
}

function loadImageAsDataUri(diskOrRelPath?: string): string | null {
  if (!diskOrRelPath) return null;
  const candidates = [
    diskOrRelPath,
    path.join(STORAGE_DIR, diskOrRelPath.replace(/^\/+/, ''))
  ];
  for (const p of candidates) {
    if (p && fs.existsSync(p) && fs.statSync(p).isFile()) {
      const ext = path.extname(p).toLowerCase().replace('.', '') || 'png';
      const mime = ext === 'jpg' || ext === 'jpeg' ? 'image/jpeg' : ext === 'webp' ? 'image/webp' : 'image/png';
      const b64 = fs.readFileSync(p).toString('base64');
      return `data:${mime};base64,${b64}`;
    }
  }
  return null;
}

async function resolvePosterDataUri(movie: MediaItem): Promise<string | null> {
  // Prefer official remote poster_url (cached locally for instant reuse in Promos / Coming Next / Schedule!)
  if (movie.poster_url && /^https?:\/\//i.test(movie.poster_url)) {
    const h = hashPayload(movie.poster_url);
    const localCache = path.join(CINEMA_CACHE_DIR, `poster_${h}.jpg`);
    if (fs.existsSync(localCache)) {
      return loadImageAsDataUri(localCache);
    }
    try {
      const r = await fetch(movie.poster_url, { signal: AbortSignal.timeout(6000) });
      if (r.ok) {
        const buf = Buffer.from(await r.arrayBuffer());
        if (buf.length > 500) {
          fs.writeFileSync(localCache, buf);
          return `data:image/jpeg;base64,${buf.toString('base64')}`;
        }
      }
    } catch {
      // fallback to local thumbnail
    }
  }
  return loadImageAsDataUri(movie.poster_url || movie.thumbnail);
}

function renderSvgToPng(svg: string, outPngPath: string): void {
  const resvg = new Resvg(svg, {
    fitTo: { mode: 'original' },
    font: { loadSystemFonts: true, defaultFontFamily: 'Arial' }
  });
  const pngData = resvg.render().asPng();
  fs.writeFileSync(outPngPath, pngData);
}

function getChannelDims(channel: Channel): { w: number; h: number; fps: number } {
  const [wRaw, hRaw] = (channel.resolution || '1280x720').split('x').map((n) => parseInt(n, 10));
  const w = wRaw >= 640 && wRaw <= 3840 ? Math.floor(wRaw / 2) * 2 : 1280;
  const h = hRaw >= 360 && hRaw <= 2160 ? Math.floor(hRaw / 2) * 2 : 720;
  const fps = channel.fps || 25;
  return { w, h, fps };
}

/**
 * Generates an animated broadcast MP4 from a rendered HD PNG artwork with:
 * - Cinematic Zoom & Parallax motion
 * - Animated Red Light Streak / Lens Flare sweep
 * - Smooth Fade In & Fade Out
 * - Optional Countdown Timer overlay
 * - Normalized Cinematic Audio Sting or custom music track
 */
async function animatePngToCinemaMp4(opts: {
  artworkPngPath: string;
  outMp4Path: string;
  durationSec: number;
  w: number;
  h: number;
  fps: number;
  accentHex?: string;
  countdown?: boolean;
  musicPath?: string;
  audioFreqHz?: number;
  sourceClipPath?: string;
}): Promise<void> {
  const dur = Math.max(3, Math.min(60, Math.round(opts.durationSec)));
  const fadeOutStart = Math.max(0.5, dur - 0.8);
  const accent = (opts.accentHex || '#DC2626').replace('#', '0x');
  const totalFrames = dur * opts.fps;

  const hasMusic = Boolean(opts.musicPath && fs.existsSync(opts.musicPath));
  const hasClip = Boolean(opts.sourceClipPath && fs.existsSync(opts.sourceClipPath));

  const args: string[] = ['-y', '-hide_banner', '-loglevel', 'error'];

  if (hasClip && opts.sourceClipPath) {
    // Use real movie/trailer clip as live motion background + cinema artwork overlay!
    args.push('-stream_loop', '-1', '-ss', '2', '-i', opts.sourceClipPath);
    args.push('-loop', '1', '-i', opts.artworkPngPath);
  } else {
    args.push('-loop', '1', '-i', opts.artworkPngPath);
  }

  if (hasMusic && opts.musicPath) {
    args.push('-stream_loop', '-1', '-i', opts.musicPath);
  } else {
    const f1 = opts.audioFreqHz || 110;
    const f2 = Math.round(f1 * 1.5);
    args.push(
      '-f',
      'lavfi',
      '-i',
      `aevalsrc=0.14*sin(2*PI*${f1}*t)*exp(-0.22*t)+0.08*sin(2*PI*${f2}*t)+0.04*sin(2*PI*${f1 * 2}*t):s=48000:d=${dur}`
    );
  }

  const audioIdx = hasClip ? 2 : 1;
  const vfParts: string[] = [];

  if (hasClip) {
    // Scale clip, darken slightly for cinema contrast, overlay transparent artwork + red light streak sweep
    vfParts.push(
      `[0:v]scale=${opts.w}:${opts.h}:force_original_aspect_ratio=increase,crop=${opts.w}:${opts.h},eq=brightness=-0.18:contrast=1.12:saturation=1.18,fps=${opts.fps}[bgclip]`
    );
    vfParts.push(
      `[1:v]scale=${opts.w}:${opts.h},format=rgba[art]`
    );
    vfParts.push(`[bgclip][art]overlay=0:0:shortest=1[comp0]`);
  } else {
    // Cinematic Ken Burns Zoom + subtle parallax pan on artwork
    vfParts.push(
      `[0:v]scale=${Math.round(opts.w * 1.15)}:${Math.round(opts.h * 1.15)},zoompan=z='min(zoom+0.0012,1.12)':x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':d=${totalFrames}:s=${opts.w}x${opts.h}:fps=${opts.fps}[comp0]`
    );
  }

  // Animated Red Light Streak + Lens Flare Sweep + Optional Countdown + Smooth Fade In/Out
  const streak = `drawbox=x='mod(t*${Math.round(opts.w * 0.42)}\\,${opts.w + 360})-260':y=0:w=140:h=${opts.h}:color=${accent}@0.09:t=fill,drawbox=x=0:y=${opts.h - 6}:w=${opts.w}:h=6:color=${accent}@0.92:t=fill`;
  const countdownFilter = opts.countdown
    ? `,drawbox=x=${opts.w - 220}:y=34:w=180:h=48:color=0x09090B@0.86:t=fill,drawtext=font=Arial:text='%{eif\\:max(0\\,${dur}-t)\\:d}s':fontcolor=white:fontsize=28:x=${opts.w - 155}:y=46`
    : '';

  vfParts.push(
    `[comp0]${streak}${countdownFilter},fade=t=in:st=0:d=0.6,fade=t=out:st=${fadeOutStart.toFixed(2)}:d=0.8,format=yuv420p[vout]`
  );

  // Loudness-normalized smooth cinema audio with fade in/out
  const af = `[${audioIdx}:a]atrim=0:${dur},asetpts=PTS-STARTPTS,afade=t=in:st=0:d=0.4,afade=t=out:st=${fadeOutStart.toFixed(2)}:d=0.7,loudnorm=I=-16:TP=-1.5:LRA=11,aresample=48000[aout]`;

  args.push(
    '-filter_complex',
    `${vfParts.join(';')};${af}`,
    '-map', '[vout]',
    '-map', '[aout]',
    '-t', String(dur),
    '-c:v', 'libx264',
    '-preset', 'ultrafast',
    '-pix_fmt', 'yuv420p',
    '-b:v', '3200k',
    '-g', String(opts.fps * 2),
    '-c:a', 'aac',
    '-b:a', '128k',
    '-ar', '48000',
    '-ac', '2',
    '-movflags', '+faststart',
    opts.outMp4Path
  );

  await execFileAsync(FFMPEG_BIN, args, { timeout: 60000 });
}

/**
 * 1. Animated Channel Ident / Bumper / Outro MP4
 */
export async function renderChannelIdentVideo(
  channel: Channel,
  durationSec = 4,
  variant: 'ident' | 'bumper' | 'outro' = 'ident'
): Promise<RenderedAssetRecord> {
  const { w, h, fps } = getChannelDims(channel);
  const logoUri = loadImageAsDataUri(channel.logo_path);
  const cacheHash = hashPayload({
    v: 2,
    type: variant,
    ch: channel.id,
    name: channel.name,
    logo: channel.logo_path,
    dur: durationSec,
    w,
    h
  });
  const cached = getCachedAssetByHash(cacheHash);
  if (cached && fs.existsSync(cached.file_path)) return cached;

  const fileName = `${variant}_${cacheHash}.mp4`;
  const outMp4 = path.join(CINEMA_CACHE_DIR, fileName);
  const tmpPng = path.join(CINEMA_CACHE_DIR, `${variant}_${cacheHash}.png`);

  const subtitle =
    variant === 'outro'
      ? 'STAY TUNED • ابقوا معنا'
      : variant === 'bumper'
        ? 'CINEMA EXPERIENCE • تجربة سينمائية متكاملة'
        : '24/7 CINEMA NETWORK • شبكة السينما العالمية';

  const svg = `
  <svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">
    <defs>
      <radialGradient id="bg" cx="50%" cy="48%" r="70%">
        <stop offset="0%" stop-color="#2A070B"/>
        <stop offset="55%" stop-color="#0B0B0F"/>
        <stop offset="100%" stop-color="#040406"/>
      </radialGradient>
      <linearGradient id="metal" x1="0%" y1="0%" x2="100%" y2="100%">
        <stop offset="0%" stop-color="#FFFFFF"/>
        <stop offset="50%" stop-color="#CBD5E1"/>
        <stop offset="100%" stop-color="#94A3B8"/>
      </linearGradient>
      <linearGradient id="redbar" x1="0%" y1="0%" x2="100%" y2="0%">
        <stop offset="0%" stop-color="#7F1D1D"/>
        <stop offset="50%" stop-color="#EF4444"/>
        <stop offset="100%" stop-color="#7F1D1D"/>
      </linearGradient>
    </defs>
    <rect width="${w}" height="${h}" fill="url(#bg)"/>
    <polygon points="0,0 ${Math.round(w * 0.24)},0 ${Math.round(w * 0.14)},${h} 0,${h}" fill="#DC2626" opacity="0.14"/>
    <polygon points="${Math.round(w * 0.84)},0 ${w},0 ${w},${h} ${Math.round(w * 0.74)},${h}" fill="#DC2626" opacity="0.12"/>
    <rect x="${Math.round(w * 0.22)}" y="${Math.round(h * 0.28)}" width="${Math.round(w * 0.56)}" height="3" fill="url(#redbar)"/>
    ${
      logoUri
        ? `<image href="${logoUri}" x="${Math.round(w * 0.32)}" y="${Math.round(h * 0.31)}" width="${Math.round(w * 0.36)}" height="${Math.round(h * 0.22)}" preserveAspectRatio="xMidYMid meet"/>`
        : `<text x="${Math.round(w / 2)}" y="${Math.round(h * 0.48)}" text-anchor="middle" font-family="Arial" font-weight="900" font-size="${Math.round(h * 0.11)}" fill="url(#metal)" letter-spacing="8">${escapeXml(trimText(channel.name.toUpperCase(), 22))}</text>`
    }
    <text x="${Math.round(w / 2)}" y="${Math.round(h * 0.62)}" text-anchor="middle" font-family="Arial" font-weight="800" font-size="${Math.round(h * 0.044)}" fill="#FFFFFF" letter-spacing="4">${escapeXml(trimText(channel.name.toUpperCase(), 28))}</text>
    <rect x="${Math.round(w * 0.34)}" y="${Math.round(h * 0.66)}" width="${Math.round(w * 0.32)}" height="4" rx="2" fill="#DC2626"/>
    <text x="${Math.round(w / 2)}" y="${Math.round(h * 0.74)}" text-anchor="middle" font-family="Arial" font-weight="700" font-size="${Math.round(h * 0.028)}" fill="#CBD5E1" letter-spacing="3">${escapeXml(subtitle)}</text>
  </svg>`;

  renderSvgToPng(svg, tmpPng);
  await animatePngToCinemaMp4({
    artworkPngPath: tmpPng,
    outMp4Path: outMp4,
    durationSec,
    w,
    h,
    fps,
    accentHex: '#DC2626',
    audioFreqHz: variant === 'outro' ? 98 : 130
  });
  try {
    fs.unlinkSync(tmpPng);
  } catch {
    // ignore
  }

  const record: RenderedAssetRecord = {
    id: uuidv4(),
    cache_hash: cacheHash,
    channel_id: channel.id,
    asset_type: variant,
    title: `${channel.name} — ${variant.toUpperCase()}`,
    file_path: outMp4,
    public_url: `/cinema-cache/${fileName}`,
    duration: durationSec,
    status: 'ready',
    created_at: new Date().toISOString()
  };
  saveRenderedAsset(record);
  return record;
}

/**
 * 2. Coming Next Studio Video Generator (8 Templates + Live Countdown!)
 */
export async function renderComingNextVideo(
  channel: Channel,
  movie: MediaItem,
  showtimeStr: string,
  durationSec = 6,
  templateKey = 'auto'
): Promise<RenderedAssetRecord> {
  const { w, h, fps } = getChannelDims(channel);
  const tpl = selectTemplateForMovie(templateKey, movie);
  const logoUri = loadImageAsDataUri(channel.logo_path);
  const posterUri = await resolvePosterDataUri(movie);

  const cacheHash = hashPayload({
    v: 2,
    type: 'coming_next',
    ch: channel.id,
    movie: movie.id,
    title: movie.title,
    showtime: showtimeStr,
    tpl: tpl.key,
    dur: durationSec,
    w,
    h
  });
  const cached = getCachedAssetByHash(cacheHash);
  if (cached && fs.existsSync(cached.file_path)) return cached;

  const fileName = `coming_next_${cacheHash}.mp4`;
  const outMp4 = path.join(CINEMA_CACHE_DIR, fileName);
  const tmpPng = path.join(CINEMA_CACHE_DIR, `coming_next_${cacheHash}.png`);

  const durMins = Math.max(1, Math.round((movie.duration || 90) / 60));
  const svg = `
  <svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">
    <defs>
      <linearGradient id="bg" x1="0%" y1="0%" x2="100%" y2="100%">
        <stop offset="0%" stop-color="${tpl.bg_color}"/>
        <stop offset="55%" stop-color="#14090D"/>
        <stop offset="100%" stop-color="#040406"/>
      </linearGradient>
    </defs>
    <rect width="${w}" height="${h}" fill="url(#bg)"/>
    <polygon points="0,0 ${Math.round(w * 0.44)},0 ${Math.round(w * 0.34)},${h} 0,${h}" fill="${tpl.accent_color}" opacity="0.12"/>
    <rect x="44" y="38" width="320" height="44" rx="8" fill="${tpl.accent_color}"/>
    <text x="204" y="68" text-anchor="middle" font-family="Arial" font-weight="900" font-size="22" fill="#FFFFFF" letter-spacing="3">COMING NEXT • بعد قليل</text>
    <text x="44" y="114" font-family="Arial" font-weight="800" font-size="18" fill="#CBD5E1" letter-spacing="3">${escapeXml(tpl.badge_text)}  |  ${escapeXml(channel.name.toUpperCase())}</text>

    <!-- Poster Frame -->
    <rect x="${Math.round(w * 0.05)}" y="${Math.round(h * 0.22)}" width="${Math.round(w * 0.24)}" height="${Math.round(h * 0.64)}" rx="14" fill="#18181B" stroke="${tpl.accent_color}" stroke-width="4"/>
    ${
      posterUri
        ? `<image href="${posterUri}" x="${Math.round(w * 0.05) + 4}" y="${Math.round(h * 0.22) + 4}" width="${Math.round(w * 0.24) - 8}" height="${Math.round(h * 0.64) - 8}" preserveAspectRatio="xMidYMid slice"/>`
        : `<text x="${Math.round(w * 0.17)}" y="${Math.round(h * 0.56)}" text-anchor="middle" font-family="Arial" font-weight="900" font-size="38" fill="${tpl.accent_color}">XIPTV</text>`
    }

    <!-- Movie Details -->
    <text x="${Math.round(w * 0.33)}" y="${Math.round(h * 0.38)}" font-family="Arial" font-weight="900" font-size="${Math.round(h * 0.072)}" fill="${tpl.text_color}">${escapeXml(trimText(movie.title, 26))}</text>
    ${movie.title_en ? `<text x="${Math.round(w * 0.33)}" y="${Math.round(h * 0.46)}" font-family="Arial" font-weight="700" font-size="${Math.round(h * 0.036)}" fill="#94A3B8">${escapeXml(trimText(movie.title_en, 34))}</text>` : ''}

    <rect x="${Math.round(w * 0.33)}" y="${Math.round(h * 0.51)}" width="130" height="36" rx="6" fill="#18181B" stroke="#3F3F46" stroke-width="1.5"/>
    <text x="${Math.round(w * 0.33) + 65}" y="${Math.round(h * 0.51) + 24}" text-anchor="middle" font-family="Arial" font-weight="800" font-size="18" fill="#FBBF24">★ ${escapeXml(movie.rating || '8.4')}</text>

    <rect x="${Math.round(w * 0.33) + 145}" y="${Math.round(h * 0.51)}" width="120" height="36" rx="6" fill="#18181B" stroke="#3F3F46" stroke-width="1.5"/>
    <text x="${Math.round(w * 0.33) + 205}" y="${Math.round(h * 0.51) + 24}" text-anchor="middle" font-family="Arial" font-weight="800" font-size="18" fill="#FFFFFF">${escapeXml(movie.year || '2026')}</text>

    <rect x="${Math.round(w * 0.33) + 280}" y="${Math.round(h * 0.51)}" width="170" height="36" rx="6" fill="#18181B" stroke="#3F3F46" stroke-width="1.5"/>
    <text x="${Math.round(w * 0.33) + 365}" y="${Math.round(h * 0.51) + 24}" text-anchor="middle" font-family="Arial" font-weight="800" font-size="18" fill="#E2E8F0">${escapeXml(trimText(movie.category || 'CINEMA', 14))}</text>

    <text x="${Math.round(w * 0.33)}" y="${Math.round(h * 0.65)}" font-family="Arial" font-weight="600" font-size="20" fill="#CBD5E1">${escapeXml(trimText(movie.description || 'عرض سينمائي حصري بجودة فائقة على شبكة XIPTV CINEMA STUDIO.', 64))}</text>

    <rect x="${Math.round(w * 0.33)}" y="${Math.round(h * 0.72)}" width="350" height="58" rx="10" fill="${tpl.accent_color}" opacity="0.95"/>
    <text x="${Math.round(w * 0.33) + 175}" y="${Math.round(h * 0.72) + 38}" text-anchor="middle" font-family="Arial" font-weight="900" font-size="24" fill="#FFFFFF">SHOWTIME ${escapeXml(showtimeStr)}  •  ${durMins} MIN</text>

    ${logoUri ? `<image href="${logoUri}" x="${w - 220}" y="${h - 92}" width="180" height="60" preserveAspectRatio="xMidYMid meet"/>` : ''}
  </svg>`;

  renderSvgToPng(svg, tmpPng);
  await animatePngToCinemaMp4({
    artworkPngPath: tmpPng,
    outMp4Path: outMp4,
    durationSec,
    w,
    h,
    fps,
    accentHex: tpl.accent_color,
    countdown: true,
    audioFreqHz: 146
  });
  try {
    fs.unlinkSync(tmpPng);
  } catch {
    // ignore
  }

  const record: RenderedAssetRecord = {
    id: uuidv4(),
    cache_hash: cacheHash,
    channel_id: channel.id,
    asset_type: 'coming_next',
    title: `Coming Next: ${movie.title}`,
    file_path: outMp4,
    public_url: `/cinema-cache/${fileName}`,
    duration: durationSec,
    status: 'ready',
    created_at: new Date().toISOString()
  };
  saveRenderedAsset(record);
  return record;
}

/**
 * 3. Cinematic Promo Generator (5-60s animated MP4 using real movie clip/trailer + SVG motion overlay!)
 */
export async function renderCinematicPromoVideo(
  channel: Channel,
  movie: MediaItem,
  showtimeStr: string,
  durationSec = 10,
  templateKey = 'auto',
  musicPath?: string
): Promise<RenderedAssetRecord> {
  const { w, h, fps } = getChannelDims(channel);
  const tpl = selectTemplateForMovie(templateKey, movie);
  const logoUri = loadImageAsDataUri(channel.logo_path);
  const sourceClip =
    movie.trailer_url && fs.existsSync(movie.trailer_url)
      ? movie.trailer_url
      : fs.existsSync(movie.source_path)
        ? movie.source_path
        : undefined;

  const cacheHash = hashPayload({
    v: 2,
    type: 'promo',
    ch: channel.id,
    movie: movie.id,
    title: movie.title,
    showtime: showtimeStr,
    tpl: tpl.key,
    dur: durationSec,
    music: musicPath || '',
    clip: sourceClip || '',
    w,
    h
  });
  const cached = getCachedAssetByHash(cacheHash);
  if (cached && fs.existsSync(cached.file_path)) return cached;

  const fileName = `promo_${cacheHash}.mp4`;
  const outMp4 = path.join(CINEMA_CACHE_DIR, fileName);
  const tmpPng = path.join(CINEMA_CACHE_DIR, `promo_${cacheHash}.png`);

  // Transparent cinematic overlay if backed by real movie clip, or full cinema backdrop if no local clip
  const bgRect = sourceClip
    ? `<rect width="${w}" height="${h}" fill="url(#vig)"/>`
    : `<rect width="${w}" height="${h}" fill="#09090B"/><rect width="${w}" height="${h}" fill="url(#vig)"/>`;

  const svg = `
  <svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">
    <defs>
      <linearGradient id="vig" x1="0%" y1="0%" x2="0%" y2="100%">
        <stop offset="0%" stop-color="#000000" stop-opacity="0.72"/>
        <stop offset="45%" stop-color="#000000" stop-opacity="0.12"/>
        <stop offset="100%" stop-color="#050507" stop-opacity="0.92"/>
      </linearGradient>
    </defs>
    ${bgRect}
    <!-- Letterbox Cinema Bars -->
    <rect x="0" y="0" width="${w}" height="${Math.round(h * 0.09)}" fill="#000000" opacity="0.88"/>
    <rect x="0" y="${Math.round(h * 0.91)}" width="${w}" height="${Math.round(h * 0.09)}" fill="#000000" opacity="0.88"/>

    <!-- Top Left Premiere Badge -->
    <rect x="40" y="${Math.round(h * 0.12)}" width="280" height="38" rx="6" fill="${tpl.accent_color}"/>
    <text x="180" y="${Math.round(h * 0.12) + 26}" text-anchor="middle" font-family="Arial" font-weight="900" font-size="18" fill="#FFFFFF" letter-spacing="3">${escapeXml(tpl.badge_text)}</text>

    ${logoUri ? `<image href="${logoUri}" x="${w - 230}" y="${Math.round(h * 0.11)}" width="190" height="60" preserveAspectRatio="xMidYMid meet"/>` : ''}

    <!-- Bottom Cinema Typography -->
    <text x="48" y="${Math.round(h * 0.75)}" font-family="Arial" font-weight="900" font-size="${Math.round(h * 0.082)}" fill="#FFFFFF">${escapeXml(trimText(movie.title.toUpperCase(), 26))}</text>
    <text x="48" y="${Math.round(h * 0.82)}" font-family="Arial" font-weight="800" font-size="22" fill="#E2E8F0">${escapeXml(movie.year || '2026')}  •  ${escapeXml(trimText(movie.category || 'ACTION', 16))}  •  ★ ${escapeXml(movie.rating || '8.5')}  •  ON ${escapeXml(channel.name.toUpperCase())} AT ${escapeXml(showtimeStr)}</text>
    <rect x="48" y="${Math.round(h * 0.85)}" width="240" height="5" fill="${tpl.accent_color}"/>
  </svg>`;

  renderSvgToPng(svg, tmpPng);
  await animatePngToCinemaMp4({
    artworkPngPath: tmpPng,
    outMp4Path: outMp4,
    durationSec,
    w,
    h,
    fps,
    accentHex: tpl.accent_color,
    musicPath,
    sourceClipPath: sourceClip,
    audioFreqHz: 120
  });
  try {
    fs.unlinkSync(tmpPng);
  } catch {
    // ignore
  }

  const record: RenderedAssetRecord = {
    id: uuidv4(),
    cache_hash: cacheHash,
    channel_id: channel.id,
    asset_type: 'promo',
    title: `Promo: ${movie.title}`,
    file_path: outMp4,
    public_url: `/cinema-cache/${fileName}`,
    duration: durationSec,
    status: 'ready',
    created_at: new Date().toISOString()
  };
  saveRenderedAsset(record);
  return record;
}

/**
 * 4. NOW SHOWING Screen Video Generator
 */
export async function renderNowShowingVideo(
  channel: Channel,
  movie: MediaItem,
  durationSec = 4,
  templateKey = 'auto'
): Promise<RenderedAssetRecord> {
  const { w, h, fps } = getChannelDims(channel);
  const tpl = selectTemplateForMovie(templateKey, movie);
  const logoUri = loadImageAsDataUri(channel.logo_path);

  const cacheHash = hashPayload({
    v: 2,
    type: 'now_showing',
    ch: channel.id,
    movie: movie.id,
    title: movie.title,
    tpl: tpl.key,
    dur: durationSec,
    w,
    h
  });
  const cached = getCachedAssetByHash(cacheHash);
  if (cached && fs.existsSync(cached.file_path)) return cached;

  const fileName = `now_showing_${cacheHash}.mp4`;
  const outMp4 = path.join(CINEMA_CACHE_DIR, fileName);
  const tmpPng = path.join(CINEMA_CACHE_DIR, `now_showing_${cacheHash}.png`);

  const svg = `
  <svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">
    <rect width="${w}" height="${h}" fill="#050507"/>
    <rect x="${Math.round(w * 0.14)}" y="${Math.round(h * 0.25)}" width="${Math.round(w * 0.72)}" height="${Math.round(h * 0.50)}" rx="18" fill="#0E0E13" stroke="${tpl.accent_color}" stroke-width="3"/>
    <rect x="${Math.round(w * 0.36)}" y="${Math.round(h * 0.22)}" width="${Math.round(w * 0.28)}" height="44" rx="22" fill="${tpl.accent_color}"/>
    <text x="${Math.round(w / 2)}" y="${Math.round(h * 0.22) + 30}" text-anchor="middle" font-family="Arial" font-weight="900" font-size="22" fill="#FFFFFF" letter-spacing="4">NOW SHOWING</text>
    <text x="${Math.round(w / 2)}" y="${Math.round(h * 0.49)}" text-anchor="middle" font-family="Arial" font-weight="900" font-size="${Math.round(h * 0.08)}" fill="#FFFFFF">${escapeXml(trimText(movie.title, 26))}</text>
    <text x="${Math.round(w / 2)}" y="${Math.round(h * 0.60)}" text-anchor="middle" font-family="Arial" font-weight="700" font-size="24" fill="#CBD5E1">${escapeXml(movie.year || '2026')}  •  ${escapeXml(trimText(movie.category || 'CINEMA', 18))}  •  ★ ${escapeXml(movie.rating || '8.4')}</text>
    <text x="${Math.round(w / 2)}" y="${Math.round(h * 0.69)}" text-anchor="middle" font-family="Arial" font-weight="800" font-size="20" fill="${tpl.accent_color}" letter-spacing="3">${escapeXml(channel.name.toUpperCase())}</text>
    ${logoUri ? `<image href="${logoUri}" x="${Math.round(w / 2) - 85}" y="${h - 90}" width="170" height="54" preserveAspectRatio="xMidYMid meet"/>` : ''}
  </svg>`;

  renderSvgToPng(svg, tmpPng);
  await animatePngToCinemaMp4({
    artworkPngPath: tmpPng,
    outMp4Path: outMp4,
    durationSec,
    w,
    h,
    fps,
    accentHex: tpl.accent_color,
    audioFreqHz: 164
  });
  try {
    fs.unlinkSync(tmpPng);
  } catch {
    // ignore
  }

  const record: RenderedAssetRecord = {
    id: uuidv4(),
    cache_hash: cacheHash,
    channel_id: channel.id,
    asset_type: 'now_showing',
    title: `Now Showing: ${movie.title}`,
    file_path: outMp4,
    public_url: `/cinema-cache/${fileName}`,
    duration: durationSec,
    status: 'ready',
    created_at: new Date().toISOString()
  };
  saveRenderedAsset(record);
  return record;
}

/**
 * 5. On-Air Schedule Graphics Video Generator (2..10 Movies with real showtimes!)
 */
export async function renderOnAirScheduleVideo(
  channel: Channel,
  upcoming: { movie: MediaItem; showtime: string }[],
  scheduleTitle = 'TONIGHT ON XCINEMA',
  durationSec = 8
): Promise<RenderedAssetRecord> {
  const { w, h, fps } = getChannelDims(channel);
  const items = upcoming.slice(0, 10);
  const logoUri = loadImageAsDataUri(channel.logo_path);

  const cacheHash = hashPayload({
    v: 2,
    type: 'schedule',
    ch: channel.id,
    title: scheduleTitle,
    dur: durationSec,
    items: items.map((x) => `${x.movie.id}:${x.showtime}`),
    w,
    h
  });
  const cached = getCachedAssetByHash(cacheHash);
  if (cached && fs.existsSync(cached.file_path)) return cached;

  const fileName = `schedule_${cacheHash}.mp4`;
  const outMp4 = path.join(CINEMA_CACHE_DIR, fileName);
  const tmpPng = path.join(CINEMA_CACHE_DIR, `schedule_${cacheHash}.png`);

  const displayItems = items.slice(0, Math.min(items.length, 6));
  const cols = displayItems.length <= 3 ? Math.max(1, displayItems.length) : 3;
  const rows = Math.ceil(displayItems.length / cols);
  const cardGap = 20;
  const gridLeft = 48;
  const gridTop = 128;
  const gridW = w - 96;
  const gridH = h - 180;
  const cardW = Math.floor((gridW - cardGap * (cols - 1)) / cols);
  const cardH = Math.floor((gridH - cardGap * (rows - 1)) / rows);

  const posterUris = await Promise.all(displayItems.map((entry) => resolvePosterDataUri(entry.movie)));
  const cardsSvg = displayItems
    .map((entry, idx) => {
      const col = idx % cols;
      const row = Math.floor(idx / cols);
      const cx = gridLeft + col * (cardW + cardGap);
      const cy = gridTop + row * (cardH + cardGap);
      const isNext = idx === 0;
      const posterUri = posterUris[idx];
      return `
        <g>
          <rect x="${cx}" y="${cy}" width="${cardW}" height="${cardH}" rx="12" fill="#121218" stroke="${isNext ? '#DC2626' : '#27272A'}" stroke-width="${isNext ? 3 : 1.5}"/>
          ${posterUri ? `<image href="${posterUri}" x="${cx + 10}" y="${cy + 10}" width="${Math.round(cardW * 0.34)}" height="${cardH - 20}" preserveAspectRatio="xMidYMid slice"/>` : `<rect x="${cx + 10}" y="${cy + 10}" width="${Math.round(cardW * 0.34)}" height="${cardH - 20}" rx="8" fill="#1F1F27"/>`}
          <rect x="${cx + Math.round(cardW * 0.38)}" y="${cy + 16}" width="110" height="30" rx="6" fill="${isNext ? '#DC2626' : '#27272A'}"/>
          <text x="${cx + Math.round(cardW * 0.38) + 55}" y="${cy + 37}" text-anchor="middle" font-family="Arial" font-weight="900" font-size="16" fill="#FFFFFF">${escapeXml(entry.showtime)}</text>
          <text x="${cx + Math.round(cardW * 0.38)}" y="${cy + 78}" font-family="Arial" font-weight="900" font-size="${rows === 1 ? 22 : 18}" fill="#FFFFFF">${escapeXml(trimText(entry.movie.title, 18))}</text>
          <text x="${cx + Math.round(cardW * 0.38)}" y="${cy + 106}" font-family="Arial" font-weight="700" font-size="15" fill="#94A3B8">${escapeXml(entry.movie.year || '2026')} • ★ ${escapeXml(entry.movie.rating || '8.3')}</text>
          <text x="${cx + Math.round(cardW * 0.38)}" y="${cy + 132}" font-family="Arial" font-weight="700" font-size="14" fill="#EF4444">${isNext ? 'UP NEXT • الفيلم القادم' : escapeXml(trimText(entry.movie.category || 'CINEMA', 14))}</text>
        </g>
      `;
    })
    .join('');

  const svg = `
  <svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">
    <defs>
      <linearGradient id="bg" x1="0%" y1="0%" x2="100%" y2="100%">
        <stop offset="0%" stop-color="#1A0508"/>
        <stop offset="50%" stop-color="#09090D"/>
        <stop offset="100%" stop-color="#050507"/>
      </linearGradient>
    </defs>
    <rect width="${w}" height="${h}" fill="url(#bg)"/>
    <rect x="48" y="34" width="10" height="62" rx="4" fill="#DC2626"/>
    <text x="74" y="68" font-family="Arial" font-weight="900" font-size="34" fill="#FFFFFF" letter-spacing="3">${escapeXml(scheduleTitle)}</text>
    <text x="74" y="96" font-family="Arial" font-weight="700" font-size="18" fill="#CBD5E1">${escapeXml(channel.name.toUpperCase())}  •  24/7 BROADCAST SCHEDULE</text>
    ${logoUri ? `<image href="${logoUri}" x="${w - 230}" y="34" width="182" height="58" preserveAspectRatio="xMidYMid meet"/>` : ''}
    ${cardsSvg}
  </svg>`;

  renderSvgToPng(svg, tmpPng);
  await animatePngToCinemaMp4({
    artworkPngPath: tmpPng,
    outMp4Path: outMp4,
    durationSec,
    w,
    h,
    fps,
    accentHex: '#DC2626',
    audioFreqHz: 118
  });
  try {
    fs.unlinkSync(tmpPng);
  } catch {
    // ignore
  }

  const record: RenderedAssetRecord = {
    id: uuidv4(),
    cache_hash: cacheHash,
    channel_id: channel.id,
    asset_type: 'schedule',
    title: `${scheduleTitle} (${items.length} movies)`,
    file_path: outMp4,
    public_url: `/cinema-cache/${fileName}`,
    duration: durationSec,
    status: 'ready',
    created_at: new Date().toISOString()
  };
  saveRenderedAsset(record);
  return record;
}

/**
 * 6. Compact On-Screen Coming Next Overlay Card PNG (never blocks movie subtitles!)
 */
export function renderComingNextOverlayPng(
  channel: Channel,
  nextMovie: MediaItem,
  showtimeStr: string,
  cfg: ComingNextOverlayConfig
): string {
  const hash = hashPayload({
    v: 1,
    ch: channel.id,
    m: nextMovie.id,
    t: nextMovie.title,
    st: showtimeStr,
    cfg
  });
  const outPng = path.join(CINEMA_CACHE_DIR, `overlay_next_${hash}.png`);
  if (fs.existsSync(outPng)) return outPng;

  const cw = Math.max(260, Math.min(520, cfg.scale || 340));
  const ch = Math.round(cw * 0.29);
  const posterUri = loadImageAsDataUri(nextMovie.thumbnail || nextMovie.poster_url);

  const svg = `
  <svg xmlns="http://www.w3.org/2000/svg" width="${cw}" height="${ch}" viewBox="0 0 ${cw} ${ch}">
    <rect x="2" y="2" width="${cw - 4}" height="${ch - 4}" rx="12" fill="${cfg.bgColor || '#09090B'}" fill-opacity="${(cfg.opacity ?? 0.92).toFixed(2)}" stroke="${cfg.accentColor || '#DC2626'}" stroke-width="2.5"/>
    <rect x="2" y="2" width="8" height="${ch - 4}" rx="4" fill="${cfg.accentColor || '#DC2626'}"/>
    ${
      posterUri
        ? `<image href="${posterUri}" x="18" y="10" width="${Math.round(ch * 0.62)}" height="${ch - 20}" preserveAspectRatio="xMidYMid slice"/>`
        : `<rect x="18" y="10" width="${Math.round(ch * 0.62)}" height="${ch - 20}" rx="6" fill="#18181B"/>`
    }
    <text x="${Math.round(ch * 0.62) + 28}" y="${Math.round(ch * 0.34)}" font-family="Arial" font-weight="900" font-size="${Math.round(ch * 0.16)}" fill="${cfg.accentColor || '#EF4444'}">${escapeXml(trimText(cfg.label || 'COMING NEXT', 26))}</text>
    <text x="${Math.round(ch * 0.62) + 28}" y="${Math.round(ch * 0.64)}" font-family="Arial" font-weight="900" font-size="${Math.round(ch * 0.21)}" fill="${cfg.textColor || '#FFFFFF'}">${escapeXml(trimText(nextMovie.title, 22))}</text>
    <text x="${Math.round(ch * 0.62) + 28}" y="${Math.round(ch * 0.86)}" font-family="Arial" font-weight="700" font-size="${Math.round(ch * 0.15)}" fill="#CBD5E1">${escapeXml(showtimeStr)}  •  ★ ${escapeXml(nextMovie.rating || '8.4')}</text>
  </svg>`;

  renderSvgToPng(svg, outPng);
  return outPng;
}

/**
 * Pre-renders the entire upcoming Cinema Cycle assets for a channel in the background (with SHA-256 cache).
 */
export async function preRenderChannelCinemaPack(
  channel: Channel,
  schedule: ScheduleItem[]
): Promise<{ rendered: RenderedAssetRecord[]; errors: string[] }> {
  const cycle = parseCinemaCycle(channel);
  const rendered: RenderedAssetRecord[] = [];
  const errors: string[] = [];
  const movies = schedule.filter((s) => s.enabled === 1 && s.media).map((s) => s.media!);

  try {
    const identStage = cycle.stages.find((s) => s.id === 'ident');
    rendered.push(await renderChannelIdentVideo(channel, identStage?.durationSec || 4, 'ident'));
  } catch (err) {
    errors.push(`Ident: ${(err as Error).message}`);
  }

  if (movies.length > 0) {
    const now = Date.now();
    let cursorMs = now;
    const upcomingPairs: { movie: MediaItem; showtime: string }[] = [];

    for (const m of movies.slice(0, Math.max(2, Math.min(10, cycle.scheduleCount || 4)))) {
      upcomingPairs.push({ movie: m, showtime: formatShowtime(new Date(cursorMs), cycle.timezone) });
      cursorMs += Math.max(60, m.duration || 3600) * 1000 + 30000;
    }

    try {
      const schedStage = cycle.stages.find((s) => s.id === 'schedule');
      rendered.push(
        await renderOnAirScheduleVideo(
          channel,
          upcomingPairs,
          cycle.scheduleTitle || 'TONIGHT ON XCINEMA',
          schedStage?.durationSec || 8
        )
      );
    } catch (err) {
      errors.push(`Schedule: ${(err as Error).message}`);
    }

    const targetMovie = movies[1] || movies[0];
    const targetShowtime = upcomingPairs[1]?.showtime || upcomingPairs[0]?.showtime || formatShowtime(new Date(), cycle.timezone);

    try {
      const promoStage = cycle.stages.find((s) => s.id === 'promo');
      rendered.push(
        await renderCinematicPromoVideo(
          channel,
          targetMovie,
          targetShowtime,
          promoStage?.durationSec || 10,
          cycle.templateKey,
          cycle.promoMusicPath
        )
      );
    } catch (err) {
      errors.push(`Promo: ${(err as Error).message}`);
    }

    try {
      const cnStage = cycle.stages.find((s) => s.id === 'coming_next');
      rendered.push(
        await renderComingNextVideo(channel, targetMovie, targetShowtime, cnStage?.durationSec || 6, cycle.templateKey)
      );
    } catch (err) {
      errors.push(`ComingNext: ${(err as Error).message}`);
    }

    try {
      const nsStage = cycle.stages.find((s) => s.id === 'now_showing');
      rendered.push(
        await renderNowShowingVideo(channel, movies[0], nsStage?.durationSec || 4, cycle.templateKey)
      );
    } catch (err) {
      errors.push(`NowShowing: ${(err as Error).message}`);
    }
  }

  return { rendered, errors };
}
