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

      // Give freshly started channels 45s warmup window for remote IPTV buffering
      if (st.startedAt && now - st.startedAt < 45_000) continue;

      const m3u8Path = path.join(HLS_DIR, st.slug, 'index.m3u8');
      let isStale = false;

      if (!fs.existsSync(m3u8Path)) {
        isStale = true;
      } else {
        const mtime = fs.statSync(m3u8Path).mtimeMs;
        if (now - mtime > 28_000) {
          isStale = true;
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

      playoutManager.restartChannel(st.channelId);
    }
  }
}

export const recoveryEngine = new RecoveryEngine();
