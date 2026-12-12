# تطبيق Android — استراحة أهل الأثر

الطريق المعتمد للتطبيق هو **PWA + Trusted Web Activity (TWA)**: الموقع نفسه هو التطبيق،
يُعرض بملء الشاشة دون شريط عنوان المتصفح بعد التحقق من Digital Asset Links.

النسخة القديمة القائمة على Capacitor (`capacitor.config.json` و`.github/workflows/android-build.yml`)
لم تعد طريق الإصدار؛ أُبقيت للمرجع فقط.

## 1) PWA (المتصفح والهاتف)

| الملف | الوظيفة |
| --- | --- |
| `app/v3/manifest.json` | اسم «استراحة أهل الأثر» والاسم المختصر مثله، `start_url=/v3/`، شاشة مستقلة، أيقونات 48–512 + maskable |
| `app/v3/sw.js` | يخزّن هيكل التطبيق (CSS/JS/الخطوط/الصور) ويعمل دون اتصال |
| `app/v3/offline.html` | صفحة «لا يوجد اتصال بالإنترنت» عند غياب الشبكة وعدم توفر نسخة مخزنة |
| `app/.well-known/assetlinks.json` | ربط التطبيق بالموقع (TWA) |
| `app/v3/pwa.test.js` | اختبارات تثبّت هذه الملفات |

التثبيت من الهاتف: افتح <https://horrass96.com/v3/> في Chrome ← قائمة ⋮ ← «تثبيت التطبيق»
(أو «إضافة إلى الشاشة الرئيسية»). لا يحتاج Play ولا توقيعًا.

## 2) حزمة Play (AAB)

- معرّف الحزمة: `com.horass96.haress` — **لا يمكن تغييره بعد أول رفع إلى Play**.
- `versionCode 1` / `versionName 1.0.0` في `android/app/build.gradle`.
- `compileSdk 36` و`targetSdk 36` (شرط Google Play للتطبيقات الجديدة منذ 31 أغسطس 2026)، `minSdk 21`.
- المكتبة: `com.google.androidbrowserhelper:androidbrowserhelper:2.5.0` مع `LauncherActivity`.
- العنوان الافتراضي: `https://horrass96.com/v3/`.

### البناء

```bash
export JAVA_HOME=/path/to/jdk-17
export ANDROID_HOME=/path/to/android-sdk      # platform android-36 + build-tools 36.0.0
cd android
./gradlew bundleRelease assembleRelease
# app/build/outputs/bundle/release/app-release.aab
# app/build/outputs/apk/release/app-release.apk
```

### التوقيع

لا يوجد أي مفتاح توقيع داخل المستودع، ولا يجوز إضافته.

- `android/keystore.properties` (مستثنى من git) أو متغيرات `KEYSTORE_PATH` / `KEYSTORE_PASSWORD` /
  `KEYSTORE_ALIAS` / `KEYSTORE_KEY_PASSWORD` عند البناء من CI.
- مفتاح الرفع الحالي: alias `haress-upload`، SHA-256 للشهادة:
  `EC:75:E4:FE:6E:3F:92:A7:CC:E9:01:92:05:07:85:9A:52:9F:70:16:90:08:22:46:74:37:A5:3B:73:18:86:15`
- كلمة المرور محفوظة في خزنة Instinct باسم «Haress Play upload keystore (android)».
  الملف نفسه يُحفظ خارج المستودع. إن فُقد مفتاح الرفع فيمكن إعادة تعيينه من Play Console
  (App integrity → Request upload key reset) دون فقدان التطبيق.

### Digital Asset Links

`app/.well-known/assetlinks.json` يحمل بصمة مفتاح الرفع الآن. بعد أول رفع إلى Play
(مع Play App Signing) يجب إضافة بصمة **مفتاح توقيع التطبيق** التي يعرضها Play Console في
«App integrity» — وإلا ظهر شريط العنوان في النسخة المثبّتة من Play.

## 3) حقول Play Console

**اسم التطبيق:** استراحة أهل الأثر
**الوصف المختصر (٨٠ حرفًا):** دروس ومكتبة صوتية ومرئية للشيخ د. خالد الحارس، مع الأذكار ومواقيت الصلاة.
**الوصف الكامل:**
> تطبيق «استراحة أهل الأثر» — مجلس العلم والذكر للشيخ د. خالد الحارس.
> يستمع فيه الزائر إلى مجالس صحيح البخاري وصحيح مسلم والدروس العلمية، ويتابع البث المباشر،
> ويتصفّح المكتبة الصوتية والمرئية والأقسام العلمية (العقيدة، الحديث، أصول الفقه، التفسير، الفقه)،
> ويقرأ الأذكار ويعرف مواقيت الصلاة، ويسأل عن الدروس والكتب من مساعد المكتبة.
> التطبيق يعمل دون اتصال للصفحات التي سبق تصفّحها.

