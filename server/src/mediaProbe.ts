import { execFile, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import { v4 as uuidv4 } from 'uuid';
import { SAMPLE_DIR, UPLOADS_LOGOS_DIR, UPLOADS_THUMBS_DIR } from './paths.js';

const execFileAsync = promisify(execFile);

export const FFMPEG_BIN = process.env.FFMPEG_PATH || 'ffmpeg';
export const FFPROBE_BIN = process.env.FFPROBE_PATH || 'ffprobe';

const encoderWorkingCache = new Map<string, boolean>();

/**
 * Verifies once (and caches) whether a hardware FFmpeg encoder (e.g. h264_nvenc, h264_qsv, h264_amf)
 * actually initializes with the installed GPU driver. Prevents endless -40 crash loops on older drivers!
 */
export function isEncoderWorking(encoderName: string): boolean {
  if (!encoderName || encoderName.startsWith('libx')) return true;
  const cached = encoderWorkingCache.get(encoderName);
  if (cached !== undefined) return cached;
  try {
    const res = spawnSync(
      FFMPEG_BIN,
      ['-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i', 'color=c=black:s=256x144:d=0.1', '-frames:v', '1', '-c:v', encoderName, '-f', 'null', '-'],
      { timeout: 3500 }
    );
    const ok = res.status === 0;
    encoderWorkingCache.set(encoderName, ok);
    return ok;
  } catch {
    encoderWorkingCache.set(encoderName, false);
    return false;
  }
}

export interface ProbeResult {
  duration: number;
  width: number;
  height: number;
  codec: string;
  sizeBytes: number;
  hasAudio: boolean;
}

export async function checkFfmpegAvailable(): Promise<{ ffmpeg: boolean; ffprobe: boolean; version: string }> {
  let ffmpegOk = false;
  let ffprobeOk = false;
  let version = 'unavailable';

  try {
    const { stdout } = await execFileAsync(FFMPEG_BIN, ['-version'], { timeout: 5000 });
    ffmpegOk = true;
    const firstLine = stdout.split(/\r?\n/)[0] || '';
    version = firstLine.trim();
  } catch {
    ffmpegOk = false;
  }

  try {
    await execFileAsync(FFPROBE_BIN, ['-version'], { timeout: 5000 });
    ffprobeOk = true;
  } catch {
    ffprobeOk = false;
  }

  return { ffmpeg: ffmpegOk, ffprobe: ffprobeOk, version };
}

export async function probeMedia(inputPath: string): Promise<ProbeResult> {
  const fallback: ProbeResult = {
    duration: 0,
    width: 1280,
    height: 720,
    codec: 'h264',
    sizeBytes: 0,
    hasAudio: true
  };

  try {
    if (!inputPath.startsWith('http://') && !inputPath.startsWith('https://') && !inputPath.startsWith('rtmp://')) {
      if (fs.existsSync(inputPath)) {
        fallback.sizeBytes = fs.statSync(inputPath).size;
      }
    }

    const { stdout } = await execFileAsync(
      FFPROBE_BIN,
      [
        '-v',
        'quiet',
        '-print_format',
        'json',
        '-show_format',
        '-show_streams',
        inputPath
      ],
      { timeout: 15000 }
    );

    const parsed = JSON.parse(stdout);
    const streams = Array.isArray(parsed.streams) ? parsed.streams : [];
    const videoStream = streams.find((s: Record<string, unknown>) => s.codec_type === 'video');
    const audioStream = streams.find((s: Record<string, unknown>) => s.codec_type === 'audio');
    const format = parsed.format || {};

    return {
      duration: Number(format.duration || videoStream?.duration || 0) || 0,
      width: Number(videoStream?.width || 1280),
      height: Number(videoStream?.height || 720),
      codec: String(videoStream?.codec_name || 'h264'),
      sizeBytes: Number(format.size || fallback.sizeBytes || 0),
      hasAudio: Boolean(audioStream)
    };
  } catch {
    return fallback;
  }
}

export async function generateThumbnail(inputPath: string): Promise<string> {
  const filename = `${uuidv4()}.jpg`;
  const outputPath = path.join(UPLOADS_THUMBS_DIR, filename);

  try {
    await execFileAsync(
      FFMPEG_BIN,
      [
        '-y',
        '-ss',
        '00:00:02',
        '-i',
        inputPath,
        '-vframes',
        '1',
        '-vf',
        'scale=480:-1',
        '-q:v',
        '4',
        outputPath
      ],
      { timeout: 15000 }
    );
    if (fs.existsSync(outputPath)) {
      return `/uploads/thumbs/${filename}`;
    }
  } catch {
    // Try frame 0 if video is shorter than 2s
    try {
      await execFileAsync(
        FFMPEG_BIN,
        ['-y', '-i', inputPath, '-vframes', '1', '-vf', 'scale=480:-1', '-q:v', '4', outputPath],
        { timeout: 15000 }
      );
      if (fs.existsSync(outputPath)) {
        return `/uploads/thumbs/${filename}`;
      }
    } catch {
      return '';
    }
  }
  return '';
}

/**
 * Generates a real broadcast test kit using FFmpeg:
 * 1. A 20-second 720p Movie Promo clip (with audio tone)
 * 2. A 10-second 720p Commercial / Ad Break clip
 * 3. A 6-second Station Bumper clip
 * 4. A sleek transparent PNG channel logo
 */
export async function generateSampleBroadcastKit(): Promise<{
  moviePath: string;
  adPath: string;
  bumperPath: string;
  logoPublicPath: string;
  logoDiskPath: string;
}> {
  const moviePath = path.join(SAMPLE_DIR, 'xiptv-sample-movie.mp4');
  const adPath = path.join(SAMPLE_DIR, 'xiptv-sample-ad.mp4');
  const bumperPath = path.join(SAMPLE_DIR, 'xiptv-sample-bumper.mp4');
  const logoFilename = 'xiptv-default-logo.png';
  const logoDiskPath = path.join(UPLOADS_LOGOS_DIR, logoFilename);

  if (!fs.existsSync(moviePath)) {
    await execFileAsync(
      FFMPEG_BIN,
      [
        '-y',
        '-f',
        'lavfi',
        '-i',
        'testsrc2=size=1280x720:rate=25:duration=25',
        '-f',
        'lavfi',
        '-i',
        'sine=frequency=440:sample_rate=48000:duration=25',
        '-c:v',
        'libx264',
        '-preset',
        'ultrafast',
        '-pix_fmt',
        'yuv420p',
        '-c:a',
        'aac',
        '-b:a',
        '128k',
        moviePath
      ],
      { timeout: 30000 }
    );
  }

  if (!fs.existsSync(adPath)) {
    await execFileAsync(
      FFMPEG_BIN,
      [
        '-y',
        '-f',
        'lavfi',
        '-i',
        'smptehdbars=size=1280x720:rate=25:duration=12',
        '-f',
        'lavfi',
        '-i',
        'sine=frequency=660:sample_rate=48000:duration=12',
        '-c:v',
        'libx264',
        '-preset',
        'ultrafast',
        '-pix_fmt',
        'yuv420p',
        '-c:a',
        'aac',
        '-b:a',
        '128k',
        adPath
      ],
      { timeout: 30000 }
    );
  }

  if (!fs.existsSync(bumperPath)) {
    await execFileAsync(
      FFMPEG_BIN,
      [
        '-y',
        '-f',
        'lavfi',
        '-i',
        'rgbtestsrc=size=1280x720:rate=25:duration=8',
        '-f',
        'lavfi',
        '-i',
        'sine=frequency=523:sample_rate=48000:duration=8',
        '-c:v',
        'libx264',
        '-preset',
        'ultrafast',
        '-pix_fmt',
        'yuv420p',
        '-c:a',
        'aac',
        '-b:a',
        '128k',
        bumperPath
      ],
      { timeout: 30000 }
    );
  }

  if (!fs.existsSync(logoDiskPath)) {
    await execFileAsync(
      FFMPEG_BIN,
      [
        '-y',
        '-f',
        'lavfi',
        '-i',
        'color=c=0x4F46E5@0.92:s=260x84:d=1',
        '-vf',
        "format=rgba,drawbox=x=0:y=0:w=260:h=84:color=0xFFFFFF@0.25:t=3,drawtext=text='XIPTV HD':fontcolor=white:fontsize=36:x=(w-text_w)/2:y=(h-text_h)/2",
        '-frames:v',
        '1',
        logoDiskPath
      ],
      { timeout: 15000 }
    );
  }

  return {
    moviePath,
    adPath,
    bumperPath,
    logoPublicPath: `/uploads/logos/${logoFilename}`,
    logoDiskPath
  };
}
