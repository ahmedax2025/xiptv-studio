# دليل التثبيت — XIPTV STUDIO Enterprise

## 1. التثبيت على Windows (10 / 11 / Windows Server)
1. تأكد من تثبيت **Node.js 22+** و **FFmpeg**.
2. شغل المثبت التلقائي من PowerShell:
   ```powershell
   powershell -ExecutionPolicy Bypass -File .\install-windows.ps1
   ```
3. لتشغيل المنصة في أي وقت، اضغط دبل كليك على `start-xiptv.bat` وسيفتح المتصفح تلقائياً على `http://localhost:8444`.

## 2. التثبيت التلقائي على Ubuntu (20.04 / 22.04 / 24.04 64-bit)
```bash
sudo bash install-ubuntu.sh
```
لتحديد منفذ مختلف أو دومين لـ Nginx:
```bash
sudo XIPTV_PORT=8444 XIPTV_DOMAIN=tv.yourdomain.com bash install-ubuntu.sh
```
يقوم المثبت تلقائياً بـ:
- فحص النظام والـ CPU والـ RAM وكروت NVIDIA GPU.
- تثبيت Node.js 24 و FFmpeg و Nginx والخطوط العربية.
- تثبيت المشروع في `/opt/xiptv-studio` مع الحفاظ الكامل على مجلد `storage/` عند التحديث.
- إنشاء خدمة `systemd` تعمل تلقائياً مع إعادة تشغيل السيرفر وفتح المنفذ `8444` في UFW.

## 3. التثبيت عبر Docker Compose (مع MediaMTX)
```bash
docker compose up -d --build
```
- البانل: `http://YOUR_IP:8444`
- RTMP Ingest (MediaMTX): `rtmp://YOUR_IP:1935/live/<stream_name>`
