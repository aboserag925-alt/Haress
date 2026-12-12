/*
 * مكان الزائر التلقائي لمواقيت الصلاة.
 *
 * الصفحة بتسأل العامل (/api/visitor-location) عن مكان الزائر، والعامل بيرجّع اللي
 * Cloudflare عارفه عن الطلب: المدينة والدولة والمنطقة الزمنية وإحداثيات تقريبية على
 * مستوى المدينة. الملف ده بيحوّل الرد لشكل واحد تستخدمه الصفحة، وبيرجّع القاهرة لو
 * الرد ناقص أو الطلب فشل، فالمواقيت بتظهر دايمًا بدل ما القسم يفضل فاضي.
 *
 * مفيش أي إرسال لإحداثيات الجهاز: الصفحة بتقرأ مكانها التقريبي من العامل، والاختيار
 * اليدوي للزائر بيفضل على جهازه.
 */
(function (root, factory) {
  var api = factory();
  root.HaressVisitorLocation = api;
  if (typeof module === 'object' && module.exports) module.exports = api;
}(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  var CAIRO = { latitude: 30.0444, longitude: 31.2357, timezone: 'Africa/Cairo', label: 'القاهرة' };

  // Cloudflare بيرجّع "0.0000" لما المكان مش معروف، فالصفر مش إحداثية صالحة هنا.
  function coordinate(value, limit) {
    var number = Number(value);
    if (!isFinite(number) || Math.abs(number) > limit || number === 0) return null;
    return Math.round(number * 10000) / 10000;
  }

  function text(value, limit) {
    return typeof value === 'string' ? value.trim().slice(0, limit) : '';
  }

  function countryName(code) {
    try { return new Intl.DisplayNames(['ar'], { type: 'region' }).of(code) || ''; }
    catch (e) { return ''; }
  }

  function labelOf(city, country) {
    var name = countryName(country);
    if (city && name) return city + '، ' + name;
    return city || name;
  }

  /**
   * @param {object|null} payload رد العامل كما هو.
   * @returns {{latitude:number,longitude:number,timezone:string,label:string,automatic:boolean,resolved:boolean}}
   *   `resolved:false` معناه إن الصفحة شغالة على القاهرة الافتراضية.
   */
  function normalize(payload) {
    var data = payload && typeof payload === 'object' ? payload : {};
    var latitude = coordinate(data.latitude, 90);
    var longitude = coordinate(data.longitude, 180);
    if (data.source !== 'cloudflare' || latitude === null || longitude === null) {
      return {
        latitude: CAIRO.latitude,
        longitude: CAIRO.longitude,
        timezone: CAIRO.timezone,
        label: CAIRO.label,
        automatic: true,
        resolved: false
      };
    }
    return {
      latitude: latitude,
      longitude: longitude,
      timezone: text(data.timezone, 64),
      label: labelOf(text(data.city, 80), text(data.country, 2).toUpperCase()),
      automatic: true,
      resolved: true
    };
  }

  return { CAIRO: CAIRO, normalize: normalize, labelOf: labelOf };
}));
