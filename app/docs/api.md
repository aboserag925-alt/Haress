# Public API discovery, Haress

This document describes existing read-only server routes, not a promise that the deployed backend is configured or healthy. A 503 is a failure, never a successful empty result. The current Worker rejects API requests when its backend URL is absent or unsafe. No configuration, credential or authorization change is introduced by this documentation.

## GET /api/health

Returns a JSON object with `ok: true` from the Node backend when reachable. This is a basic process health check, not proof all integrations work.

## GET /api/library

Returns `{ "items": [...] }` for approved library materials. Backend failures return an error. Do not treat an unavailable library as empty.

## GET /api/lesson/{slug}

درس واحد برابطه. يعيد `{ lesson, share }`:

- `lesson`: `slug`, `url`, `title`, `description`, `kind` (audio/video/document), `durationSeconds`, `duration` ("1:26:08"), `category`, `series`, `sheikh`, `publishedAt`, `thumbnail`, `mediaUrl`, `embedUrl`, `youtubeId`, `sourceUrl`, `number`, و`related` (دروس من نفس السلسلة، كل واحد بـ`slug` و`url` و`title`).
- `share`: ما تكفيه بطاقة المشاركة — `url`, `title`, `description`, `image`, `type`, `siteName`. الصورة دائمًا على horrass96.com.

404 يعني أن المعرّف غير موجود فعلًا. 503 يعني أن المصدر تعذر التحقق منه، وليس أن الدرس غير موجود.

## GET /api/lessons/search?q=…

بحث في الدروس المنشورة (الأرشيف والمكتبة والمحاضرات وفيديوهات القناة). يعيد `{ query, count, total, results }`، وكل نتيجة تحمل `slug` و`url` الكامل لصفحتها، مع `title`, `kind`, `category`, `series`, `sheikh`, `publishedAt`, `durationSeconds`, `thumbnail`.

## GET /sitemap.xml

خريطة الموقع مبنية من البيانات نفسها: صفحات الموقع العلنية، ثم صفحة لكل درس منشور.

The machine-readable description is at /openapi.json. The RFC 9727 discovery catalog is at /.well-known/api-catalog. Only these existing public read routes are described. Private/admin APIs, account data, authentication tokens and write operations are deliberately excluded. No MCP server, OAuth issuer or payment service is advertised. No permission to train models or bypass access controls is granted here.
