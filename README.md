# XIPTV STUDIO — Enterprise Custom Channels Broadcasting System

منصة بث تلفزيوني احترافية متكاملة لإنشاء وإدارة وتشغيل القنوات التلفزيونية الخاصة (Custom Channels 24/7) وقنوات **4K Time-Shift Sync**، جاهزة للإنتاج على **Windows Server** و **Ubuntu 20.04/22.04/24.04** و **Docker**.

## أبرز الأنظمة المدمجة
- **Dashboard & Live Control Room**: مراقبة فورية للـ CPU / GPU / VRAM / RAM / Disk / Network / Viewers + تشغيل/إيقاف/تخطي/رجوع/تشغيل فيلم فوري/Seek/حقن بث خارجي مؤقت والعودة للجدول.
- **4K Time-Shift & Arabic Commentary Sync**: دمج صورة قناة أجنبية 4K مع تعليق عربي أو راديو + **ضبط تلقائي بساعة الماتش (Auto-Sync OCR via Tesseract.js)** + مكسر صوت الجمهور.
- **Logo, Overlay & Advanced Timer Studio**: سحب وإفلات اللوجو على شاشة 16:9، قوالب Overlay، شريط أخبار متحرك، تايمر متقدم، وعلامة LIVE.
- **Packages & EPG**: إدارة الباقات (XIPTV CINEMA/SERIES/KIDS/ACTION/HORROR/COMEDY/RAMADAN/CLASSIC) مع تصدير M3U مستقل لكل باقة وتوليد **XMLTV EPG** تلقائي.
- **Smart Preprocessing & Saved Channels**: تجهيز مسبق للأفلام لتشغيل القنوات بوضع **Stream Copy (`-c copy`)** لتقليل استهلاك المعالج حتى 90%.
- **Smart Auto-Recovery**: مراقبة مقاطع HLS كل 10 ثوانٍ وإعادة التشغيل التلقائي بـ Exponential Backoff مع تنبيهات Telegram/Webhooks.
- **Security & Multi-Server**: تسجيل دخول آمن + 2FA + صلاحيات (`Admin`/`Operator`/`Viewer`) + API Keys + IP Whitelist + Audit Trail + إدارة عدة Streaming Nodes + نسخ احتياطي واستعادة.

## البدء السريع (Windows)
دبل كليك على `start-xiptv.bat` ثم افتح:
- **Panel**: `http://localhost:8444`
- **Default Login**: `admin` / `xiptv2026`

## ملفات التوثيق
- [INSTALL.md](./INSTALL.md) — دليل التثبيت على Ubuntu و Windows و Docker
- [API.md](./API.md) — توثيق REST API والربط مع البانلات الخارجية
- [ARCHITECTURE.md](./ARCHITECTURE.md) — البنية الهندسية والمحركات الداخلية
- [CHANGELOG.md](./CHANGELOG.md) — سجل التحديثات والإصدارات
