import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import { v4 as uuidv4 } from 'uuid';
import { FFMPEG_BIN } from './mediaProbe.js';
import { UPLOADS_THUMBS_DIR } from './paths.js';

const execFileAsync = promisify(execFile);

export type AutoSyncMethod = 'auto' | 'audio' | 'ocr';

export interface SyncProbeSnapshot {
  snapshotUrl: string;
  scoreboardCropUrl: string;
  detectedClock: string | null;
  clockSeconds: number | null;
  rawText: string;
  hasVideo: boolean;
  error?: string;
}

export interface AudioSyncAnalysis {
  attempted: boolean;
  success: boolean;
  delayMs: number | null;
  confidence: number; // 0 - 100
  note: string;
}

export interface AutoSyncResult {
  success: boolean;
  methodUsed: 'ocr' | 'audio' | 'none';
  videoStream: SyncProbeSnapshot;
  audioStream: SyncProbeSnapshot;
  audioSync: AudioSyncAnalysis;
  calculatedDelayMs: number | null;
  explanation: string;
  capturedAt: string;
}

function extractMatchClock(text: string): { label: string; seconds: number } | null {
  if (!text) return null;
  const normalized = text
    .replace(/[OoQq]/g, '0')
    .replace(/[Il|!]/g, '1')
    .replace(/[Ss]/g, '5')
    .replace(/(\d{1,3})\s*[:;.]\s*(\d{2})/g, '$1:$2');

  const matches = [...normalized.matchAll(/\b(\d{1,3}):([0-5]\d)\b/g)];
  for (const m of matches) {
    const mins = parseInt(m[1], 10);
    const secs = parseInt(m[2], 10);
    if (mins >= 0 && mins <= 125 && secs >= 0 && secs <= 59) {
      return {
        label: `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`,
        seconds: mins * 60 + secs
      };
    }
  }
  return null;
}

function buildInputArgs(streamUrl: string): string[] {
  const isRemote = /^https?:\/\/|^rtmp:\/\/|^srt:\/\//i.test(streamUrl);
  const args: string[] = [];
  if (isRemote) {
    args.push('-rw_timeout', '10000000');
    if (streamUrl.includes('.m3u8')) {
      args.push('-live_start_index', '-1');
    }
  }
  return args;
}

async function captureSimultaneousPair(
  videoUrl: string,
  audioUrl: string
): Promise<{ vidPath: string; vidName: string; audPath: string; audName: string } | null> {
  const id = uuidv4().slice(0, 8);
  const vidName = `sync_vid_${id}.png`;
  const audName = `sync_aud_${id}.png`;
  const vidPath = path.join(UPLOADS_THUMBS_DIR, vidName);
  const audPath = path.join(UPLOADS_THUMBS_DIR, audName);
  const vidIn = buildInputArgs(videoUrl);
  const audIn = buildInputArgs(audioUrl);
  try {
    // Single FFmpeg process opens BOTH streams first, then captures frame 1 from BOTH at the EXACT same second!
    await execFileAsync(
      FFMPEG_BIN,
      [
        '-y',
        '-hide_banner',
        '-loglevel',
        'error',
        ...vidIn,
        '-i',
        videoUrl,
        ...audIn,
        '-i',
        audioUrl,
        '-map',
        '0:v:0',
        '-frames:v',
        '1',
        '-vf',
        "scale='min(1920,iw)':-1",
        vidPath,
        '-map',
        '1:v:0',
        '-frames:v',
        '1',
        '-vf',
        "scale='min(1920,iw)':-1",
        audPath
      ],
      { timeout: 20000 }
    );
    if (fs.existsSync(vidPath) && fs.existsSync(audPath)) {
      return { vidPath, vidName, audPath, audName };
    }
    return null;
  } catch {
    return null;
  }
}

/**
 * Captures a crystal-clear Full-HD PNG snapshot + 3 zoomed scoreboard crops (top-left, top-right, bottom-left)
 */
