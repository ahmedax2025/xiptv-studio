# XIPTV STUDIO — Integration REST API Documentation

## المصادقة (Authentication)
يدعم الـ API طريقتين:
1. **Bearer Token**: عبر `POST /api/auth/login` وإرسال الهيدر `Authorization: Bearer <token>`.
2. **API Key** (مخصص للربط مع StreamCreed والبانلات الخارجية): إرسال الهيدر `X-API-Key: xiptv_...`.

## الروابط العامة للبث (Streaming & IPTV)
| Method | Endpoint | Description |
|---|---|---|
| `GET` | `/playlist.m3u` | ملف M3U لجميع القنوات مع الشعارات و EPG IDs |
| `GET` | `/packages/:slug/playlist.m3u` | ملف M3U مستقل لباقة محددة |
| `GET` | `/epg.xml` | دليل البرامج الإلكتروني XMLTV EPG |
| `GET` | `/live/:slug/index.m3u8` | رابط البث الثابت HLS (يدعم `?token=` عند تفعيل الحماية) |
| `GET` | `/live/:slug.ts` | رابط البث المباشر MPEG-TS |

## إدارة القنوات وغرفة التحكم (Channels & Live Control)
| Method | Endpoint | Description |
|---|---|---|
| `GET` | `/api/channels` | جلب جميع القنوات وحالة البث الحية |
| `POST` | `/api/channels` | إنشاء قناة جديدة |
| `PUT` | `/api/channels/:id` | تعديل إعدادات القناة أو اللوجو أو التايمر |
| `POST` | `/api/channels/:id/start` | تشغيل القناة 24/7 |
| `POST` | `/api/channels/:id/stop` | إيقاف القناة |
| `POST` | `/api/channels/:id/restart` | إعادة تشغيل القناة |
| `POST` | `/api/channels/:id/skip` | الانتقال للمحتوى التالي |
| `POST` | `/api/channels/:id/prev` | الرجوع للمحتوى السابق |
| `POST` | `/api/channels/:id/play-now` | تشغيل فيلم محدد فوراً (`{ media_id }`) |
| `POST` | `/api/channels/:id/seek` | الانتقال لتوقيت محدد بالثواني (`{ seconds }`) |
| `POST` | `/api/channels/:id/inject-live` | إدخال بث خارجي مؤقت (`{ url, title }`) |
| `POST` | `/api/channels/:id/return-to-schedule` | العودة للجدول الأساسي |
| `POST` | `/api/channels/:id/timeshift/auto-sync` | الضبط التلقائي بساعة الماتش (OCR) |

## الباقات والمكتبة والتجهيز المسبق والنسخ الاحتياطي
- `GET/POST/DELETE /api/packages`
- `GET/POST /api/media`, `POST /api/media/bulk-import`, `GET /api/media/tmdb/search`, `POST /api/media/:id/validate`, `GET /api/media/duplicates`
- `GET /api/preprocess/status`, `POST /api/preprocess/channel/:id`, `POST /api/preprocess/clean`
- `GET/POST/DELETE /api/nodes`
- `GET /api/backups`, `POST /api/backups/full`, `POST /api/backups/restore`
