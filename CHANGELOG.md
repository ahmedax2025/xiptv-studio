# Changelog — XIPTV STUDIO

## v2.0.0 — Enterprise Broadcast Release
- Added Secure Authentication (scrypt + signed Bearer tokens + 2FA TOTP), RBAC (`admin`/`operator`/`viewer`), API Keys, Rate Limiting, IP Whitelist, and Audit Trail.
- Added Packages Management (8 default XIPTV packages + independent `/packages/:slug/playlist.m3u` export).
- Added Live Control Room features: Play Specific Movie Now, Seek, Prev/Next, Temporary External Live Stream Injection & Return to Schedule, MPEG-TS (`/live/:slug.ts`), and Stream Token Protection.
- Added Drag-and-Drop Logo & Overlay Studio, Overlay Templates, and Advanced Timer Studio.
- Added Smart Preprocessing & Saved Channels (`Stream Copy` mode) with progress tracking and Cache Cleanup.
- Added Smart Auto-Recovery Watchdog with Exponential Backoff and Telegram/Webhook Notifications.
- Added TMDB Search, Bulk M3U/TXT Importer, Source Health Validator, Duplicate Detector, Multi-Server Nodes Management, and Full/Single-Channel Backup & Restore.
- Added Dark/Light Mode + Arabic RTL / English LTR switcher.
- Default port updated to `8444` with Ubuntu (`install-ubuntu.sh`) and Windows (`install-windows.ps1`) automated installers.

## v1.0.0 — Initial Studio Release
- Core 24/7 FFmpeg Playout Engine, 4K Time-Shift Arabic Commentary Sync with Auto-Sync OCR, Media Library, Schedule & Auto-Ads, HLS/RTMP, M3U & XMLTV EPG.
