# تطبيق Android للمشرفين — «حارس — المشرفين»

تطبيق منفصل تمامًا عن تطبيق الزوار (`review/haress-play-android36`)، يفتح لوحة المشرفين
<https://horrass96.com/admin> كتطبيق Trusted Web Activity (TWA) بملء الشاشة.
المشروع في `android-admin/` ولا يشارك أي ملف Gradle مع التطبيق العام.

| البند | القيمة |
| --- | --- |
| معرّف الحزمة | `com.horass96.haressadmin` — لا يمكن تغييره بعد أول رفع إلى Play |
| اسم التطبيق | «حارس — المشرفين» |
| رابط البدء | `https://horrass96.com/admin` |
| `compileSdk` / `targetSdk` | 36 / 36 (شرط Play للتطبيقات الجديدة) |
| `minSdk` | 21 |
| `versionCode` / `versionName` | 1 / 1.0.0 |
| المكتبة | `com.google.androidbrowserhelper:androidbrowserhelper:2.5.0` |
| مفتاح التوقيع | نفس مفتاح رفع التطبيق العام (`haress-upload`) |

## البنية

```
android-admin/
├── settings.gradle              # rootProject HaressAdmin + :app
├── build.gradle                 # Android Gradle Plugin 8.10.1
├── gradle.properties
├── gradlew / gradlew.bat / gradle/wrapper/
└── app/
    ├── build.gradle             # الحزمة، SDK، التوقيع
    └── src/main/
        ├── AndroidManifest.xml  # DEFAULT_URL + فلتر الروابط المقيّد بـ /admin
        ├── java/com/horass96/haressadmin/MainActivity.java
        └── res/                 # الاسم، الألوان، الثيم، الأيقونة، شاشة البدء
```

## البناء

```bash
export JAVA_HOME=/path/to/jdk-17
export ANDROID_HOME=/path/to/android-sdk      # platform android-36 + build-tools 36.0.0
cd android-admin
./gradlew assembleDebug                        # APK للاختبار
./gradlew -PrequireReleaseSigning=true bundleRelease assembleRelease
# app/build/outputs/bundle/release/app-release.aab
```

الفحص الآلي: `.github/workflows/android-admin-check.yml` يبني APK تصحيحيًا وحزمة تحقق غير
موقعة ويتأكد من الحزمة و`targetSdk` (مثل فحص التطبيق العام).

## التوقيع

لا يوجد أي مفتاح توقيع في المستودع، ولا يجوز إضافته. نفس منطق التطبيق العام:

- `android-admin/keystore.properties` (مستثنى من git) أو متغيرات `KEYSTORE_PATH` /
  `KEYSTORE_PASSWORD` / `KEYSTORE_ALIAS` / `KEYSTORE_KEY_PASSWORD`.
- `storeFile` داخل `keystore.properties` يُقرأ نسبةً إلى `android-admin/app/`، فالأفضل كتابته
  مسارًا مطلقًا إلى نفس ملف keystore المستخدم للتطبيق العام.
- بدونه أو بدون متغيرات `KEYSTORE_*` تبقى الحزمة غير موقعة، و`-PrequireReleaseSigning=true`
  يمنع إنتاج حزمة غير موقعة بالخطأ.

## Digital Asset Links

لا يوجد مسار بديل: أندرويد يقرأ الروابط من `https://horrass96.com/.well-known/assetlinks.json`
فقط، ولذلك يحمل الملف **بيانين**: واحد للتطبيق العام `com.horass96.haress` وواحد للمشرفين
`com.horass96.haressadmin`. الملف في `app/.well-known/assetlinks.json` ويخدمه الموقع مباشرة.

- التطبيقان موقّعان بمفتاح الرفع نفسه، فالبصمة `sha256_cert_fingerprints` متطابقة الآن.
- بعد أول رفع لكل تطبيق إلى Play مع Play App Signing تُضاف بصمة **مفتاح توقيع التطبيق** التي
  يعرضها Play Console في «App integrity» إلى بيان التطبيق نفسه؛ بدونها يظهر شريط عنوان Chrome
  داخل التطبيق بدل ملء الشاشة.
- لو فشل التحقق: يظل التطبيق يعمل لكن كصفحة داخل Chrome بشريط عنوان (سلوك `customtabs`).

## سلوك التطبيق

- يفتح `/admin` مباشرة، وتسجيل الدخول نفسه المطلوب في الموقع (حساب مشرف).
- فلتر الروابط مقيّد بـ `/admin` فقط (`pathPrefix`)، فلا يزاحم التطبيق العام على بقية الموقع.
- TWA يعمل على محرك Chrome: يلزم وجود Chrome على الجهاز، والكوكيز مشتركة مع متصفح Chrome
  على نفس الهاتف — أي أن دخول المشرف في التطبيق يعني دخوله في Chrome أيضًا. على جهاز مشترك
  يجب الخروج من الحساب في الاثنين.
- الأيقونة الحالية هي أيقونة التطبيق العام نفسها؛ يفضل تصميم أيقونة مختلفة للمشرفين حتى لا
  يختلط التطبيقان على الهاتف.

## الخطوات المتبقية على جهاز محمد

1. إنشاء `android-admin/keystore.properties` يشير إلى نفس keystore الرفع (أو ضبط `KEYSTORE_*`).
2. بناء APK تصحيحي وتثبيته على هاتف للاختبار: فتح `/admin`، تسجيل الدخول، والتأكد من غياب
   شريط العنوان (يعني نجاح التحقق من `assetlinks.json`).
3. عند الرغبة في نشره على Play: إنشاء تطبيق جديد بالمعرّف `com.horass96.haressadmin`، رفع AAB،
   ثم إضافة بصمة مفتاح توقيع Play إلى `app/.well-known/assetlinks.json`.
4. قرار تصميم أيقونة خاصة بالمشرفين (اختياري الآن).
