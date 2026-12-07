# XIPTV STUDIO Enterprise — Windows Server / Windows 10/11 Installer
param(
  [int]$Port = 8444
)

Write-Host "==========================================================" -ForegroundColor Cyan
Write-Host "  XIPTV STUDIO Enterprise — Windows Installer (Port $Port)" -ForegroundColor Cyan
Write-Host "==========================================================" -ForegroundColor Cyan

if (-not (Get-Command node -ErrorAction SilentlyContinue)) {
  Write-Host "[ERROR] Node.js 22+ is required. Install from https://nodejs.org" -ForegroundColor Red
  exit 1
}

if (-not (Get-Command ffmpeg -ErrorAction SilentlyContinue)) {
  Write-Host "[WARN] FFmpeg not found in PATH. Installing via winget..." -ForegroundColor Yellow
  winget install --id Gyan.FFmpeg.Essentials -e --accept-source-agreements --accept-package-agreements
}

Set-Location $PSScriptRoot
npm.cmd install
npm.cmd --prefix server install
npm.cmd --prefix client install
npm.cmd --prefix client run build
npm.cmd --prefix server run build

# Open Windows Firewall port
netsh advfirewall firewall add rule name="XIPTV STUDIO Port $Port" dir=in action=allow protocol=TCP localport=$Port | Out-Null

Write-Host ""
Write-Host "[OK] XIPTV STUDIO is ready! Run start-xiptv.bat to launch on http://localhost:$Port" -ForegroundColor Green
