import fs from 'node:fs';
import path from 'node:path';
import { getChannelById } from './db.js';
import { emitAlert } from './notifications.js';
import { HLS_DIR } from './paths.js';
import { playoutManager } from './playoutEngine.js';

class RecoveryEngine {
  private timer: ReturnType<typeof setInterval> | null = null;
  private retryTracker = new Map<string, { count: number; nextAttemptAt: number }>();

  public start(): void {
    if (this.timer) return;
    this.timer = setInterval(() => this.checkHealth(), 10_000);
  }

  public stop(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  private checkHealth(): void {
    const states = playoutManager.getStates();
    const now = Date.now();

    for (const st of Object.values(states)) {
      if (st.status !== 'live' && st.status !== 'starting') {
        this.retryTracker.delete(st.channelId);
        continue;
      }

      // Give freshly started channels warmup window (plus Time-Shift offset delay if any)
      const warmupMs = Math.max(60_000, Math.abs(st.audioDelayMs || 0) + 45_000);
      if (st.startedAt && now - st.startedAt < warmupMs) continue;

      const hlsDir = path.join(HLS_DIR, st.slug);
      let isStale = true;

      if (fs.existsSync(hlsDir)) {
        try {
          // Check newest .m3u8 OR .ts file — critical for ABR mode where master index.m3u8 is written only once!
          let latestMtime = 0;
          for (const fname of fs.readdirSync(hlsDir)) {
            if (!fname.endsWith('.m3u8') && !fname.endsWith('.ts')) continue;
            try {
              const mt = fs.statSync(path.join(hlsDir, fname)).mtimeMs;
              if (mt > latestMtime) latestMtime = mt;
            } catch {
              // ignore file being rotated
            }
          }
          if (latestMtime > 0 && now - latestMtime <= 65_000) {
            isStale = false;
          }
        } catch {
          // ignore
        }
      }

      if (!isStale) {
        this.retryTracker.delete(st.channelId);
        continue;
      }

      const tracker = this.retryTracker.get(st.channelId) || { count: 0, nextAttemptAt: 0 };
      if (now < tracker.nextAttemptAt) continue;

      tracker.count += 1;
      // Exponential backoff: 10s, 20s, 40s, 80s (capped at 120s)
      const backoffMs = Math.min(120_000, 10_000 * Math.pow(2, tracker.count - 1));
      tracker.nextAttemptAt = now + backoffMs;
      this.retryTracker.set(st.channelId, tracker);

      const ch = getChannelById(st.channelId);
      const chName = ch?.name || st.slug;

      playoutManager.log(
        st.channelId,
        'warn',
        `🛡️ Auto-Recovery: توقف تحديث مقاطع HLS — محاولة الاستعادة رقم ${tracker.count} (Backoff ${Math.round(
          backoffMs / 1000
        )}s)`
      );

      emitAlert(
        tracker.count >= 3 ? 'critical' : 'warning',
        'recovery',
        `استعادة تلقائية للقناة: ${chName}`,
        `تم اكتشاف توقف تحديث البث (HLS Stale) — جاري إعادة التشغيل تلقائياً (المحاولة #${tracker.count}).`,
        st.channelId
      );

      playoutManager.hotReloadChannel(st.channelId);
    }
  }
}

export const recoveryEngine = new RecoveryEngine();
