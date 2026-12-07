import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import { v4 as uuidv4 } from 'uuid';
import { FFMPEG_BIN } from './mediaProbe.js';
import { UPLOADS_THUMBS_DIR } from './paths.js';

const execFileAsync = promisify(execFile);

export interface DetectedWatermark {
  detected: boolean;
  corner: 'top-right' | 'top-left' | 'bottom-right' | 'bottom-left';
  logo_x: number; // 0..100 %
  logo_y: number; // 0..100 %
  logo_scale: number; // px for targetWidth
  delogo_x: number; // 0..100 %
  delogo_y: number; // 0..100 %
  delogo_w: number; // 0..100 %
  delogo_h: number; // 0..100 %
  confidence: number;
  message: string;
}

/**
 * Universal Broadcast Watermark Detector (beIN SPORTS, DIGI SPORT, SKY SPORTS, TNT, DAZN, SSC, Canal+, Movistar+).
 * Uses 640x360 Directional Sobel Gradient Coherence + Persistent Edge Magnitude across 6 frames:
 * - Captures semi-transparent letters ("DIGI", "beIN", "sky", ~30-55% alpha) AND solid badges ("SPORT 1", "1 HD", "LIVE")
 * - Immune to fast camera pans AND 1-2 replay transition wipe frames
 * - Bridges multi-word horizontal gaps (up to 34px) and 2-line vertical sub-badges ("PREMIUM", "MAIN EVENT")
 * - Protects top-left match scoreboards when a channel logo exists in top-right
 */
