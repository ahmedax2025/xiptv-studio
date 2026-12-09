import { spawn, type ChildProcess } from 'node:child_process';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import path from 'node:path';
import {
  renderMultiViewBackgroundPng,
  renderMultiViewFramePng,
  renderScoresStripPng,
  renderTickerAnchorBadgePng,
  type BoxRect,
  type ScoreBadgeMatch
} from './broadcastGraphics.js';
import { db } from './db.js';
import { FFMPEG_BIN, isEncoderWorking } from './mediaProbe.js';
import { HLS_DIR } from './paths.js';

export interface MultiViewSlot {
  label: string;
  url: string;
  backupUrl?: string;
  audioTitle: string;
  logoX?: number;
  logoY?: number;
  logoScale?: number;
}

export interface MultiViewConfig {
  id: string;
  name: string;
  slug: string;
  layout: '2' | '3' | '4';
  brand_title: string;
  brand_subtitle: string;
  header_title: string;
  ticker_text: string;
  resolution: string;
  video_bitrate: string;
  abr_enabled?: number;
  hw_accel: string;
  logo_path: string;
  slots_json: string;
  created_at: string;
  updated_at: string;
}

export interface MultiViewRuntimeState {
  id: string;
  slug: string;
  status: 'offline' | 'starting' | 'live' | 'error';
  fps: number;
  bitrate: string;
  speed: string;
  errorMessage: string | null;
  hlsUrl: string;
  tsUrl: string;
}

async function fetchTodayMatchesForStrip(): Promise<{ matches: ScoreBadgeMatch[]; fallback: string }> {
  const now = new Date();
  const cairoParts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Africa/Cairo',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit'
  }).formatToParts(now);
  const y = cairoParts.find((p) => p.type === 'year')?.value || String(now.getFullYear());
  const m = cairoParts.find((p) => p.type === 'month')?.value || String(now.getMonth() + 1).padStart(2, '0');
  const d = cairoParts.find((p) => p.type === 'day')?.value || String(now.getDate()).padStart(2, '0');
  const todayYmd = `${y}${m}${d}`;
  const todayIso = `${y}-${m}-${d}`;

  const leagues = ['eng.1', 'esp.1', 'ita.1', 'ger.1', 'fra.1', 'uefa.champions', 'ksa.1'];
  const matches: ScoreBadgeMatch[] = [];

  await Promise.all(
    leagues.map(async (lg) => {
      try {
        const r = await fetch(
          `https://site.api.espn.com/apis/site/v2/sports/soccer/${lg}/scoreboard?dates=${todayYmd}`,
          { signal: AbortSignal.timeout(4000) }
        );
        if (!r.ok) return;
        const json = (await r.json()) as { events?: Record<string, unknown>[] };
        for (const ev of (json.events || []).slice(0, 6)) {
          const evDate = ev.date ? new Date(String(ev.date)) : now;
          const evCairoIso = new Intl.DateTimeFormat('en-CA', {
            timeZone: 'Africa/Cairo',
            year: 'numeric',
            month: '2-digit',
            day: '2-digit'
          }).format(evDate);
          if (evCairoIso !== todayIso) continue;

          const comp = (ev.competitions as Record<string, unknown>[])?.[0];
          const competitors = (comp?.competitors as Record<string, unknown>[]) || [];
          const home = competitors.find((c) => c.homeAway === 'home') as Record<string, unknown> | undefined;
          const away = competitors.find((c) => c.homeAway === 'away') as Record<string, unknown> | undefined;
          const statusObj = (ev.status as Record<string, unknown>)?.type as Record<string, unknown> | undefined;
          if (!home || !away) continue;

          const stateRaw = String(statusObj?.state || 'pre');
          const state: ScoreBadgeMatch['state'] =
            stateRaw === 'in' ? 'in' : stateRaw === 'post' ? 'post' : 'pre';
          const kickoffCairo = evDate.toLocaleTimeString('en-GB', {
            timeZone: 'Africa/Cairo',
            hour: '2-digit',
            minute: '2-digit'
          });
          const hTeam = (home.team as Record<string, unknown>) || {};
          const aTeam = (away.team as Record<string, unknown>) || {};
          matches.push({
            home: String(hTeam.shortDisplayName || hTeam.abbreviation || ''),
            away: String(aTeam.shortDisplayName || aTeam.abbreviation || ''),
            homeLogo: String(hTeam.logo || ''),
            awayLogo: String(aTeam.logo || ''),
            score: state === 'pre' ? 'VS' : `${home.score ?? 0} - ${away.score ?? 0}`,
            clock: state === 'pre' ? kickoffCairo : String(statusObj?.shortDetail || ''),
            state
          });
        }
      } catch {
        // ignore
      }
    })
  );

  return {
    matches,
    fallback: 'X SPORT LIVE MULTIVIEW — Use Audio button on your remote to switch between XSPORT 1 / 2 / 3 / 4'
  };
}

