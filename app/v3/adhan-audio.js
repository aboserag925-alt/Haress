/* صوت الأذان: إعداد فقط، مش مشغّل للاستماع.
   الزائر يختار تسجيل المنشاوي المرفق أو رابطًا يضيفه، والصوت بيشتغل لوحده لحظة دخول وقت
   الصلاة لو الصفحة مفتوحة. ولو المتصفح منع التشغيل التلقائي، يظهر زر «اضغط لتشغيل الأذان».
   وزر «اسمع عينة» لتجربة الصوت عند الاختيار فقط. */
(function (root) {
  'use strict';

  var CHOICE_KEY = 'ahl-athar-adhan-choice';
  var URL_KEY = 'ahl-athar-adhan-url';
  var PLAYED_KEY = 'ahl-athar-adhan-played';
  var PRESETS = { minshawi: { url: '/audio/adhan-minshawi.mp3', label: 'أذان الشيخ محمد صديق المنشاوي' } };
  var PRAYER_NAMES = { fajr: 'الفجر', dhuhr: 'الظهر', asr: 'العصر', maghrib: 'المغرب', isha: 'العشاء' };
  var SALAT = ['fajr', 'dhuhr', 'asr', 'maghrib', 'isha'];
  var SAMPLE_SECONDS = 12;
  var sampleTimer = null;

  function $(id) { return typeof document === 'undefined' ? null : document.getElementById(id); }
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

  function sourceFor(which) {
    if (which === 'custom') return read(URL_KEY) || '';
    return PRESETS.minshawi.url;
  }

  function labelFor(which) {
    return which === 'custom' ? 'التسجيل الذي أضفته' : PRESETS.minshawi.label;
  }

  function audio() { return $('adhanAudio'); }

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
    if (player && source && player.getAttribute('src') !== source) {
      player.src = source;
      player.load();
    }
    if (which === 'minshawi') status('التسجيل المختار: ' + PRESETS.minshawi.label + '، محفوظ مع الموقع.');
  }

  function select(which) {
    write(CHOICE_KEY, which);
    if (which === 'minshawi') write(URL_KEY, PRESETS.minshawi.url);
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
    if (read('ahl-athar-latitude') === null || read('ahl-athar-longitude') === null) return null;
    var lat = Number(read('ahl-athar-latitude'));
    var lon = Number(read('ahl-athar-longitude'));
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

  function stopSample() {
    if (sampleTimer) { clearTimeout(sampleTimer); sampleTimer = null; }
  }

  function startPlayback(source, onStarted, onBlocked) {
    var player = audio();
    if (!player) { if (onBlocked) onBlocked(); return; }
    if (!source) { status('مفيش تسجيل محفوظ. اختار تسجيل الأذان أولًا.', true); return; }
    if (player.getAttribute('src') !== source) { player.src = source; player.load(); }
    var attempt = player.play();
    if (attempt && typeof attempt.then === 'function') {
      attempt.then(function () { if (onStarted) onStarted(); }).catch(function () { if (onBlocked) onBlocked(); });
    } else if (onStarted) onStarted();
  }

  function playSample() {
    stopSample();
    var which = choice();
    var player = audio();
    if (player) player.currentTime = 0;
    startPlayback(sourceFor(which), function () {
      status('عينة من ' + labelFor(which) + ' (تتوقف بعد ' + SAMPLE_SECONDS + ' ثانية).');
      sampleTimer = setTimeout(function () {
        if (player) player.pause();
        status('انتهت العينة. الصوت الكامل بيشتغل لوحده وقت الأذان.');
      }, SAMPLE_SECONDS * 1000);
    }, function () {
      status('تعذر تشغيل العينة. اتأكد من الرابط أو جرّب تسجيل المنشاوي.', true);
    });
  }

  function showPlayNow(entry) {
    var button = $('adhanPlayNow');
    if (!button) return;
    button.textContent = 'اضغط لتشغيل أذان ' + (PRAYER_NAMES[entry.key] || '');
    button.hidden = false;
  }

  function hidePlayNow() {
    var button = $('adhanPlayNow');
    if (button) button.hidden = true;
  }

  function playDue(entry) {
    var marker = playedKey(entry);
    startPlayback(sourceFor(choice()), function () {
      write(PLAYED_KEY, marker);
      hidePlayNow();
      status('أذان ' + (PRAYER_NAMES[entry.key] || '') + ' الآن.');
    }, function () {
      showPlayNow(entry);
      status('حان وقت صلاة ' + (PRAYER_NAMES[entry.key] || '') + '. المتصفح منع التشغيل التلقائي، اضغط الزر لتشغيل الأذان.', false);
    });
  }

  function tick() {
    if (document.visibilityState !== 'visible') return;
    var entry = prayerJustDue(Date.now());
    if (!entry) return;
    if (read(PLAYED_KEY) === playedKey(entry)) return;
    playDue(entry);
  }

  function init() {
    if (!$('adhanAudio') && !$('adhanReciterMinshawi')) return;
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
    var sample = $('adhanSample');
    if (sample) sample.addEventListener('click', playSample);
    var playNow = $('adhanPlayNow');
    if (playNow) playNow.addEventListener('click', function () {
      var entry = prayerJustDue(Date.now());
      if (!entry) { hidePlayNow(); return; }
      playDue(entry);
    });
    var player = audio();
    if (player) {
      player.addEventListener('ended', function () { hidePlayNow(); status('انتهى الأذان.'); });
      player.addEventListener('error', function () { status('تعذر تشغيل تسجيل الأذان. اتأكد من الرابط.', true); });
    }
    paint(choice());
    setInterval(tick, 20000);
  }

  if (typeof document !== 'undefined') {
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init, { once: true });
    else init();
  }
  root.ahlAdhanAudio = { prayerJustDue: prayerJustDue, sourceFor: sourceFor, presets: PRESETS, playSample: playSample };
  if (typeof module !== 'undefined') {
    module.exports = { sourceFor: sourceFor, labelFor: labelFor, presets: PRESETS, prayerJustDue: prayerJustDue };
  }
})(typeof window !== 'undefined' ? window : globalThis);