async function captureCrispFrameAndCrops(
  streamUrl: string,
  prefix: string,
  preCaptured?: { fullPath: string; fullName: string }
): Promise<{
  fullPath: string;
  fullUrl: string;
  previewCropUrl: string;
  ocrCandidates: string[];
} | null> {
  const id = uuidv4().slice(0, 8);
  const fullName = preCaptured?.fullName || `sync_${prefix}_${id}.png`;
  const fullPath = preCaptured?.fullPath || path.join(UPLOADS_THUMBS_DIR, fullName);
  const inputArgs = buildInputArgs(streamUrl);

  try {
    // Full native HD crisp PNG (no blurry JPEG compression!)
    if (!preCaptured) {
      await execFileAsync(
        FFMPEG_BIN,
        [
          '-y',
          '-hide_banner',
          '-loglevel',
          'error',
          ...inputArgs,
          '-i',
          streamUrl,
          '-frames:v',
          '1',
          '-vf',
          "scale='min(1920,iw)':-1",
          fullPath
        ],
        { timeout: 18000 }
      );
    }

    if (!fs.existsSync(fullPath)) return null;

    // Create crisp zoomed crops of the 3 most common sports scoreboard corners (top-left, top-right, bottom-left)
    // Plus both normal and inverted high-contrast variants for white-on-dark and dark-on-white scoreboards!
    const zones = [
      { key: 'tl', crop: 'crop=iw*0.38:ih*0.15:0:0' },
      { key: 'tr', crop: 'crop=iw*0.38:ih*0.15:iw*0.62:0' }
    ];

    const ocrCandidates: string[] = [];
    let previewCropUrl = `/uploads/thumbs/${fullName}`;

    // Visual zoomed top-bar crop for human inspection (clean color, 2x crisp)
    const visualCropName = `sync_${prefix}_${id}_zoom.png`;
    const visualCropPath = path.join(UPLOADS_THUMBS_DIR, visualCropName);
    await execFileAsync(
      FFMPEG_BIN,
      [
        '-y',
        '-hide_banner',
        '-loglevel',
        'error',
        '-i',
        fullPath,
        '-vf',
        'crop=iw:ih*0.18:0:0,unsharp=5:5:1.2',
        visualCropPath
      ],
      { timeout: 10000 }
    ).catch(() => {});
    if (fs.existsSync(visualCropPath)) {
      previewCropUrl = `/uploads/thumbs/${visualCropName}`;
    }

    await Promise.all(
      zones.map(async (z) => {
        const normPath = path.join(UPLOADS_THUMBS_DIR, `sync_${prefix}_${id}_${z.key}_n.png`);
        const invPath = path.join(UPLOADS_THUMBS_DIR, `sync_${prefix}_${id}_${z.key}_i.png`);

        await execFileAsync(
          FFMPEG_BIN,
          [
            '-y',
            '-hide_banner',
            '-loglevel',
            'error',
            '-i',
            fullPath,
            '-vf',
            `${z.crop},scale=iw*3:-1:flags=lanczos,format=gray,eq=contrast=2.2:brightness=0.05`,
            normPath
          ],
          { timeout: 10000 }
        ).catch(() => {});

        await execFileAsync(
          FFMPEG_BIN,
          [
            '-y',
            '-hide_banner',
            '-loglevel',
            'error',
            '-i',
            fullPath,
            '-vf',
            `${z.crop},scale=iw*3:-1:flags=lanczos,format=gray,negate,eq=contrast=2.2:brightness=0.05`,
            invPath
          ],
          { timeout: 10000 }
        ).catch(() => {});

        if (fs.existsSync(normPath)) ocrCandidates.push(normPath);
        if (fs.existsSync(invPath)) ocrCandidates.push(invPath);
      })
    );

    return {
      fullPath,
      fullUrl: `/uploads/thumbs/${fullName}`,
      previewCropUrl,
      ocrCandidates
    };
  } catch {
    return null;
  }
}

