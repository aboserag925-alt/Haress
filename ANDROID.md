# تطبيق Android — استراحة أهل الأثر (حارس)

الطريق المعتمد للتطبيق هو **PWA + Trusted Web Activity (TWA)**: الموقع نفسه هو التطبيق،
يُعرض بملء الشاشة دون شريط عنوان المتصفح بعد التحقق من Digital Asset Links.

النسخة القديمة القائمة على Capacitor (`capacitor.config.json` و`.github/workflows/android-build.yml`)
لم تعد طريق الإصدار؛ أُبقيت للمرجع فقط.

## 1) PWA (المتصفح والهاتف)

| الملف | الوظيفة |
| --- | --- |
| `app/v3/manifest.json` | اسم «استراحة أهل الأثر»، اسم مختصر «حارس»، `start_url=/v3/`، شاشة مستقلة، أيقونات 48–512 + maskable |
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
- عنوان فتح حزمة Google Play وروابط Android الموثوقة: `https://play.horrass96.com/v3/` (نطاق القارئ فقط).

### البناء

```bash
export JAVA_HOME=/path/to/jdk-17
export ANDROID_HOME=/path/to/android-sdk      # platform android-36 + build-tools 36.0.0
cd android
./gradlew -PrequireReleaseSigning=true bundleRelease assembleRelease
# app/build/outputs/bundle/release/app-release.aab
# app/build/outputs/apk/release/app-release.apk
```

### التوقيع

لا يوجد أي مفتاح توقيع داخل المستودع، ولا يجوز إضافته.
حزمة فحص CI غير موقعة ولا تُرفع إلى المتجر. عند تجهيز الحزمة للرفع يلزم
`-PrequireReleaseSigning=true` مع مفتاح الرفع الفعلي.

- `android/keystore.properties` (مستثنى من git) أو متغيرات `KEYSTORE_PATH` / `KEYSTORE_PASSWORD` /
  `KEYSTORE_ALIAS` / `KEYSTORE_KEY_PASSWORD` عند البناء من CI.
- مفتاح الرفع الحالي: alias `haress-upload`، SHA-256 للشهادة:
  `10:B3:56:81:B8:5C:B4:A9:CE:24:90:C4:21:07:9D:14:67:18:C6:D2:22:7C:63:BC:2A:39:C2:B0:26:21:F8:77`
- مفتاح الرفع الجديد محفوظ خارج المستودع. بيانات فكّه محمية محليًا على جهاز البناء.
  يجب حفظ نسخة احتياطية مشفّرة في مكان مستقل قبل الرفع الأول، وعدم إرسال كلمة المرور أو إضافتها إلى Git.
  احتفظ بمفتاح الرفع منفصلًا عن مفتاح توقيع التطبيق الموزّع من Google Play.

### Digital Asset Links

يجب أن يقدّم القارئ ملف `app/.well-known/assetlinks.json` مباشرة من
<https://play.horrass96.com/.well-known/assetlinks.json> برمز HTTP 200 ونوع `application/json`، دون تحويل إلى النطاق الرئيسي.
يحمل الملف بصمة مفتاح عمر لاختبار النسخة المحلية. بعد إتاحة بصمة **مفتاح توقيع التطبيق** من Play Console في «App integrity»، أضفها إلى نفس مصفوفة البصمات بجانب بصمة عمر قبل التحقق من نسخة المتجر بملء الشاشة.

## 3) حقول Play Console

**اسم التطبيق:** حارس — استراحة أهل الأثر
**الوصف المختصر (٨٠ حرفًا):** دروس ومكتبة صوتية ومرئية للشيخ د. خالد الحارس، مع الأذكار ومواقيت الصلاة.
**الوصف الكامل:**
> تطبيق «استراحة أهل الأثر» — مجلس العلم والذكر للشيخ د. خالد الحارس.
> يستمع فيه الزائر إلى مجالس صحيح البخاري وصحيح مسلم والدروس العلمية، ويتابع البث المباشر،
> ويتصفّح المكتبة الصوتية والمرئية والأقسام العلمية (العقيدة، الحديث، أصول الفقه، التفسير، الفقه)،
> ويقرأ الأذكار ويعرف مواقيت الصلاة، ويسأل عن الدروس والكتب من مساعد المكتبة.

**الفئة:** التعليم (Education) — أو الكتب والمراجع.
**السياسة والخصوصية:** https://play.horrass96.com/v3/privacy
**رابط حذف الحساب لـPlay Console:** https://play.horrass96.com/v3/delete-account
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
4. بعد إتاحة بصمة توقيع Play، أضفها إلى `assetlinks.json` على مضيف القارئ بجانب بصمة عمر، ثم تحقّق من نسخة المتجر بملء الشاشة.
