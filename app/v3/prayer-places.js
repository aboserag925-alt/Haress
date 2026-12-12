/*
 * أماكن مواقيت الصلاة الجاهزة.
 *
 * الزائر بيسأل العامل عن مكانه التقريبي (/api/visitor-location)، والعامل بيرجّع اللي
 * Cloudflare عارفه عن الطلب. المشكلة إن الزائر اللي على VPN أو على شبكة بروكسي بيتشاف
 * في بلد تاني، فبتظهرله مواقيت البلد الغلط. الملف ده بيوفّر اختيار بالاسم: محافظات مصر
 * الـ27 ومدن رئيسية بره مصر، عشان الزائر يختار مكانه من غير ما يكتب إحداثيات.
 *
 * الإحداثيات تقريبية على مستوى مركز المدينة، وهي كافية لحساب المواقيت (فرق كيلومترات
 * بسيط بيغيّر الدقيقة أقل من دقيقة). كل مكان ليه منطقته الزمنية، والصفحة بتستخدمها
 * عشان تعرض المواقيت بتوقيت المكان المختار مش توقيت الجهاز.
 *
 * الاختيار بيتحفظ على جهاز الزائر بس، ومفيش أي إرسال للخادم.
 */
(function (root, factory) {
  var api = factory();
  root.HaressPrayerPlaces = api;
  if (typeof module === 'object' && module.exports) module.exports = api;
}(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  // 27 محافظة مصرية، بإحداثيات عاصمة كل محافظة.
  var EGYPT = [
    { id: 'cairo', name: 'القاهرة', latitude: 30.0444, longitude: 31.2357, timezone: 'Africa/Cairo' },
    { id: 'giza', name: 'الجيزة', latitude: 30.0131, longitude: 31.2089, timezone: 'Africa/Cairo' },
    { id: 'alexandria', name: 'الإسكندرية', latitude: 31.2001, longitude: 29.9187, timezone: 'Africa/Cairo' },
    { id: 'dakahlia', name: 'الدقهلية (المنصورة)', latitude: 31.0409, longitude: 31.3785, timezone: 'Africa/Cairo' },
    { id: 'sharqia', name: 'الشرقية (الزقازيق)', latitude: 30.5877, longitude: 31.5020, timezone: 'Africa/Cairo' },
    { id: 'qalyubia', name: 'القليوبية (بنها)', latitude: 30.4667, longitude: 31.1833, timezone: 'Africa/Cairo' },
    { id: 'monufia', name: 'المنوفية (شبين الكوم)', latitude: 30.5540, longitude: 31.0090, timezone: 'Africa/Cairo' },
    { id: 'gharbia', name: 'الغربية (طنطا)', latitude: 30.7865, longitude: 31.0004, timezone: 'Africa/Cairo' },
    { id: 'kafr-el-sheikh', name: 'كفر الشيخ', latitude: 31.1107, longitude: 30.9388, timezone: 'Africa/Cairo' },
    { id: 'damietta', name: 'دمياط', latitude: 31.4165, longitude: 31.8133, timezone: 'Africa/Cairo' },
    { id: 'port-said', name: 'بورسعيد', latitude: 31.2653, longitude: 32.3019, timezone: 'Africa/Cairo' },
    { id: 'ismailia', name: 'الإسماعيلية', latitude: 30.6043, longitude: 32.2715, timezone: 'Africa/Cairo' },
    { id: 'suez', name: 'السويس', latitude: 29.9668, longitude: 32.5498, timezone: 'Africa/Cairo' },
    { id: 'north-sinai', name: 'شمال سيناء (العريش)', latitude: 31.1316, longitude: 33.7984, timezone: 'Africa/Cairo' },
    { id: 'south-sinai', name: 'جنوب سيناء (الطور)', latitude: 28.2410, longitude: 33.6222, timezone: 'Africa/Cairo' },
    { id: 'beheira', name: 'البحيرة (دمنهور)', latitude: 31.0341, longitude: 30.4682, timezone: 'Africa/Cairo' },
    { id: 'fayoum', name: 'الفيوم', latitude: 29.3084, longitude: 30.8428, timezone: 'Africa/Cairo' },
    { id: 'beni-suef', name: 'بني سويف', latitude: 29.0661, longitude: 31.0994, timezone: 'Africa/Cairo' },
    { id: 'minya', name: 'المنيا', latitude: 28.1099, longitude: 30.7503, timezone: 'Africa/Cairo' },
    { id: 'asyut', name: 'أسيوط', latitude: 27.1783, longitude: 31.1859, timezone: 'Africa/Cairo' },
    { id: 'sohag', name: 'سوهاج', latitude: 26.5591, longitude: 31.6957, timezone: 'Africa/Cairo' },
    { id: 'qena', name: 'قنا', latitude: 26.1551, longitude: 32.7160, timezone: 'Africa/Cairo' },
    { id: 'luxor', name: 'الأقصر', latitude: 25.6872, longitude: 32.6396, timezone: 'Africa/Cairo' },
    { id: 'aswan', name: 'أسوان', latitude: 24.0889, longitude: 32.8998, timezone: 'Africa/Cairo' },
    { id: 'red-sea', name: 'البحر الأحمر (الغردقة)', latitude: 27.2579, longitude: 33.8116, timezone: 'Africa/Cairo' },
    { id: 'new-valley', name: 'الوادي الجديد (الخارجة)', latitude: 25.4514, longitude: 30.5464, timezone: 'Africa/Cairo' },
    { id: 'matrouh', name: 'مطروح (مرسى مطروح)', latitude: 31.3543, longitude: 27.2373, timezone: 'Africa/Cairo' }
  ];

  // مدن رئيسية بره مصر، للمصريين المسافرين وللزوار من خارجها.
  var WORLD = [
    { id: 'makkah', name: 'مكة المكرمة', country: 'السعودية', latitude: 21.4225, longitude: 39.8262, timezone: 'Asia/Riyadh' },
    { id: 'madinah', name: 'المدينة المنورة', country: 'السعودية', latitude: 24.4672, longitude: 39.6111, timezone: 'Asia/Riyadh' },
    { id: 'riyadh', name: 'الرياض', country: 'السعودية', latitude: 24.7136, longitude: 46.6753, timezone: 'Asia/Riyadh' },
    { id: 'jeddah', name: 'جدة', country: 'السعودية', latitude: 21.4858, longitude: 39.1925, timezone: 'Asia/Riyadh' },
    { id: 'kuwait-city', name: 'مدينة الكويت', country: 'الكويت', latitude: 29.3759, longitude: 47.9774, timezone: 'Asia/Kuwait' },
    { id: 'doha', name: 'الدوحة', country: 'قطر', latitude: 25.2854, longitude: 51.5310, timezone: 'Asia/Qatar' },
    { id: 'manama', name: 'المنامة', country: 'البحرين', latitude: 26.2285, longitude: 50.5860, timezone: 'Asia/Bahrain' },
    { id: 'dubai', name: 'دبي', country: 'الإمارات', latitude: 25.2048, longitude: 55.2708, timezone: 'Asia/Dubai' },
    { id: 'abu-dhabi', name: 'أبوظبي', country: 'الإمارات', latitude: 24.4539, longitude: 54.3773, timezone: 'Asia/Dubai' },
    { id: 'amman', name: 'عمّان', country: 'الأردن', latitude: 31.9539, longitude: 35.9106, timezone: 'Asia/Amman' },
    { id: 'jerusalem', name: 'القدس', country: 'فلسطين', latitude: 31.7683, longitude: 35.2137, timezone: 'Asia/Jerusalem' },
    { id: 'beirut', name: 'بيروت', country: 'لبنان', latitude: 33.8938, longitude: 35.5018, timezone: 'Asia/Beirut' },
    { id: 'damascus', name: 'دمشق', country: 'سوريا', latitude: 33.5138, longitude: 36.2765, timezone: 'Asia/Damascus' },
    { id: 'baghdad', name: 'بغداد', country: 'العراق', latitude: 33.3152, longitude: 44.3661, timezone: 'Asia/Baghdad' },
    { id: 'khartoum', name: 'الخرطوم', country: 'السودان', latitude: 15.5007, longitude: 32.5599, timezone: 'Africa/Khartoum' },
    { id: 'istanbul', name: 'إسطنبول', country: 'تركيا', latitude: 41.0082, longitude: 28.9784, timezone: 'Europe/Istanbul' },
    { id: 'london', name: 'لندن', country: 'بريطانيا', latitude: 51.5074, longitude: -0.1278, timezone: 'Europe/London' },
    { id: 'paris', name: 'باريس', country: 'فرنسا', latitude: 48.8566, longitude: 2.3522, timezone: 'Europe/Paris' }
  ];

  function labelOf(place) {
    if (!place) return '';
    return place.country ? place.name + '، ' + place.country : place.name;
  }

  /**
   * @param {string|null} id معرّف المكان من القائمة.
   * @returns {object|null} المكان، أو null لو المعرّف مش معروف.
   */
  function byId(id) {
    if (typeof id !== 'string' || !id) return null;
    var all = EGYPT.concat(WORLD);
    for (var i = 0; i < all.length; i++) if (all[i].id === id) return all[i];
    return null;
  }

  return { EGYPT: EGYPT, WORLD: WORLD, byId: byId, labelOf: labelOf };
}));
