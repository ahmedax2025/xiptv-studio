@echo off
title XIPTV STUDIO Enterprise v2.0 — Port 8444
cd /d "%~dp0"
set PORT=8444
echo ============================================================
echo   XIPTV STUDIO Enterprise v2.0
echo   Panel: http://localhost:8444
echo   Login: admin / xiptv2026
echo ============================================================
start "" "http://localhost:8444"
node server\dist\index.js
pause