**الفئة:** التعليم (Education) — أو الكتب والمراجع.
**السياسة والخصوصية:** https://horrass96.com/v3/privacy
**الشروط:** https://horrass96.com/v3/terms — **الاسترجاع:** https://horrass96.com/v3/refund
**الأصول:** `store/android/icon-512-play.png` (512×512)، ولقطات `store/android/screenshot-0*.png` (1082×1922).
**تصنيف المحتوى:** استبيان Play ← تعليمي، لا عنف ولا محتوى للبالغين ولا مشتريات رقمية داخل التطبيق.
**أمان البيانات:** التطبيق يعرض الموقع؛ البيانات التي يجمعها الموقع: البريد الإلكتروني (عند إنشاء حساب)،
معرّف الإشعارات (OneSignal)، وإحصاءات زيارات بلا تعريف شخصي (Cloudflare). تُشفر أثناء النقل،
ولا تُشارك مع طرف ثالث لأغراض إعلانية، وللمستخدم حذف حسابه من «حسابي».

## 4) خطوات النشر على Play

1. إنشاء التطبيق في Play Console بالمعرّف `com.horass96.haress`.
2. رفع `app-release.aab` إلى مسار الاختبار المغلق (Closed testing) — الحساب الشخصي الجديد يتطلب
   ١٢ مختبِرًا لمدة ١٤ يومًا متصلة قبل الإنتاج.
3. تعبئة صفحة المتجر من القسم ٣ أعلاه.
4. بعد قبول الحزمة: نسخ بصمة مفتاح توقيع Play إلى `app/.well-known/assetlinks.json`.

## 5) إشعارات الأذان بصوت كامل (Firebase Cloud Messaging)

التطبيق نفسه (لا الموقع) يستقبل تنبيه الأذان ويشغّل تسجيل الأذان كاملًا من
`android/app/src/main/res/raw/adhan.mp3` — حتى لو كان التطبيق مغلقًا، وبلا خدمة خلفية ولا إذن إضافي.
الصوت مربوط بـ**قناة إشعارات** اسمها `adhan_v1` على مسار صوت المنبّه (ALARM)، فالصوت يطلع كامل
حتى لو صوت الإشعارات العادي واطي.

### القطع

| الملف | الوظيفة |
| --- | --- |
| `HaressApplication.java` | ينشئ القنوات عند تشغيل التطبيق ويعيد تفعيل التنبيهات المحفوظة |
| `AdhanNotifications.java` | قناتا `adhan_v1` و`haress_updates` + بناء إشعار الأذان |
| `AdhanMessagingService.java` | يستقبل رسائل FCM ويعرض إشعار الأذان |
| `AdhanSubscription.java` | موضوع `adhan` (تفعيل/إيقاف) محفوظ على الجهاز |
| `AdhanSettingsActivity.java` | شاشة «إشعارات الأذان»: مفتاح تشغيل/إيقاف + تجربة الصوت |
| `res/xml/shortcuts.xml` | اختصار بالضغط المطوّل على أيقونة التطبيق يفتح الشاشة |

الشاشة تُفتح أول تشغيل مرة واحدة، وبعدها من اختصار الأيقونة، أو من الموقع برابط
`haress://adhan` (Chrome داخل التطبيق يفتحه بـ`intent://adhan#Intent;scheme=haress;package=com.horass96.haress;end`).

### ما يحتاجه البناء

- `android/app/google-services.json` من مشروع Firebase (الحزمة `com.horass96.haress`) — **غير مرفوع للمستودع**.
- بدونه يبني المشروع عادي ويعمل كـTWA، وشاشة الأذان تقول «غير مهيّأة».
- `versionCode` لا يتغيّر في هذا العمل.

### الإرسال

الرسالة الأفضل **data-only** بشرط `type=adhan`، فيعمل الاستقبال والتطبيق مغلق:

```json
{
  "message": {
    "topic": "adhan",
    "android": { "priority": "high" },
    "data": { "type": "adhan", "prayer": "الظهر" }
  }
}
```

ويمكن إرسال رسالة إشعار عادية (notification) بشرط `android.notification.channel_id = "adhan_v1"`
فيشغّل النظام الصوت بنفسه. أي تنبيه آخر يروح على قناة `haress_updates` بلا صوت أذان.

### حدود معروفة

- لو المستخدم أوقف التطبيق قسرًا (Force stop) لا يصل شيء حتى يفتحه من جديد — سلوك أندرويد.
- بعض شركات الهاتف (Xiaomi/Oppo) تقتل التطبيق في الخلفية؛ الحل ضبط «بلا قيود» من إعدادات النظام.
- إذن الإشعارات (أندرويد 13+) مطلوب؛ الشاشة تطلبه عند التفعيل وتوضح لو كان ممنوعًا.
- بعض إصدارات الشركات قد تقصر صوت الإشعار الطويل؛ لو ظهر ذلك على جهاز، الحل تشغيل التسجيل داخل
  خدمة أمامية عند وصول التنبيه (لا يوجد في هذا الـPR).
- الملف الصوتي: تسجيل من Wikimedia Commons برخصة CC0، ويُستبدل بملف `res/raw/adhan.mp3` نفسه لو
  اختار الشيخ تسجيلًا آخر.
- أمان البيانات في Play: يُضاف بند «Device or other IDs» (معرّف تسجيل FCM) لأجل توصيل التنبيهات فقط،
  ولا يُشارك لأغراض إعلانية.