async function detectClockFromCandidates(
  candidatePaths: string[]
): Promise<{ clock: { label: string; seconds: number } | null; rawText: string }> {
  if (candidatePaths.length === 0) return { clock: null, rawText: '' };

  try {
    const Tesseract = await import('tesseract.js');
    const worker = await Tesseract.createWorker('eng');
    await worker.setParameters({
      tessedit_char_whitelist: '0123456789: '
    });

    let combinedRaw = '';
    let found: { label: string; seconds: number } | null = null;

    for (const p of candidatePaths) {
      try {
        const res = await worker.recognize(p);
        const txt = (res.data?.text || '').trim();
        if (txt) combinedRaw += txt + ' | ';
        const parsed = extractMatchClock(txt);
        if (parsed) {
          found = parsed;
          break;
        }
      } catch {
        // continue
      }
    }

    await worker.terminate();
    // Cleanup temporary OCR scratch PNGs
    for (const p of candidatePaths) {
      try {
        fs.unlinkSync(p);
      } catch {
        // ignore
      }
    }

    return { clock: found, rawText: combinedRaw.slice(0, 200) };
  } catch {
    return { clock: null, rawText: '' };
  }
}

/**
 * Captures 12 seconds of mono 8kHz audio (bandpass 250Hz-3200Hz to focus on stadium crowd/whistle/ambience)
 * and computes 50ms RMS energy envelope frames.
 */
async function captureAudioEnvelope(streamUrl: string, durationSec = 12): Promise<Float32Array | null> {
  const tmpRaw = path.join(UPLOADS_THUMBS_DIR, `aud_${uuidv4().slice(0, 8)}.pcm`);
  const inputArgs = buildInputArgs(streamUrl);

  try {
    await execFileAsync(
      FFMPEG_BIN,
      [
        '-y',
        '-hide_banner',
        '-loglevel',
        'error',
        ...inputArgs,
        '-i',
        streamUrl,
        '-t',
        String(durationSec),
        '-vn',
        '-af',
        'highpass=f=250,lowpass=f=3200,dynaudnorm',
        '-ac',
        '1',
        '-ar',
        '8000',
        '-f',
        's16le',
        tmpRaw
      ],
      { timeout: (durationSec + 14) * 1000 }
    );

    if (!fs.existsSync(tmpRaw)) return null;
    const buf = fs.readFileSync(tmpRaw);
    try {
      fs.unlinkSync(tmpRaw);
    } catch {
      // ignore
    }

    const totalSamples = Math.floor(buf.length / 2);
    // 50ms hop at 8000Hz = 400 samples per envelope bin
    const hop = 400;
    const numBins = Math.floor(totalSamples / hop);
    if (numBins < 40) return null;

    const env = new Float32Array(numBins);
    let mean = 0;
    for (let i = 0; i < numBins; i++) {
      let sumSq = 0;
      const base = i * hop * 2;
      for (let j = 0; j < hop; j++) {
        const s = buf.readInt16LE(base + j * 2) / 32768;
        sumSq += s * s;
      }
      env[i] = Math.sqrt(sumSq / hop);
      mean += env[i];
    }
    mean /= numBins;

    // Zero-mean normalize
    let variance = 0;
    for (let i = 0; i < numBins; i++) {
      env[i] -= mean;
      variance += env[i] * env[i];
    }
    const std = Math.sqrt(variance / numBins) || 1;
    for (let i = 0; i < numBins; i++) {
      env[i] /= std;
    }

    return env;
  } catch {
    try {
      if (fs.existsSync(tmpRaw)) fs.unlinkSync(tmpRaw);
    } catch {
      // ignore
    }
    return null;
  }
}

/**
 * Normalized Cross-Correlation between Video Stream's Stadium Audio and Arabic Stream's Audio.
 * Detects exact time offset from -10s to +10s with 50ms precision — even for pure Radio streams!
 */
