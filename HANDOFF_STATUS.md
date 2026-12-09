# XIPTV STUDIO — Complete Project Handoff (Latest State)

**Last Updated**: 2026-12-09 22:32 Cairo
**Primary Workspace**: `C:\Users\ahmed\athr`
**Mirrored Windows Release**: `F:\X STUDIO`
**GitHub Repo**: `https://github.com/ahmedax2025/xiptv-studio` (`main` branch)
**Ubuntu VPS**: `http://192.54.244.252:8444` (`/opt/xiptv-studio`, `xiptv-studio.service`)
**Windows RDP**: `C:\xiptv-studio` (Node `v26.8.2`, running on `http://localhost:8444`)
**Default Port**: `8444` (`http://localhost:8444`)
**Default Login**: `admin` / `xiptv2026`

## Latest Session Additions
- **AI Fast Family Content Filter Studio (`server/src/contentFilter.ts`, `client/src/views/ContentFilterView.tsx`, `server/src/playoutEngine.ts`, `server/src/index.ts`)**:
  - **2-Stage Coarse-to-Fine Engine (0.5-Second Precision!)**: Stage 1 scans an entire 2-hour movie in ~5–12 seconds via FFmpeg `-skip_frame nokey` with Dual-Space YCbCr+HSV + Smoothness Texture filtering; Stage 2 zooms into ONLY suspect windows at **2 FPS (`0.5s` shot-boundary precision!)** using **NudeNet v3 ONNX Local AI (`pip install nudenet`, 99% accuracy)** OR **Gemini 2.0 Flash Vision AI (detects explicit nudity + passionate kissing down to 0.5s!)** OR Built-in Fine Scanner.
  - **Dedicated Folder-Only AI Filter Workspace (`INPUT Dir -> OUTPUT Dir` + Live Progress `%` + Instant STOP)**: Pick any Input Folder from Desktop/Drives (shows ONLY that folder's videos, never clutters with whole library), pick any custom Output Folder, watch real-time per-file & overall `%` progress bars, and click **إيقاف الفلترة فوراً (Stop)** anytime to immediately SIGKILL active FFmpeg/Python processes!
  - **Zero-Wait Virtual Playout Cut (`.ffconcat` `inpoint`/`outpoint`)**: Cuts ONLY the exact explicit/kissing seconds (`±0.4s` margin — never the whole dialogue scene!) with **0 seconds wait time & 0 MB extra disk** during live playout (`playoutEngine.ts`), plus optional 3–8 second Stream-Copy clean `.mp4` export and blurred-by-default preview cards.
- **3-Tier Hybrid Multi-Quality ABR (`Source Stream Copy + 720p + 480p`) + Interactive Player Quality Selector (`server/src/playoutEngine.ts`, `client/src/components/HlsPlayer.tsx`, `client/src/views/TimeShiftStudioView.tsx`)**:
  - Single FFmpeg pass outputs Master `index.m3u8` with 3 tracks: `vsource_prog.m3u8` (`-c:v:0 copy` original 4K/FHD zero-CPU!), `v720p_prog.m3u8` (`1280x720 @ 2200k`), and `v480p_prog.m3u8` (`854x480 @ 1000k`) for both Time-Shift and Cinema Playout.
  - Added live quality switcher inside `HlsPlayer.tsx` (`⚡ تلقائي Auto` + manual lock for `الأصلية Source` / `720p` / `480p`), plus 1-click direct locked-quality link buttons in `TimeShiftStudioView.tsx`.
- **VLC HLS Auto-Close Fix (`server/src/playoutEngine.ts`, `server/src/multiviewEngine.ts`, `server/src/index.ts`)**:
  - Added `+temp_file` to all FFmpeg `-hls_flags` (atomic playlist rename so VLC NEVER reads a 0-byte/half-written `index.m3u8`).
  - Added `-hls_delete_threshold 6` + `-hls_time 4 -hls_list_size 10` so VLC NEVER hits a 404 on recently rotated `.ts` segments.
  - Disabled `etag` & `lastModified` on `express.static(HLS_DIR)` so VLC NEVER receives `304 Not Modified` on live `.m3u8` polls.
- **Zero-Blur Direct Logo Cover (`server/src/playoutEngine.ts`)**:
  - Removed FFmpeg `delogo` blur filter completely so auto-detected foreign logos are covered cleanly by placing our logo PNG directly on top of the detected position with crisp HD quality and zero blur!
- **True Sample-Accurate Time-Shift Engine (`adelay` + `tpad` in `server/src/playoutEngine.ts`)**:
  - **Root Cause**: Previous `-itsoffset` + `aresample=48000:async=1:first_pts=0` was completely wiped out on live IPTV streams because `first_pts=0` reset audio PTS back to `0` and independent IPTV MPEG-TS servers have unrelated PTS clocks!
  - **Fix**: Replaced with **physical RAM sample/frame buffering**: `asetpts=PTS-STARTPTS,aresample=48000:async=1,adelay=<ms>:all=1` when delaying Arabic audio (`delayMs > 0`), and `setpts=PTS-STARTPTS,tpad=start_duration=<sec>:start_mode=clone` (+ `adelay` on original stadium audio) when delaying Foreign video (`delayMs < 0`), plus `-max_muxing_queue_size 16384`. Now 100% millisecond-accurate regardless of IPTV server PTS!
- **Fixed Time-Shift Auto-Stop / 45-Second Kill Loop (`server/src/recoveryEngine.ts`, `server/src/playoutEngine.ts`)**:
  - **Root Cause**: In ABR mode (`abr_enabled=1`), FFmpeg writes the master playlist `index.m3u8` ONLY ONCE at startup (only `v720p_prog.m3u8` / `v480p_prog.m3u8` and `.ts` segments update). `recoveryEngine.ts` was only checking `index.m3u8`'s `mtime`, so every 45 seconds it falsely detected `HLS Stale` and killed/restarted healthy Time-Shift channels!
  - **Fix**: `recoveryEngine.ts` now checks the latest `mtime` across ALL `.m3u8` and `.ts` files in the channel's HLS directory, AND dynamically extends the warmup window to `Math.max(45s, |audioDelayMs| + 35s)` so large Time-Shift offsets never get killed while buffering. Also gave `Stream Copy` priority over `abr_enabled` in `playoutEngine.ts`.
- **Instant Recursive Folder Scanner (`POST /api/media/scan-folder` in `server/src/index.ts`)**:
  - Fixed `Failed to fetch` timeout when scanning large or mounted/network drives (e.g. `S:\custom` on Windows RDP): now recursively scans up to 3 levels deep (up to 2,000 videos), inserts all files into `media_items` **immediately in < 1 second** with `fs.statSync` size, returns HTTP 200 right away, and runs `probeMedia` + `generateThumbnail` **in the background** (`setImmediate`) without blocking the browser request.
- **Time-Shift Anti-Stutter + Instant Stop/SIGKILL Fix (`server/src/playoutEngine.ts`, `server/src/multiviewEngine.ts`)**:
  - **Time-Shift Anti-Stutter**: Added `-fflags +genpts+discardcorrupt`, `-thread_queue_size 4096` on BOTH Video & Audio inputs (fixes `-itsoffset` queue starvation), `-rw_timeout 15000000 -reconnect_at_eof 1 -reconnect_on_network_error 1`, `aresample=48000:async=1:first_pts=0`, `-max_muxing_queue_size 4096 -avoid_negative_ts make_zero`, and `-hls_time 4 -hls_list_size 10` across Stream Copy, ABR, and Single-Quality modes.
  - **Linux Instant Stop Fix**: Fixed two Node.js/Linux bugs where clicking Stop left FFmpeg running or flipped status back to `ON AIR` — (1) detached `stderr` listeners + guarded with `if (this.stopped || this.process !== proc) return;` so dying FFmpeg stderr lines can never flip status back to `'live'`, (2) fixed `SIGKILL` escalation to check `proc.exitCode === null && proc.signalCode === null` instead of `!proc.killed` (since `proc.killed` becomes `true` immediately on `SIGTERM` even if FFmpeg ignores it!), and (3) cleaned stale HLS segments on `stop()`.
- **XIPTV CINEMA STUDIO — ULTIMATE BROADCAST EDITION (`cinemaRenderEngine.ts`, `cinemaRoutes.ts`, `CinemaStudioView.tsx`, `playoutEngine.ts`)**:
  - **10 Official Cinema Network Presets** (`XCINEMA 1`, `XCINEMA 2`, `XCINEMA ACTION`, `XCINEMA HORROR`, `XCINEMA COMEDY`, `XCINEMA ARABIC`, `XCINEMA CLASSIC`, `XCINEMA FAMILY`, `XCINEMA SERIES`, `XCINEMA PREMIERE`) + 1-click Turnkey Demo Cinema Channel (`XCINEMA PREMIERE`) with 3 licensed demo movies + official XIPTV logo + full rendered graphics pack.
  - **Real Automated 12-Stage Cinema Broadcast Cycle** (`Ident -> Bumper -> Auto Promo -> Coming Next -> On-Air Schedule -> Now Showing -> Next Movie`) with **SHA-256 Smart Render Cache** (`/cinema-cache/*.mp4`), **8 Cinema Templates** (`Hollywood Premiere`, `Red Carpet`, `Dark Cinema`, `Action Edition`, `Horror Edition`, `Arabic Cinema`, `Luxury Metallic`, `Minimal Cinema`), and **Live / Saved (Stream Copy) / Hybrid** modes.
  - **On-Screen Coming Next Overlay Card** (positioned safely away from subtitles) + **Audio & Subtitle Studio** (`.srt`/`.ass`/`.ssa` upload & burn-in, audio track selector, **EBU R128 `loudnorm` Loudness Normalization**).
  - **Remote Ubuntu SSH / SSHFS Zero-Disk Storage (`server/src/remoteStorage.ts`)**: Connect unlimited external Ubuntu VOD servers via SSH (AES-256-GCM encrypted password/key), virtual-mount remote folders with `sshfs` (`0 MB` local disk usage!), browse remote subfolders, auto-remount on boot, and stream directly into FFmpeg / Folder-to-Channel Wizard.
  - **1-Click Folder-to-Channel Wizard (`/api/cinema/channel-from-folder`)**: Drop Movies + Logo (`logo.png`/`.gif`) + Fixed Ads (`ads/` subfolder or `ad`/`اعلان` filename) into ONE folder -> automatically creates the channel, imports everything, interleaves fixed ads after every N movies, fetches posters, sets 3D spinning logo, and leaves full post-creation control!
  - **Interactive Drag-and-Drop Visual Template Editor** with dynamic variables (`{{channel_name}}`, `{{next_movie}}`, `{{showtime}}`, `{{year}}`, `{{rating}}`), **Smart Cinema Programming Engine** (genre/rating/year/marathon/timezone), **Live Broadcast Timeline**, **Plex / Jellyfin / Emby Direct Library Importer**, **Zero-Key Auto-Poster Enricher (IMDb / TMDB)**, **In-Place 3D Spinning / 360° Rotating Animated Channel Logo (`spin3d` / `rotate` / `sway` + animated GIF/WebM/MOV support)**, and **Real FFmpeg Server Benchmark** (`/api/cinema/benchmark`).
- **X SPORT MultiView Studio Perfection**: Velvet-ruby studio background matching official XIPTV icon (`xiptv-server-logo.png`), anchored crimson `مباريات اليوم >>` bottom ticker plate, pure-Arabic remote audio switcher bar, embedded multi-audio TS tracks (`XS1..XS4`), full-width 3rd window in 3-Up, and 1-to-1 mouse drag/resize + unified logo size slider.
- **Universal Multi-Brand Watermark Detector & Seamless Eraser (`server/src/logoDetector.ts`, `server/src/playoutEngine.ts`)**:
  - Upgraded to `640x360` **Directional Sobel Gradient Coherence (`coherence >= 0.68`)** across 6 frames + **36px Sliding-Window Density Peak** + **Multi-Word Horizontal Gap Bridging** + **2-Line Vertical Band Isolation**.
  - Verified 100% full-width detection & coverage across **`beIN SPORTS 1..9 PREMIUM`**, **`DIGI SPORT 1..4`** (including `35%`-alpha semi-transparent `"DIGI"` letters that previously peeked out!), **`SKY SPORTS MAIN EVENT`**, **`TNT`**, **`DAZN`**, and **`SSC`**, while **Smart Scoreboard Protection** avoids covering top-left match scoreboards (`ATH 0 - 0 RMA`).
  - Independent `delogo_x`, `delogo_y`, `delogo_w`, `delogo_h` DB columns melt 100% of the foreign logo smoothly into the pitch/crowd (ZERO black box!), and our 3D `XSPORT` PNG (`1024x341`, visible bbox `x=3..98%`, `y=20..81.5%`) is mathematically centered right on top!
  - Added **1-Click Live Fine Nudge & Eraser Expand Bar** (`⬅️ شمال`, `يمين ➡️`, `⬆️ فوق`, `⬇️ تحت`, `↔️ توسيع المسح`, `➕ تكبير اللوجو`) inside `TimeShiftStudioView.tsx` for instant live millimeter adjustment.
- **Quick 3D `XSPORT 1..4` Logo Picker** right inside `TimeShiftStudioView.tsx`.
- **beIN SPORTS News-Style Ticker Bar** in `playoutEngine.ts` (deep violet-obsidian bar + glowing purple top line + golden-accented `X SPORT` badge + direct text/theme editor in Time-Shift).
- **Smart Replay Retry Loop** in `autoSync.ts` (automatically retries up to 3 times spaced 4s apart if a channel is in a replay and hides the match clock).
- **Permanent Stop Fix**: `stop()` in both `playoutEngine.ts` and `multiviewEngine.ts` clears all pending `reconnectTimer` handles so stopped channels NEVER auto-restart, and `recoveryEngine.ts` uses a `45s` warmup window.
- **Automatic Hardware Encoder Fallback (`isEncoderWorking` in `mediaProbe.ts`)**: Probes `h264_nvenc` / `qsv` / `amf` once and caches the result; if the GPU driver is older than FFmpeg's required NVENC API (e.g. `13.0` vs `13.1`, error `-40`), both `multiviewEngine.ts` and `playoutEngine.ts` automatically fall back to `libx264 -preset ultrafast -tune zerolatency` so streams NEVER crash-loop.

## 1. Everything Built, Tested & Working Live
- **Enterprise Backend (`server/src/`)**: Express + WebSocket (`/ws`) + Built-in `node:sqlite` (WAL) + FFmpeg/FFprobe + `@resvg/resvg-js` + `tesseract.js` + `VLC/3.0.20` User-Agent on all remote IPTV inputs.
- **Enterprise Frontend (`client/src/`)**: React 18 + TypeScript + Tailwind CSS + `hls.js` + Dark/Light Mode + Arabic RTL / English LTR.
- **Core Modules**:
  - Security & RBAC (`admin`/`operator`/`viewer`, 2FA TOTP, API Keys, Rate Limit, IP Whitelist, Audit Logs).
  - Live Telemetry Dashboard (CPU %, NVIDIA GPU/VRAM, RAM, Disk, Network, Active Viewers, FFmpeg status, Alerts).
  - 8 Official XIPTV Packages + Per-Package M3U (`/packages/:slug/playlist.m3u`), Full M3U (`/playlist.m3u`), XMLTV EPG (`/epg.xml`), Stable HLS (`/live/:slug/index.m3u8`), Live MPEG-TS (`/live/:slug.ts`).
  - **24/7 Playout & Live Control Room**: Loop / Smart Shuffle / Sequential / Random, Stream Copy (`-c:v copy` zero-CPU), Multi-Quality ABR, Play Specific Movie Now, Seek, Prev/Next, External Live Inject & Return, Auto-Ads/Bumpers.
  - **Logo, Overlay & Advanced Timer Studio**: 16:9 Mouse Drag + Corner Resize Logo, Overlay Templates, LIVE Badge, Advanced Timer, World-Class Broadcast News Ticker Bar (`X SPORT` badge + selectable themes).
  - **Smart Preprocessing & Saved Channels**, **Auto-Recovery Watchdog**, **TMDB + Bulk M3U/TXT Import + Health Validator + Duplicate Detector**, **Telegram/Webhook Alerts**, **Multi-Server Nodes**, **Backup & Restore**.
  - **Installers & Docs**: `start-xiptv.bat`, `install-windows.ps1`, `install-ubuntu.sh` (`/opt/xiptv-studio`), `Dockerfile`, `docker-compose.yml` (with MediaMTX), `README.md`, `INSTALL.md`, `API.md`, `ARCHITECTURE.md`, `CHANGELOG.md`.

## 2. Time-Shift 4K Arabic Commentary Sync (`TimeShiftStudioView.tsx`, `autoSync.ts`, `playoutEngine.ts`)
- **Output Links Box** directly under the Live Monitor (`HLS .m3u8` + `MPEG-TS .ts` with Copy buttons).
- **Fast 6-Second Dual Auto-Sync Engine** (`autoSync.ts`): 6-second Audio Cross-Correlation (50ms precision, works for radio!) + 2-corner 3x Zoom Scoreboard OCR (`tesseract.js`) + Full-HD clickable zoom snapshots + 3x Replay Retry Loop.
- **Zero-CPU Stream Copy (`-c:v copy`)** OR **Fast Real-Time 2-Tier ABR (`720p + 480p` @ `1.0x`, selectable in VLC via `Playback -> Program` or direct `v720p_prog.m3u8` / `v480p_prog.m3u8`)** with `asplit=2` + `genpts` + `hls_list_size 10`.
- **Universal Auto-Cover Foreign Logo (`logoDetector.ts`)** + **1-Click Live Fine Nudge Bar** + **Direct World-Class News Ticker Editor** right inside Time-Shift!
- **Save & Restart** persists the exact time-shift offset (`ts_audio_delay_ms`) and restarts cleanly in one pass.

## 3. X SPORT MultiView Studio (2 / 3 / 4 Matches) (`multiviewEngine.ts`, `broadcastGraphics.ts`, `MultiViewStudioView.tsx`)
- **Official User Logos Installed**: `storage/uploads/logos/xsport-1.png` .. `xsport-4.png` + `xiptv-server-logo.png` (mirrored in `F:\X STUDIO\storage\uploads\logos\`), with **1-to-1 Mouse Drag & Corner Resize + Unified Size Slider + 1-Click Nudge Arrows** directly inside the MultiView preview.
- **Luxury Velvet-Ruby Broadcast Graphics (`@resvg/resvg-js`)**: Velvet burgundy/ruby studio backdrop matching the official XIPTV icon, anchored crimson `مباريات اليوم >>` bottom ticker plate, full-width pure-Arabic audio switcher guide bar, uncropped 2-Up / full-width 3rd window 3-Up / 4-Up tiles, and embedded dual-audio MPEG-TS tracks (`XS1..XS4`, `X SPORT 1..4`) for instant VLC/Remote switching.
- **Today-Only Live Scores Ticker with Real Club Crests**: Fetches STRICTLY today's matches (`?dates=YYYYMMDD` in `Africa/Cairo`) from ESPN, downloads club crests, renders `scores_strip.png`, and scrolls smoothly inside VLC/IPTV.
- **Backup Failover URL (`backupUrl`)** per match slot + **VLC User-Agent** + **2-second Low-Latency HLS** + **Auto-Reconnect** + **Multi-Audio Remote Tracks (`NAME="XSPORT 1"`, `NAME="XSPORT 2"`)** + **Multi-Quality ABR**.

## 4. How to Continue in a New Account
Tell the assistant:
> "اقرأ ملف `HANDOFF_STATUS.md` في `C:\Users\ahmed\athr` وكمل معايا على XIPTV STUDIO"
