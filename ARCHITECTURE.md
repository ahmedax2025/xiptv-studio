# XIPTV STUDIO — System Architecture

تعتمد المنصة على بنية **Modular Architecture** مقسمة إلى محركات مستقلة:

- **Admin Dashboard (`client/src/`)**: React 18 + TypeScript + Tailwind CSS + `hls.js` مع دعم Dark/Light Mode و Arabic RTL / English LTR وتحديث لحظي عبر WebSocket (`/ws`).
- **Backend API (`server/src/index.ts`)**: Express + WebSocket + Rate Limiting + IP Whitelist + RBAC Security (`server/src/security.ts`).
- **Playout & Time-Shift Engine (`server/src/playoutEngine.ts`)**: إدارة عملية FFmpeg مستقلة لكل قناة، دعم 7 أوضاع تشغيل (منها Smart Shuffle)، Stream Copy للقنوات المجهزة مسبقاً، دمج Logo/Ticker/Timer، ومخرج HLS + MPEG-TS + RTMP Push.
- **Auto-Sync OCR Engine (`server/src/autoSync.ts`)**: التقاط لقطات متزامنة بـ FFmpeg وقراءة ساعة الماتش بـ `tesseract.js`.
- **Smart Preprocessing Engine (`server/src/preprocessEngine.ts`)**: طابور تجهيز مسبق بالخلفية مع Content Hashing لإعادة الاستخدام وتقليل استهلاك المعالج.
- **Recovery Watchdog (`server/src/recoveryEngine.ts`)**: فحص دوري كل 10 ثوانٍ لمقاطع HLS مع Exponential Backoff وإعادة التشغيل التلقائي.
- **Hardware Telemetry (`server/src/hardwareDetect.ts`)**: قراءة حية للـ CPU و NVIDIA GPU/VRAM و RAM والتخزين والشبكة وكشف قدرات FFmpeg (NVENC/QSV/AMF/VAAPI).
- **Database (`server/src/db.ts`)**: SQLite (WAL mode) عبر `node:sqlite` المدمج في Node.js مع ترحيل تلقائي آمن يحافظ على البيانات.