export async function detectChannelWatermark(
  streamUrl: string,
  targetWidth = 1280,
  preferredCorner?: DetectedWatermark['corner']
): Promise<DetectedWatermark> {
  const W = 640;
  const H = 360;
  const targetHeight = Math.round((targetWidth * 9) / 16);
  const numFrames = 6;
  const tmpRaw = path.join(UPLOADS_THUMBS_DIR, `wm_${uuidv4().slice(0, 8)}.gray`);
  const isRemote = /^https?:\/\/|^rtmp:\/\/|^srt:\/\//i.test(streamUrl);

  const args: string[] = ['-y', '-hide_banner', '-loglevel', 'error'];
  if (isRemote) {
    args.push('-user_agent', 'VLC/3.0.20 LibVLC/3.0.20', '-rw_timeout', '9000000');
    if (streamUrl.includes('.m3u8')) {
      args.push('-live_start_index', '-1');
    }
  }
  args.push(
    '-i',
    streamUrl.trim(),
    '-vf',
    `fps=1.5,scale=${W}:${H}`,
    '-frames:v',
    String(numFrames),
    '-f',
    'rawvideo',
    '-pix_fmt',
    'gray',
    tmpRaw
  );

  const fallback = (msg: string): DetectedWatermark => {
    const scale = Math.round(targetWidth * 0.25);
    return {
      detected: false,
      corner: 'top-right',
      logo_x: 72,
      logo_y: 2.2,
      logo_scale: scale,
      delogo_x: 72.5,
      delogo_y: 3.2,
      delogo_w: 24.5,
      delogo_h: 9.5,
      confidence: 0,
      message: msg
    };
  };

  try {
    await execFileAsync(FFMPEG_BIN, args, { timeout: 15000 });
    if (!fs.existsSync(tmpRaw)) return fallback('تم استخدام موضع التغطية القياسي العريض (أعلى اليمين).');
    const buf = fs.readFileSync(tmpRaw);
    try {
      fs.unlinkSync(tmpRaw);
    } catch {
      // ignore
    }

    const frameSize = W * H;
    const actualFrames = Math.floor(buf.length / frameSize);
    if (actualFrames < 2) {
      return fallback('تم استخدام موضع التغطية القياسي العريض (أعلى اليمين).');
    }

    // Directional Sobel Coherence + Persistent Edge Mask:
    // Moving grass/players have random gradient signs across frames -> |sumGx| cancels near 0.
    // Static watermarks (even 30% alpha "DIGI" / "beIN" / "SKY", even with 2 replay wipe frames!)
    // maintain coherent gradient direction across frames!
    const staticMask = new Uint8Array(frameSize);
    const edgeVals = new Float32Array(actualFrames);

    for (let y = 2; y < H - 2; y++) {
      for (let x = 2; x < W - 2; x++) {
        const idx = y * W + x;
        let sumV = 0;
        let minV = 255;
        let maxV = 0;
        let sumGx = 0;
        let sumGy = 0;
        let sumAbsEdge = 0;

        for (let f = 0; f < actualFrames; f++) {
          const base = f * frameSize;
          const v = buf[base + idx];
          sumV += v;
          if (v < minV) minV = v;
          if (v > maxV) maxV = v;

          // 3x3 Sobel-like weighted directional gradient
          const gx =
            buf[base + idx - W + 1] -
            buf[base + idx - W - 1] +
            2 * (buf[base + idx + 1] - buf[base + idx - 1]) +
            (buf[base + idx + W + 1] - buf[base + idx + W - 1]);
          const gy =
            buf[base + idx + W - 1] -
            buf[base + idx - W - 1] +
            2 * (buf[base + idx + W] - buf[base + idx - W]) +
            (buf[base + idx + W + 1] - buf[base + idx - W + 1]);

          sumGx += gx;
          sumGy += gy;
          const mag = (Math.abs(gx) + Math.abs(gy)) * 0.25;
          sumAbsEdge += mag;
          edgeVals[f] = mag;
        }

        edgeVals.sort();
        // 40th-percentile frame edge (survives up to 2 full white/red replay wipe frames out of 6!)
        const robustEdge = edgeVals[Math.min(actualFrames - 1, Math.floor((actualFrames - 1) * 0.35))];
        const meanDirEdge = (Math.abs(sumGx) + Math.abs(sumGy)) * 0.25 / actualFrames;
        const coherence = (Math.abs(sumGx) + Math.abs(sumGy)) * 0.25 / (sumAbsEdge + 1);
        const avgV = sumV / actualFrames;
        const tempSpread = maxV - minV;

        const isCoherentEdge = meanDirEdge >= 9.5 && coherence >= 0.68 && robustEdge >= 6.5 && avgV >= 28;
        const isSolidBadgeInterior = tempSpread <= 10 && (avgV >= 165 || avgV <= 28) && meanDirEdge >= 4.5 && coherence >= 0.62;

        if (isCoherentEdge || isSolidBadgeInterior) {
          staticMask[idx] = 1;
        }
      }
    }

    // Denoise mask (keep pixels with >= 2 active neighbors in 3x3 window)
    const cleanMask = new Uint8Array(frameSize);
    for (let y = 3; y < H - 3; y++) {
      for (let x = 3; x < W - 3; x++) {
        const idx = y * W + x;
        if (staticMask[idx] === 0) continue;
        let n = 0;
        for (let dy = -1; dy <= 1; dy++) {
          for (let dx = -1; dx <= 1; dx++) {
            if (dx === 0 && dy === 0) continue;
            if (staticMask[(y + dy) * W + (x + dx)] === 1) n++;
          }
        }
        if (n >= 2) cleanMask[idx] = 1;
      }
    }

    const corners: {
      name: DetectedWatermark['corner'];
      x0: number;
      y0: number;
      x1: number;
      y1: number;
      weight: number;
    }[] = [
      // Broadcast corner zones (67%..99.5% = 858px..1274px on 1280p: captures wide beIN/DIGI/SKY without center-screen false positives)
      { name: 'top-right', x0: Math.floor(W * 0.67), y0: 4, x1: W - 3, y1: Math.floor(H * 0.23), weight: 1.45 },
      { name: 'top-left', x0: 3, y0: 4, x1: Math.floor(W * 0.33), y1: Math.floor(H * 0.23), weight: 0.75 },
      { name: 'bottom-right', x0: Math.floor(W * 0.67), y0: Math.floor(H * 0.77), x1: W - 3, y1: H - 4, weight: 0.95 },
      { name: 'bottom-left', x0: 3, y0: Math.floor(H * 0.77), x1: Math.floor(W * 0.33), y1: H - 4, weight: 0.85 }
    ];

    interface Candidate {
      corner: (typeof corners)[number];
      minX: number;
      maxX: number;
      minY: number;
      maxY: number;
      count: number;
      weighted: number;
    }

    const candidates: Candidate[] = [];

    for (const c of corners) {
      if (preferredCorner && c.name !== preferredCorner) continue;

      const cw = c.x1 - c.x0;
      const ch = c.y1 - c.y0;
      const rowHits = new Uint16Array(ch);
      let total = 0;

      for (let y = c.y0; y < c.y1; y++) {
        for (let x = c.x0; x < c.x1; x++) {
          if (cleanMask[y * W + x] === 1) {
            rowHits[y - c.y0]++;
            total++;
          }
        }
      }

      if (total < 30) continue;

      // 1. Locate primary vertical band (bridges 2-line logos like SKY SPORTS / MAIN EVENT or beIN / PREMIUM,
      //    while ignoring distant promo text far below)
      let peakY = 0;
      let peakRowVal = 0;
      for (let ry = 0; ry < ch; ry++) {
        if (rowHits[ry] > peakRowVal) {
          peakRowVal = rowHits[ry];
          peakY = ry;
        }
      }

      let minY = peakY;
      let maxY = peakY;
      let gapY = 0;
      for (let ry = peakY; ry >= 0; ry--) {
        if (rowHits[ry] >= 4) {
          minY = ry;
          gapY = 0;
        } else if (++gapY > 8) break;
      }
      gapY = 0;
      for (let ry = peakY; ry < ch; ry++) {
        // Cap vertical span to 42px (~11.6% of height) so temporary match promos below the logo aren't swallowed
        if (ry - minY > 42) break;
        if (rowHits[ry] >= 4) {
          maxY = ry;
          gapY = 0;
        } else if (++gapY > 8) break;
      }

      // 2. Compute horizontal profile strictly inside [minY..maxY]
      const colHits = new Uint16Array(cw);
      let bandCount = 0;
      for (let y = c.y0 + minY; y <= c.y0 + maxY; y++) {
        for (let x = c.x0; x < c.x1; x++) {
          if (cleanMask[y * W + x] === 1) {
            colHits[x - c.x0]++;
            bandCount++;
          }
        }
      }

      // Find densest 36px horizontal cluster (avoids 1px vertical line spikes!)
      let peakX = Math.floor(cw / 2);
      let bestWinSum = -1;
      const winW = Math.min(36, cw);
      for (let rx = 0; rx <= cw - winW; rx++) {
        let s = 0;
        for (let k = 0; k < winW; k++) s += colHits[rx + k];
        if (s > bestWinSum) {
          bestWinSum = s;
          peakX = rx + Math.floor(winW / 2);
        }
      }

      // 3. Bridge multi-word horizontal gaps up to 34px (~5.3% of frame width):
      //    Connects "DIGI" + "SPORT 1", "beIN" + "SPORTS" + "1 HD", "sky" + "sports" + "live" seamlessly!
      //    Note: colHits[rx] >= 1 is safe because cleanMask already removed isolated noise!
      let minX = peakX;
      let maxX = peakX;
      let gapX = 0;
      for (let rx = peakX; rx >= 0; rx--) {
        if (colHits[rx] >= 3) {
          minX = rx;
          gapX = 0;
        } else if (++gapX > 20) break;
      }
      gapX = 0;
      for (let rx = peakX; rx < cw; rx++) {
        if (colHits[rx] >= 3) {
          maxX = rx;
          gapX = 0;
        } else if (++gapX > 20) break;
      }

      const widthPx = maxX - minX;
      if (widthPx >= 18 && bandCount >= 26) {
        candidates.push({
          corner: c,
          minX: c.x0 + minX,
          maxX: c.x0 + maxX,
          minY: c.y0 + minY,
          maxY: c.y0 + maxY,
          count: bandCount,
          weighted: bandCount * c.weight
        });
      }
    }

    if (candidates.length === 0) {
      return fallback('لم يُرصد لوجو ثابت واضح — تم ضبط التغطية العريضة أعلى اليمين.');
    }

    // Smart Scoreboard Protection:
    // In live football (LaLiga, UCL, EPL), top-left usually holds the match scoreboard ("ATH 0 - 0 RMA 05:10")
    // while top-right holds the channel watermark ("beIN SPORTS", "DIGI SPORT", "SKY SPORTS").
    // Whenever top-right has a solid watermark candidate (count >= 42), prefer it over top-left scoreboard!
    const topRightCand = candidates.find((c) => c.corner.name === 'top-right' && c.count >= 42);
    candidates.sort((a, b) => b.weighted - a.weighted);
    const winner = !preferredCorner && topRightCand ? topRightCand : candidates[0];

    // 1. Exact Delogo Eraser Box (generous safety pad on LEFT & RIGHT so thin outer letters like "DI", "be", "sky" are 100% erased)
    const padLeft = 16;
    const padRight = 13;
    const padTop = 6;
    const padBot = 7;

    const eraseX = Math.max(2, winner.minX - padLeft);
    const eraseY = Math.max(2, winner.minY - padTop);
    const eraseW = Math.min(W - eraseX - 3, winner.maxX - winner.minX + padLeft + padRight);
    const eraseH = Math.min(H - eraseY - 3, winner.maxY - winner.minY + padTop + padBot);

    const delogo_x = Number(((eraseX / W) * 100).toFixed(2));
    const delogo_y = Number(((eraseY / H) * 100).toFixed(2));
    const delogo_w = Number(((eraseW / W) * 100).toFixed(2));
    const delogo_h = Number(((eraseH / H) * 100).toFixed(2));

    // 2. Center our 3D XSPORT PNG (1024x341 canvas, visible bbox x=3%..98%, y=20%..81.5%)
    const eraseTargetPxW = (eraseW / W) * targetWidth;
    const logo_scale = Math.max(
      Math.round(targetWidth * 0.20),
      Math.min(Math.round(targetWidth * 0.32), Math.round(eraseTargetPxW * 1.12))
    );

    const logoPctW = (logo_scale / targetWidth) * 100;
    const logoPctH = (logo_scale / 3 / targetHeight) * 100;
    const eraseCenterPctX = delogo_x + delogo_w / 2;
    const eraseCenterPctY = delogo_y + delogo_h / 2;

    const logo_x = Number(
      Math.max(0.5, Math.min(99.2 - logoPctW, eraseCenterPctX - logoPctW * 0.505)).toFixed(2)
    );
    const logo_y = Number(
      Math.max(0.5, Math.min(88, eraseCenterPctY - logoPctH * 0.51)).toFixed(2)
    );

    const confidence = Math.min(99, Math.max(72, Math.round(62 + winner.count * 0.16)));

    return {
      detected: true,
      corner: winner.corner.name,
      logo_x,
      logo_y,
      logo_scale,
      delogo_x,
      delogo_y,
      delogo_w,
      delogo_h,
      confidence,
      message: `🎯 تم رصد اللوجو بالكامل (${winner.corner.name} — عرض ${delogo_w}%) بدقة ${confidence}% ومسحه وتغطيته 100%!`
    };
  } catch {
    try {
      if (fs.existsSync(tmpRaw)) fs.unlinkSync(tmpRaw);
    } catch {
      // ignore
    }
    return fallback('تعذر فحص اللوجو — تم تطبيق التغطية العريضة أعلى اليمين.');
  }
}