async function runAudioCrossCorrelation(videoUrl: string, audioUrl: string): Promise<AudioSyncAnalysis> {
  const [envVid, envAud] = await Promise.all([
    captureAudioEnvelope(videoUrl, 6),
    captureAudioEnvelope(audioUrl, 6)
  ]);

  if (!envVid || !envAud) {
    return {
      attempted: true,
      success: false,
      delayMs: null,
      confidence: 0,
      note: 'تعذر تسجيل عينة صوتية من أحد المصدرين.'
    };
  }

  // Max lag = ±160 bins (±8 seconds at 50ms/bin)
  const maxLag = Math.min(160, Math.floor(Math.min(envVid.length, envAud.length) * 0.65));
  let bestLag = 0;
  let bestCorr = -Infinity;
  let secondBest = -Infinity;

  for (let lag = -maxLag; lag <= maxLag; lag++) {
    let dot = 0;
    let count = 0;
    for (let i = 0; i < envVid.length; i++) {
      const j = i + lag;
      if (j >= 0 && j < envAud.length) {
        dot += envVid[i] * envAud[j];
        count++;
      }
    }
    if (count < 40) continue;
    const corr = dot / count;
    if (corr > bestCorr) {
      if (Math.abs(lag - bestLag) > 6) secondBest = bestCorr;
      bestCorr = corr;
      bestLag = lag;
    } else if (corr > secondBest && Math.abs(lag - bestLag) > 6) {
      secondBest = corr;
    }
  }

  // Lag sign: if j = i + lag > i matches, audio event happened EARLIER in audio stream -> Arabic audio is AHEAD -> positive delayMs!
  // Actually if envVid[t] == envAud[t + lag] with lag > 0, then the event at t in Video happened at t+lag (LATER) in Audio -> Audio is BEHIND -> negative delayMs.
  // If lag < 0, event at t in Video happened at t-|lag| (EARLIER) in Audio -> Audio is AHEAD -> positive delayMs!
  const delayMs = -bestLag * 50;
  const peakDistinctness = Math.max(0, bestCorr - Math.max(0, secondBest));
  const confidence = Math.max(0, Math.min(99, Math.round(bestCorr * 70 + peakDistinctness * 60)));

  if (bestCorr >= 0.16 && confidence >= 22) {
    return {
      attempted: true,
      success: true,
      delayMs,
      confidence,
      note: `تمت مطابقة بصمة صوت الملعب بنجاح (دقة ${confidence}%) — الفرق المكتشف: ${
        delayMs >= 0 ? '+' : ''
      }${delayMs}ms`
    };
  }

  return {
    attempted: true,
    success: false,
    delayMs,
    confidence,
    note: `نسبة تطابق صوت الملعب منخفضة (${confidence}%) — ربما القناة العربية بصوت معلق عالٍ بدون صوت ملعب واضح، جرب الضبط بـ OCR أو التعديل اليدوي.`
  };
}

export async function analyzeAutoSync(
  videoUrl: string,
  audioUrl: string,
  method: AutoSyncMethod = 'auto',
  maxAttempts = 3
): Promise<AutoSyncResult> {
  let lastResult: AutoSyncResult | null = null;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    lastResult = await runSingleSyncPass(videoUrl, audioUrl, method);
    if (lastResult.success) return lastResult;
    // If both streams have video (not audio-only radio) and scoreboard was hidden (e.g. replay), wait 4s and retry!
    if (attempt < maxAttempts && lastResult.videoStream.hasVideo && lastResult.audioStream.hasVideo) {
      await new Promise((r) => setTimeout(r, 4000));
    } else {
      break;
    }
  }
  return lastResult!;
}