class MultiViewEngine extends EventEmitter {
  private procs = new Map<string, ChildProcess>();
  private states = new Map<string, MultiViewRuntimeState>();
  private playlistWatchers = new Map<string, ReturnType<typeof setInterval>>();
  private reconnectTimers = new Map<string, ReturnType<typeof setTimeout>>();

  public getState(id: string, slug = ''): MultiViewRuntimeState {
    return (
      this.states.get(id) || {
        id,
        slug,
        status: 'offline',
        fps: 0,
        bitrate: '0k',
        speed: '0x',
        errorMessage: null,
        hlsUrl: `/live/${slug}/index.m3u8`,
        tsUrl: `/live/${slug}.ts`
      }
    );
  }

  public getAllStates(): Record<string, MultiViewRuntimeState> {
    const out: Record<string, MultiViewRuntimeState> = {};
    for (const [k, v] of this.states.entries()) out[k] = v;
    return out;
  }

  private patchMasterPlaylistAudioNames(outDir: string, slots: MultiViewSlot[]): void {
    const masterPath = path.join(outDir, 'index.m3u8');
    if (!fs.existsSync(masterPath)) return;
    try {
      let txt = fs.readFileSync(masterPath, 'utf8');
      let changed = false;
      slots.forEach((s, idx) => {
        const displayName = (s.label || `XSPORT ${idx + 1}`).replace(/"/g, '');
        const pattern = new RegExp(`NAME="audio_${idx}"`, 'g');
        if (pattern.test(txt)) {
          txt = txt.replace(pattern, `NAME="${displayName}",LANGUAGE="ar"`);
          changed = true;
        }
      });
      if (changed) {
        fs.writeFileSync(masterPath, txt, 'utf8');
      }
    } catch {
      // ignore transient write race
    }
  }

  public async start(config: MultiViewConfig): Promise<MultiViewRuntimeState> {
    this.stop(config.id);

    let slots: MultiViewSlot[] = [];
    try {
      slots = JSON.parse(config.slots_json);
    } catch {
      slots = [];
    }

    const count = config.layout === '2' ? 2 : config.layout === '3' ? 3 : 4;
    const validSlots = slots.slice(0, count).filter((s) => s.url && s.url.trim().length > 0);

    if (validSlots.length < 2) {
      const errState: MultiViewRuntimeState = {
        id: config.id,
        slug: config.slug,
        status: 'error',
        fps: 0,
        bitrate: '0k',
        speed: '0x',
        errorMessage: 'يرجى إدخال رابطين على الأقل للمباريات قبل بدء البث المتعدد.',
        hlsUrl: `/live/${config.slug}/index.m3u8`,
        tsUrl: `/live/${config.slug}.ts`
      };
      this.states.set(config.id, errState);
      return errState;
    }

    const outDir = path.join(HLS_DIR, config.slug);
    try {
      if (fs.existsSync(outDir)) {
        for (const f of fs.readdirSync(outDir)) {
          try {
            fs.unlinkSync(path.join(outDir, f));
          } catch {
            // Windows file lock while previous FFmpeg exits
          }
        }
      }
    } catch {
      // ignore
    }
    fs.mkdirSync(outDir, { recursive: true });

    const state: MultiViewRuntimeState = {
      id: config.id,
      slug: config.slug,
      status: 'starting',
      fps: 0,
      bitrate: config.video_bitrate || '4500k',
      speed: '0x',
      errorMessage: null,
      hlsUrl: `/live/${config.slug}/index.m3u8`,
      tsUrl: `/live/${config.slug}.ts`
    };
    this.states.set(config.id, state);

    const [W, H] = (config.resolution || '1280x720').split('x').map((n) => parseInt(n, 10) || 720);
    const even = (n: number) => Math.max(2, Math.floor(n / 2) * 2);
    const topBarH = even(Math.round(H * 0.072));
    const botBarH = even(Math.round(H * 0.068));
    const gridY = even(topBarH + 6);
    const gridH = even(H - topBarH - botBarH - 12);
    const padX = even(8);
    const gridW = even(W - padX * 2);
    const gap = even(8);

    // Full-screen zero-gap boxes (preserves 100% of both scoreboards & pitch with zero dead black space!)
    const boxes: BoxRect[] = [];
    if (validSlots.length === 2) {
      const bw = even((gridW - gap) / 2);
      const bh = even(gridH - 92); // leaves exact room for 32px top match strip + 48px bottom audio switcher dock
      const cy = even(gridY + 34);
      boxes.push({ x: even(padX + bw + gap), y: cy, w: bw, h: bh }); // XSPORT 1 (right)
      boxes.push({ x: padX, y: cy, w: bw, h: bh }); // XSPORT 2 (left)
    } else if (validSlots.length === 3) {
      const bw = even((gridW - gap) / 2);
      const bh = even((gridH - gap) / 2);
      boxes.push({ x: even(padX + bw + gap), y: gridY, w: bw, h: bh });
      boxes.push({ x: padX, y: gridY, w: bw, h: bh });
      // Full-width bottom match window (ZERO black gaps on left & right!)
      boxes.push({ x: padX, y: even(gridY + bh + gap), w: gridW, h: bh });
    } else {
      const bw = even((gridW - gap) / 2);
      const bh = even((gridH - gap) / 2);
      boxes.push({ x: even(padX + bw + gap), y: gridY, w: bw, h: bh });
      boxes.push({ x: padX, y: gridY, w: bw, h: bh });
      boxes.push({ x: even(padX + bw + gap), y: even(gridY + bh + gap), w: bw, h: bh });
      boxes.push({ x: padX, y: even(gridY + bh + gap), w: bw, h: bh });
    }

    // 1. Render Luxury Velvet-Ruby Studio Background + Frame + Scores Strip + Anchored Crimson "مباريات اليوم" Badge!
    const bgPngPath = path.join(outDir, 'bg_studio.png');
    const framePngPath = path.join(outDir, 'overlay_frame.png');
    const stripPngPath = path.join(outDir, 'scores_strip.png');
    const anchorBadgePath = path.join(outDir, 'ticker_anchor.png');
    const scoreFeed = await fetchTodayMatchesForStrip();

    await Promise.all([
      renderMultiViewBackgroundPng(W, H, bgPngPath),
      renderMultiViewFramePng({
        width: W,
        height: H,
        topBarH,
        botBarH,
        brandTitle: config.brand_title || 'X SPORT',
        brandSubtitle: config.brand_subtitle || 'LIVE MULTIVIEW',
        headerTitle: config.header_title || 'مباريات اليوم',
        boxes,
        slotLabels: validSlots.map((s, idx) => s.label || `XSPORT ${idx + 1}`),
        slotLogoBoxes: validSlots.map((s) => ({
          logoX: s.logoX,
          logoY: s.logoY,
          logoScale: s.logoScale
        })),
        outPath: framePngPath
      }),
      renderScoresStripPng(scoreFeed.matches, botBarH, stripPngPath, scoreFeed.fallback),
      renderTickerAnchorBadgePng(W, H, botBarH, config.header_title || 'مباريات اليوم', anchorBadgePath)
    ]);

    const args: string[] = ['-hide_banner', '-loglevel', 'warning', '-stats'];

    // Pre-check remote slots: if primary URL returns 4xx/5xx/offline and backupUrl exists, auto-switch to backup!
    const resolvedSlots: MultiViewSlot[] = await Promise.all(
      validSlots.map(async (s) => {
        if (!s.backupUrl?.trim() || !/^https?:\/\//i.test(s.url)) return s;
        try {
          const r = await fetch(s.url.trim(), {
            method: 'GET',
            headers: { 'User-Agent': 'VLC/3.0.20 LibVLC/3.0.20' },
            signal: AbortSignal.timeout(3500)
          });
          if (r.status >= 400) {
            return { ...s, url: s.backupUrl.trim() };
          }
          // Abort body read immediately so we don't hold a connection open!
          r.body?.cancel().catch(() => {});
          return s;
        } catch {
          return { ...s, url: s.backupUrl.trim() };
        }
      })
    );

    // Inputs 0..N-1: Live Match Streams (VLC User-Agent + fast probe + auto-backup!)
    for (const s of resolvedSlots) {
      const isRemote = /^https?:\/\/|^rtmp:\/\/|^srt:\/\//i.test(s.url);
      if (isRemote) {
        args.push(
          '-user_agent', 'VLC/3.0.20 LibVLC/3.0.20',
          '-probesize', '1000000',
          '-analyzeduration', '1000000',
          '-reconnect', '1',
          '-reconnect_streamed', '1',
          '-reconnect_delay_max', '5'
        );
      } else {
        args.push('-re', '-stream_loop', '-1');
      }
      args.push('-i', s.url.trim());
    }

    // Input N: Luxury Dark-Crimson Studio Background PNG (decoded ONCE into RAM!)
    const bgIdx = validSlots.length;
    args.push('-i', bgPngPath);

    // Input N+1: Luxury Broadcast Frame PNG (decoded ONCE into RAM — 10x faster than -loop 1!)
    const frameIdx = validSlots.length + 1;
    args.push('-i', framePngPath);

    // Input N+2: Real Team-Crest Scores Ticker Strip PNG (decoded ONCE into RAM!)
    const stripIdx = validSlots.length + 2;
    args.push('-i', stripPngPath);

    // Input N+3: Anchored Crimson "مباريات اليوم" Broadcast Badge PNG (sits ON TOP of scrolling matches!)
    const anchorIdx = validSlots.length + 3;
    args.push('-i', anchorBadgePath);

    // Build Clean Compositor Filter Graph over Luxury Velvet-Ruby Studio Background
    const filters: string[] = [];
    filters.push(`color=c=0x2B0409:s=${W}x${H}:r=25[basec];[basec][${bgIdx}:v]overlay=0:0:eof_action=repeat:shortest=0[bg0]`);
    let cur = 'bg0';

    validSlots.forEach((_slot, i) => {
      const b = boxes[i];
      filters.push(
        `[${i}:v]scale=${b.w}:${b.h},setsar=1,fps=25[tile${i}]`
      );
      filters.push(`[${cur}][tile${i}]overlay=${b.x}:${b.y}:shortest=0[step${i}]`);
      cur = `step${i}`;
    });

    // Overlay luxury Broadcast Frame PNG on top of all tiles (eof_action=repeat reuses single frame!)
    filters.push(`[${cur}][${frameIdx}:v]overlay=0:0:eof_action=repeat:shortest=0[framed]`);

    // Smoothly scroll the Real Team-Logo Scores Strip along the bottom bar, then anchor the red "مباريات اليوم" plate ON TOP!
    const stripY = H - botBarH + 3;
    filters.push(
      `[framed][${stripIdx}:v]overlay=x='W-mod(t*45\\,W+w)':y=${stripY}:eof_action=repeat:shortest=0[scrolled]`
    );
    filters.push(
      `[scrolled][${anchorIdx}:v]overlay=0:0:eof_action=repeat:shortest=0,format=yuv420p[vout]`
    );

    const varStreamParts: string[] = [];
    const wantNvenc = config.hw_accel === 'nvenc';
    const encoder = wantNvenc && isEncoderWorking('h264_nvenc') ? 'h264_nvenc' : 'libx264';
    const encoderPreset = encoder === 'libx264' ? ['-preset', 'ultrafast', '-tune', 'zerolatency'] : ['-preset', 'p4'];

    if (config.abr_enabled === 1) {
      // Mux ALL audio tracks DIRECTLY inside every MPEG-TS variant (v:0,a:0,a:1... v:1,a:2,a:3...)
      // so VLC (Audio -> Audio Track) & Smart TV / IPTV Remotes switch commentary INSTANTLY in 0.05s!
      const tierCount = 2;
      filters.push(
        `[vout]split=2[v0in][v1in];` +
          `[v0in]scale=1280:720:force_original_aspect_ratio=decrease,pad=1280:720:(ow-iw)/2:(oh-ih)/2[v0];` +
          `[v1in]scale=854:480:force_original_aspect_ratio=decrease,pad=854:480:(ow-iw)/2:(oh-ih)/2[v1]`
      );
      validSlots.forEach((_slot, i) => {
        filters.push(`[${i}:a:0]aresample=async=1:first_pts=0,asplit=${tierCount}[a${i}_0][a${i}_1]`);
      });
      args.push('-filter_complex', filters.join(';'));
      args.push('-map', '[v0]', '-map', '[v1]');

      let outAudioIdx = 0;
      const tierAudioIndexes: number[][] = [[], []];
      for (let t = 0; t < tierCount; t++) {
        validSlots.forEach((slot, i) => {
          args.push('-map', `[a${i}_${t}]`);
          args.push(`-metadata:s:a:${outAudioIdx}`, `title=${slot.label || `X SPORT ${i + 1}`}`);
          args.push(`-metadata:s:a:${outAudioIdx}`, `language=XS${i + 1}`);
          tierAudioIndexes[t].push(outAudioIdx);
          outAudioIdx++;
        });
      }
      varStreamParts.push(
        `v:0,${tierAudioIndexes[0].map((a) => `a:${a}`).join(',')},name:720p`,
        `v:1,${tierAudioIndexes[1].map((a) => `a:${a}`).join(',')},name:480p`
      );
      args.push(
        '-c:v', encoder, ...encoderPreset, '-pix_fmt', 'yuv420p', '-g', '50',
        '-b:v:0', '2400k', '-b:v:1', '1000k'
      );
    } else {
      args.push('-filter_complex', filters.join(';'));
      args.push('-map', '[vout]');
      const audioRefs: string[] = [];
      validSlots.forEach((slot, i) => {
        args.push('-map', `${i}:a:0?`);
        args.push(`-metadata:s:a:${i}`, `title=${slot.label || `X SPORT ${i + 1}`}`);
        args.push(`-metadata:s:a:${i}`, `language=XS${i + 1}`);
        audioRefs.push(`a:${i}`);
      });
      varStreamParts.push(`v:0,${audioRefs.join(',')},name:live`);
      const bitrate = config.video_bitrate || '4500k';
      args.push(
        '-c:v', encoder, ...encoderPreset, '-pix_fmt', 'yuv420p',
        '-b:v', bitrate, '-maxrate', bitrate,
        '-bufsize', `${Math.max(parseInt(bitrate, 10) * 2 || 8000, 4000)}k`, '-g', '50'
      );
    }

    args.push(
      '-c:a', 'aac', '-b:a', '128k', '-ar', '48000', '-ac', '2',
      '-f', 'hls', '-hls_time', '3', '-hls_list_size', '10', '-hls_delete_threshold', '6',
      '-hls_flags', 'delete_segments+omit_endlist+independent_segments+temp_file',
      '-master_pl_name', 'index.m3u8',
      '-var_stream_map', varStreamParts.join(' '),
      '-hls_segment_filename', path.join(outDir, 'stream_%v_seg_%05d.ts'),
      path.join(outDir, 'stream_%v.m3u8')
    );

    const proc = spawn(FFMPEG_BIN, args, { stdio: ['ignore', 'pipe', 'pipe'] });
    this.procs.set(config.id, proc);

    // Watch & rename audio_0/audio_1 -> XSPORT 1 / XSPORT 2 inside master index.m3u8!
    const watcher = setInterval(() => this.patchMasterPlaylistAudioNames(outDir, validSlots), 1500);
    this.playlistWatchers.set(config.id, watcher);

    let errTail = '';
    proc.stderr?.on('data', (chunk: Buffer) => {
      if (this.procs.get(config.id) !== proc || state.status === 'offline') return;
      const txt = chunk.toString();
      const nonStats = txt.split(/\r?\n/).map((l) => l.trim()).filter((l) => l && !l.startsWith('frame='));
      if (nonStats.length > 0) errTail = nonStats.slice(-2).join(' | ');
      const fpsMatch = txt.match(/fps=\s*([\d.]+)/);
      const brMatch = txt.match(/bitrate=\s*([\d.]+\w+\/s)/);
      const spMatch = txt.match(/speed=\s*([\d.]+x)/);
      if (fpsMatch || brMatch) {
        state.status = 'live';
        if (fpsMatch) state.fps = Math.round(parseFloat(fpsMatch[1]));
        if (brMatch) state.bitrate = brMatch[1];
        if (spMatch) state.speed = spMatch[1];
      }
    });

    proc.on('close', (code) => {
      const w = this.playlistWatchers.get(config.id);
      if (w) {
        clearInterval(w);
        this.playlistWatchers.delete(config.id);
      }
      if (this.procs.get(config.id) === proc) {
        this.procs.delete(config.id);
        if (state.status !== 'offline' && code !== 0 && code !== null) {
          state.status = 'starting';
          state.errorMessage = `انقطع المصدر (${code}) — جاري إعادة الاتصال تلقائياً... ${errTail}`;
          const timer = setTimeout(() => {
            this.reconnectTimers.delete(config.id);
            const curSt = this.states.get(config.id);
            if (curSt && curSt.status !== 'offline') {
              const latest = getMultiViewById(config.id);
              if (latest) this.start(latest).catch(() => {});
            }
          }, 3000);
          this.reconnectTimers.set(config.id, timer);
        }
      }
    });

    return state;
  }

  public stop(id: string): void {
    const rt = this.reconnectTimers.get(id);
    if (rt) {
      clearTimeout(rt);
      this.reconnectTimers.delete(id);
    }
    const w = this.playlistWatchers.get(id);
    if (w) {
      clearInterval(w);
      this.playlistWatchers.delete(id);
    }
    const proc = this.procs.get(id);
    if (proc) {
      this.procs.delete(id);
      try {
        proc.stderr?.removeAllListeners('data');
      } catch {
        // ignore
      }
      try {
        proc.kill('SIGTERM');
      } catch {
        // ignore
      }
      setTimeout(() => {
        try {
          if (proc.exitCode === null && proc.signalCode === null) {
            proc.kill('SIGKILL');
          }
        } catch {
          // ignore
        }
      }, 600);
    }
    const st = this.states.get(id);
    if (st) {
      st.status = 'offline';
      st.fps = 0;
      st.speed = '0x';
    }
  }

  public stopAll(): void {
    for (const id of this.procs.keys()) this.stop(id);
  }
}

export const multiviewEngine = new MultiViewEngine();

export function ensureMultiViewTable(): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS multiviews (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      slug TEXT UNIQUE NOT NULL,
      layout TEXT NOT NULL DEFAULT '4',
      brand_title TEXT NOT NULL DEFAULT 'X SPORT',
      brand_subtitle TEXT NOT NULL DEFAULT 'LIVE MULTIVIEW',
      header_title TEXT NOT NULL DEFAULT 'مباريات اليوم',
      ticker_text TEXT NOT NULL DEFAULT 'فقط وحصرياً على سيرفر إكس .. يمكنكم مشاهدة أكثر من مباراة في نفس الوقت واختيار صوت المباراة المفضلة لديكم من خلال إعدادات الصوت أو زرار Audio',
      resolution TEXT NOT NULL DEFAULT '1280x720',
      video_bitrate TEXT NOT NULL DEFAULT '4000k',
      abr_enabled INTEGER NOT NULL DEFAULT 1,
      hw_accel TEXT NOT NULL DEFAULT 'cpu_ultrafast',
      logo_path TEXT NOT NULL DEFAULT '',
      slots_json TEXT NOT NULL DEFAULT '[]',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
  `);

  const cols = db.prepare('PRAGMA table_info(multiviews)').all() as { name: string }[];
  if (!cols.some((c) => c.name === 'abr_enabled')) {
    db.exec('ALTER TABLE multiviews ADD COLUMN abr_enabled INTEGER NOT NULL DEFAULT 1;');
  }

  const count = (db.prepare('SELECT COUNT(*) as c FROM multiviews').get() as { c: number }).c;
  if (count === 0) {
    const now = new Date().toISOString();
    const defaultSlots: MultiViewSlot[] = [
      { label: 'XSPORT 1', url: '', audioTitle: 'XSPORT 1' },
      { label: 'XSPORT 2', url: '', audioTitle: 'XSPORT 2' },
      { label: 'XSPORT 3', url: '', audioTitle: 'XSPORT 3' },
      { label: 'XSPORT 4', url: '', audioTitle: 'XSPORT 4' }
    ];
    db.prepare(`
      INSERT INTO multiviews (id, name, slug, layout, brand_title, brand_subtitle, header_title, ticker_text, resolution, video_bitrate, abr_enabled, hw_accel, logo_path, slots_json, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, '', ?, ?, ?)
    `).run(
      'xsport-multiview-1',
      'X SPORT LIVE MULTIVIEW',
      'xsport-multiview',
      '4',
      'X SPORT',
      'LIVE MULTIVIEW',
      'مباريات اليوم',
      'فقط وحصرياً على سيرفر إكس .. يمكنكم مشاهدة أكثر من مباراة في نفس الوقت واختيار صوت المباراة المفضلة لديكم من خلال إعدادات الصوت أو زرار Audio',
      '1280x720',
      '4000k',
      'cpu_ultrafast',
      JSON.stringify(defaultSlots),
      now,
      now
    );
  }
}

export function listMultiViews(): MultiViewConfig[] {
  return db.prepare('SELECT * FROM multiviews ORDER BY created_at ASC').all() as unknown as MultiViewConfig[];
}

export function getMultiViewById(id: string): MultiViewConfig | undefined {
  return db.prepare('SELECT * FROM multiviews WHERE id = ?').get(id) as unknown as MultiViewConfig | undefined;
}
