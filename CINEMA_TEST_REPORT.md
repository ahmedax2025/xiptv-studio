# XIPTV CINEMA STUDIO — Real Verification & Benchmark Report

**Date**: 2026-12-07 01:48 Cairo  
**Server**: `http://localhost:8444` (Local Windows 12-Core CPU / 15.8 GB RAM)  
**Mirrored Release**: `F:\X STUDIO`

## 1. Turnkey Demo Cinema Channel (`XCINEMA PREMIERE`)
- **Slug**: `xcinema-premiere`
- **Live HLS URL**: `http://localhost:8444/live/xcinema-premiere/index.m3u8` -> **HTTP 200 OK** (verified `h264 1280x720` + `aac` via `ffprobe`)
- **XMLTV EPG**: `http://localhost:8444/epg.xml` -> **HTTP 200 OK** (contains `XCINEMA PREMIERE` schedule)
- **Demo Movies Created (3 Licensed Synthetic Features)**:
  1. `مهمة منتصف الليل` (`MIDNIGHT PROTOCOL`, 2026, ★ 8.7)
  2. `أفق المجرة` (`HORIZON PROTOCOL`, 2025, ★ 8.9)
  3. `ليلة في الإسكندرية` (`ALEXANDRIA NIGHT`, 2026, ★ 8.4)
- **Pre-Rendered & Cached Cinema Motion Graphics (SHA-256 Cache, 0 Errors)**:
  - Channel Ident MP4 (4s, 1.66 MB): `/cinema-cache/ident_ab21a0a2be300cf339e3bad2.mp4`
  - Cinematic Promo MP4 (10s, 4.16 MB): `/cinema-cache/promo_e7cd01009e3f7b56cc96020a.mp4`
  - Coming Next Countdown MP4 (6s, 2.35 MB): `/cinema-cache/coming_next_f607397efe9e1e3abdf299e2.mp4`
  - On-Air Schedule MP4 (8s, 2.72 MB): `/cinema-cache/schedule_b08f4e1cfe7eee04908429c8.mp4`
  - NOW SHOWING MP4 (4s, 1.68 MB): `/cinema-cache/now_showing_5a719974bced86d4d24228d8.mp4`
  - On-Screen Coming Next Overlay Card PNG: `/cinema-cache/overlay_next_baf79c92d467533f5bc6d9f9.png`

## 2. Real FFmpeg Server Capacity Benchmark
- **CPU Cores**: `12` | **Total RAM**: `15.8 GB`
- **Tested Encoder**: `libx264 ultrafast (CPU)` (Automatic GPU fallback active; NVIDIA driver NVENC 13.0 < FFmpeg 13.1 handled safely)
- **Measured 720p Encode Speed**: **`9.02x`** (4.28s elapsed)
- **Recommended Safe Concurrent Channels**:
  - **Live 720p**: `6` channels
  - **Live 1080p**: `3` channels
  - **Live 4K**: `1` channel
  - **Saved Mode (`Stream Copy`)**: `120+` channels