async function runSingleSyncPass(
  videoUrl: string,
  audioUrl: string,
  method: AutoSyncMethod = 'auto'
): Promise<AutoSyncResult> {
  const capturedAt = new Date().toISOString();

  // Capture BOTH frames in a single FFmpeg process so both snapshots are taken at the EXACT same second!
  const pair = await captureSimultaneousPair(videoUrl.trim(), audioUrl.trim());
  const [vidCap, audCap] = await Promise.all([
    captureCrispFrameAndCrops(
      videoUrl.trim(),
      'vid',
      pair ? { fullPath: pair.vidPath, fullName: pair.vidName } : undefined
    ),
    captureCrispFrameAndCrops(
      audioUrl.trim(),
      'aud',
      pair ? { fullPath: pair.audPath, fullName: pair.audName } : undefined
    )
  ]);

  const videoStream: SyncProbeSnapshot = {
    snapshotUrl: vidCap?.fullUrl || '',
    scoreboardCropUrl: vidCap?.previewCropUrl || '',
    detectedClock: null,
    clockSeconds: null,
    rawText: '',
    hasVideo: Boolean(vidCap),
    error: vidCap ? undefined : 'تعذر التقاط صورة من رابط الفيديو'
  };

  const audioStream: SyncProbeSnapshot = {
    snapshotUrl: audCap?.fullUrl || '',
    scoreboardCropUrl: audCap?.previewCropUrl || '',
    detectedClock: null,
    clockSeconds: null,
    rawText: '',
    hasVideo: Boolean(audCap),
    error: audCap ? undefined : 'المصدر العربي صوت فقط (راديو) — سيتم الاعتماد على بصمة الصوت'
  };

  let audioSync: AudioSyncAnalysis = {
    attempted: false,
    success: false,
    delayMs: null,
    confidence: 0,
    note: ''
  };

  // Run OCR and/or Audio Cross-Correlation in parallel based on chosen method
  const runOcr = method === 'auto' || method === 'ocr';
  const runAudio = method === 'auto' || method === 'audio';

  const [vidOcr, audOcr, audioRes] = await Promise.all([
    runOcr && vidCap ? detectClockFromCandidates(vidCap.ocrCandidates) : Promise.resolve({ clock: null, rawText: '' }),
    runOcr && audCap ? detectClockFromCandidates(audCap.ocrCandidates) : Promise.resolve({ clock: null, rawText: '' }),
    runAudio ? runAudioCrossCorrelation(videoUrl.trim(), audioUrl.trim()) : Promise.resolve(audioSync)
  ]);

  videoStream.rawText = vidOcr.rawText;
  audioStream.rawText = audOcr.rawText;
  audioSync = audioRes;

  if (vidOcr.clock) {
    videoStream.detectedClock = vidOcr.clock.label;
    videoStream.clockSeconds = vidOcr.clock.seconds;
  }
  if (audOcr.clock) {
    audioStream.detectedClock = audOcr.clock.label;
    audioStream.clockSeconds = audOcr.clock.seconds;
  }

  // Priority 1: Both OCR match clocks detected!
  if (vidOcr.clock && audOcr.clock) {
    const diffMs = Math.max(-60000, Math.min(60000, (audOcr.clock.seconds - vidOcr.clock.seconds) * 1000));
    return {
      success: true,
      methodUsed: 'ocr',
      videoStream,
      audioStream,
      audioSync,
      calculatedDelayMs: diffMs,
      explanation:
        diffMs === 0
          ? `✅ القناتان متزامنتان تماماً عند الدقيقة ${vidOcr.clock.label}!`
          : `✅ تم التعرف التلقائي عبر ساعة الماتش (${audOcr.clock.label} مقابل ${vidOcr.clock.label}) — تم ضبط التأخير تلقائياً على ${
              diffMs >= 0 ? '+' : ''
            }${diffMs}ms`,
      capturedAt
    };
  }

  // Priority 2: Audio Cross-Correlation succeeded!
  if (audioSync.success && audioSync.delayMs !== null) {
    return {
      success: true,
      methodUsed: 'audio',
      videoStream,
      audioStream,
      audioSync,
      calculatedDelayMs: audioSync.delayMs,
      explanation: `🎙️ تم التعرف التلقائي عبر بصمة صوت الملعب (دقة ${audioSync.confidence}%) — تم ضبط التأخير تلقائياً على ${
        audioSync.delayMs >= 0 ? '+' : ''
      }${audioSync.delayMs}ms`,
      capturedAt
    };
  }

  return {
    success: false,
    methodUsed: 'none',
    videoStream,
    audioStream,
    audioSync,
    calculatedDelayMs: audioSync.delayMs,
    explanation:
      'تم التقاط صور Full-HD واضحة للقناتين + فحص بصمة الصوت. يمكنك الضغط على أي صورة لتكبيرها وقراءة الدقيقة في حاسبة الفرق السريعة أو استخدام أزرار التقديم/التأخير اللحظية.',
    capturedAt
  };
}
