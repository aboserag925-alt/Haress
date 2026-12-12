/* صوت الأذان: تسجيل مرفق مع الموقع (المنشاوي) أو رابط يختاره الزائر.
   ولو الصفحة مفتوحة وقت الصلاة، بيحاول يشغّل التسجيل المختار بنفسه؛ ولو المتصفح منع
   التشغيل التلقائي، بيظهر للزائر سطر يضغط عليه. */
(function (root) {
  'use strict';

  var CHOICE_KEY = 'ahl-athar-adhan-choice';
  var URL_KEY = 'ahl-athar-adhan-url';
  var PLAYED_KEY = 'ahl-athar-adhan-played';
  var PRESETS = { minshawi: '/audio/adhan-minshawi.mp3' };
  var PRAYER_NAMES = { fajr: 'الفجر', dhuhr: 'الظهر', asr: 'العصر', maghrib: 'المغرب', isha: 'العشاء' };
  var SALAT = ['fajr', 'dhuhr', 'asr', 'maghrib', 'isha'];
  var interacted = false;

  function $(id) { return document.getElementById(id); }
  function read(key) { try { return root.localStorage.getItem(key); } catch (e) { return null; } }
  function write(key, value) { try { root.localStorage.setItem(key, value); return true; } catch (e) { return false; } }
  function status(message, isError) {
    var output = $('audioStatus');
    if (!output) return;
    output.textContent = message;
    output.classList.toggle('is-error', Boolean(isError));
  }

  function choice() {
    var saved = read(CHOICE_KEY);
    return saved === 'custom' || saved === 'minshawi' ? saved : 'minshawi';
  }

  function audio() { return $('adhanAudio'); }

  function sourceFor(which) {
    if (which === 'custom') return read(URL_KEY) || '';
    return PRESETS.minshawi;
  }

  function paint(which) {
    var minshawi = $('adhanReciterMinshawi');
    var custom = $('adhanReciterCustom');
    if (minshawi) minshawi.checked = which === 'minshawi';
    if (custom) custom.checked = which === 'custom';
    var field = $('adhanUrl');
    var save = $('saveAdhan');
    if (field) field.hidden = which !== 'custom';
    if (save) save.hidden = which !== 'custom';
    var player = audio();
    var source = sourceFor(which);
    if (player && source) {
      if (player.getAttribute('src') !== source) player.src = source;
      player.hidden = false;
      player.load();
    }
    if (which === 'minshawi') status('تسجيل أذان الشيخ محمد صديق المنشاوي، محفوظ مع الموقع.');
  }

  function select(which) {
    write(CHOICE_KEY, which);
    if (which === 'minshawi') write(URL_KEY, PRESETS.minshawi);
    paint(which);
  }

  function prayerParams() {
    var a = root.adhan;
    var method = read('ahl-athar-calculation-method');
    var tz = 'UTC';
    try { tz = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'; } catch (e) { tz = 'UTC'; }
    if (!method || method === 'auto') {
      method = tz === 'Africa/Cairo' ? 'egypt' : (/^Asia\/(Riyadh|Makkah|Kuwait|Qatar|Bahrain)$/.test(tz) ? 'umm' : 'mwl');
    }
    var factory = { egypt: a.CalculationMethod.Egyptian, umm: a.CalculationMethod.UmmAlQura, mwl: a.CalculationMethod.MuslimWorldLeague }[method] || a.CalculationMethod.MuslimWorldLeague;
    var params = factory();
    params.madhab = read('ahl-athar-asr-madhab') === 'hanafi' ? a.Madhab.Hanafi : a.Madhab.Shafi;
    return params;
  }

  function location() {
    var lat = Number(read('ahl-athar-latitude'));
    var lon = Number(read('ahl-athar-longitude'));
    if (read('ahl-athar-latitude') === null || read('ahl-athar-longitude') === null) return null;
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null;
    return { latitude: lat, longitude: lon };
  }

  /* الصلاة التي حان وقتها في الدقيقة الأخيرة، إن وُجدت. */
  function prayerJustDue(now) {
    var a = root.adhan;
    var place = location();
    if (!a || !place) return null;
    var times;
    try {
      times = new a.PrayerTimes(new a.Coordinates(place.latitude, place.longitude), new Date(now), prayerParams());
    } catch (e) { return null; }
    for (var i = 0; i < SALAT.length; i += 1) {
      var key = SALAT[i];
      var at = times.timeForPrayer(a.Prayer[key.charAt(0).toUpperCase() + key.slice(1)]);
      if (!at) continue;
      var diff = now - at.getTime();
      if (diff >= 0 && diff <= 60000) return { key: key, at: at };
    }
    return null;
  }

  function playedKey(entry) {
    return entry.key + '|' + entry.at.toISOString().slice(0, 10);
  }

  function tick() {
    if (document.visibilityState !== 'visible') return;
    var entry = prayerJustDue(Date.now());
    if (!entry) return;
    var marker = playedKey(entry);
    if (read(PLAYED_KEY) === marker) return;
    var player = audio();
    if (!player) return;
    var name = PRAYER_NAMES[entry.key] || '';
    if (!interacted) {
      status('حان وقت صلاة ' + name + '. اضغط مشغّل الصوت لسماع الأذان.', false);
      return;
    }
    write(PLAYED_KEY, marker);
    var attempt = player.play();
    if (attempt && typeof attempt.catch === 'function') {
      attempt.catch(function () {
        status('حان وقت صلاة ' + name + '. اضغط مشغّل الصوت لسماع الأذان.', false);
      });
    }
  }

  function init() {
    var host = $('adhanPushToggle');
    if (!host && !$('adhanAudio')) return;
    ['pointerdown', 'keydown'].forEach(function (type) {
      root.addEventListener(type, function () { interacted = true; }, { once: true, passive: true });
    });
    var minshawi = $('adhanReciterMinshawi');
    var custom = $('adhanReciterCustom');
    if (minshawi) minshawi.addEventListener('change', function () { select('minshawi'); });
    if (custom) custom.addEventListener('change', function () {
      select('custom');
      var field = $('adhanUrl');
      if (field && !field.value) { field.focus(); status('الصق رابط ملف صوت الأذان بصيغة HTTPS ثم اضغط «حفظ رابط الأذان».'); }
    });
    /* زر الحفظ القديم (v3-runtime.js) يحفظ الرابط؛ إحنا بس بننتقل لاختيار «رابط آخر». */
    var save = $('saveAdhan');
    if (save) save.addEventListener('click', function () { setTimeout(function () { select('custom'); }, 0); });
    paint(choice());
    setInterval(tick, 20000);
  }

  if (typeof document !== 'undefined') {
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init, { once: true });
    else init();
  }
  root.ahlAdhanAudio = { prayerJustDue: prayerJustDue, sourceFor: sourceFor, presets: PRESETS };
  if (typeof module !== 'undefined') {
    module.exports = { sourceFor: sourceFor, presets: PRESETS, prayerJustDue: prayerJustDue };
  }
})(typeof window !== 'undefined' ? window : globalThis);
