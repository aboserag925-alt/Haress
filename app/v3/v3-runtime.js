(function () {
  'use strict';

  var $ = function (id) { return document.getElementById(id); };
  var apiBase = String(window.AHL_API_BASE_URL || '').replace(/\/+$/, '');
  var api = function (path) { return apiBase + path; };
  var reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  var deviceTz = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  var tz = deviceTz;
  var state = { location: null, prayerTimes: null, compass: null, period: 'morning',
    media: [], lectures: [], lectureLoadError: false, libraryLoadError: false, libraryFilters: { query: '', category: 'all', sheikh: 'all', sort: 'newest' }, mediaCategory: 'all', libraryPromise: null, lecturePromise: null, activePlayer: null, archivePromise: null, prayerAudioLoaded: false, turnstileId: null, suggestionTurnstileId: null, signupTurnstileId: null, recoveryTurnstileId: null, turnstilePromise: null,
    installPrompt: null, account: null, recovery: false, syncTimer: null, nextPrayer: null,
    nextPrayerName: '', radioTimer: null, radioMuted: false, locationAuto: false, locationLabel: '', autoLocationPending: false, recordingIndex: null, recordingPromise: null };

  // عدّاد الزيارات الخاص: يُرسل مرة واحدة عند فتح الصفحة وعند فتح عنصر من المكتبة،
  // ولا ينتظر ردًّا ولا يضع أي كوكيز ولا يعطّل الصفحة إن فشل.
  function track(kind, name) {
    try {
      var body = JSON.stringify({ kind: kind, name: String(name || '').slice(0, 120) });
      if (navigator.sendBeacon && navigator.sendBeacon(api('/api/track'), body)) return;
      fetch(api('/api/track'), { method: 'POST', body: body, keepalive: true, credentials: 'omit' }).catch(function () {});
    } catch (e) { /* العدّاد لا يوقف الصفحة أبدًا */ }
  }

  function status(id, message, error) {
    var el = $(id); if (!el) return;
    el.textContent = message; el.classList.toggle('error', !!error);
  }
  function safeStorage() {
    try { return window.localStorage; }
    catch (e) { return null; }
  }
  function readStore(key) {
    var storage = safeStorage();
    if (!storage) return null;
    try { return storage.getItem(key); }
    catch (e) { return null; }
  }
  function store(key, value) {
    var storage = safeStorage();
    if (!storage) return false;
    try { storage.setItem(key, value); return true; }
    catch (e) { status('locationStatus', 'تعذر حفظ الإعدادات على هذا الجهاز.', true); return false; }
  }
  function cairoClock() {
    var parts = new Intl.DateTimeFormat('en-US', { timeZone: 'Africa/Cairo',
      weekday: 'short', hour: 'numeric', minute: 'numeric', second: 'numeric', hour12: false
    }).formatToParts(new Date());
    var p = {}; parts.forEach(function (x) { p[x.type] = x.value; });
    return { day: ['Sun','Mon','Tue','Wed','Thu','Fri','Sat'].indexOf(p.weekday),
      seconds: (Number(p.hour) % 24) * 3600 + Number(p.minute) * 60 + Number(p.second) };
  }

  /* Schedule: V3 owns its semantic timeline and never creates legacy card/tab/button markup. */
  var schedule = [
    ['السبت','شرح صحيح الإمام مسلم','شرح علم مصطلح الحديث'],
    ['الأحد','مناهج البيان في أصول التفسير وقواعد فهم القرآن','قواعد عقائد أهل السنة والجماعة'],
    ['الإثنين','شرح صحيح الإمام مسلم','شرح علم مصطلح الحديث'],
    ['الثلاثاء','شرح العقيدة الواسطية','أصول الفقه'],
    ['الأربعاء','شرح صحيح الإمام مسلم','شرح علم مصطلح الحديث'],
    ['الخميس','عظماء الإسلام','منوعات ومقتطفات وحوارات']
  ];
  var days = ['الأحد','الإثنين','الثلاثاء','الأربعاء','الخميس','الجمعة','السبت'];
  function renderSchedule() {
    var host = $('sched'); if (!host) return;
    host.replaceChildren();
    var today = days[cairoClock().day];
    schedule.forEach(function (row) {
      var section = document.createElement('article');
      section.className = 'v3-timeline-entry' + (row[0] === today ? ' is-today' : '');
      var heading = document.createElement('h3'); heading.textContent = row[0] + (row[0] === today ? ' · اليوم' : '');
      var slots = document.createElement('div'); slots.className = 'v3-timeline-slots';
      [[ '٧:٠٠ مساءً', row[1] ], [ '١٠:٠٠ مساءً', row[2] ]].forEach(function (slot) {
        var line = document.createElement('p');
        var time = document.createElement('time'); time.textContent = slot[0];
        var title = document.createElement('span'); title.textContent = slot[1];
        line.append(time, title); slots.appendChild(line);
      });
      section.append(heading, slots); host.appendChild(section);
    });
    var friday = document.createElement('p'); friday.className = 'v3-friday-note';
    friday.textContent = 'الجمعة · لا دروس'; host.appendChild(friday);
  }
  async function loadLectures() {
    var host = $('lectureItems');
    if (host) host.replaceChildren();
    state.lectureLoadError = false;
    status('lecturesStatus', 'جارٍ تحميل المحاضرات…');
    try {
      state.lectures = await window.HaressLibraryMedia.fetchList(window.fetch.bind(window), api('/api/lectures'));
      renderLibraryFilters();
      applyLibrarySearch();
      loadRecordings();
    } catch (error) {
      state.lectures = []; state.lectureLoadError = true;
      if (host) host.replaceChildren();
      status('lecturesStatus', 'تعذر تحميل المحاضرات الآن. تحقق من الاتصال ثم أعد المحاولة.', true);
      state.lecturePromise = null;
    }
  }


  function updateScheduleClock() {
    var now = cairoClock(), slots = [19 * 3600, 22 * 3600], lessonDays = ['السبت','الأحد','الإثنين','الثلاثاء','الأربعاء','الخميس'];
    for (var offset = 0; offset < 8; offset++) {
      var day = (now.day + offset) % 7; if (day === 5) continue;
      for (var i = 0; i < slots.length; i++) {
        var delta = offset * 86400 + slots[i] - now.seconds;
        if (delta <= 0) continue;
        var row = schedule[lessonDays.indexOf(days[day])];
        if ($('nx')) $('nx').textContent = days[day] + ' · ' + (i ? '١٠:٠٠' : '٧:٠٠') + ' مساءً: ' + row[i + 1];
        if ($('nextLessonTitle')) $('nextLessonTitle').textContent = row[i + 1];
        if ($('cd')) $('cd').textContent = [Math.floor(delta / 3600), Math.floor(delta % 3600 / 60), delta % 60]
          .map(function (n) { return String(n).padStart(2, '0'); }).join(':');
        return;
      }
    }
  }

  function loadPrayerAudio() {
    var audio = $('adhanAudio');
    if (!audio || state.prayerAudioLoaded) return;
    var source = readStore('ahl-athar-adhan-url');
    /* الصوت ما بقاش مشغّلًا ظاهرًا: بيشغّله adhan-audio.js وقت الأذان فقط. */
    if (source) { audio.src = source; audio.load(); state.prayerAudioLoaded = true; }
  }

  /* A request that never answers must not leave the section loading forever: every step of the
     archive load gets a deadline, and a timeout ends in the same message a real failure shows. */
  var ASSET_DEADLINE_MS = 8000;
  function withDeadline(promise, ms) {
    return new Promise(function (resolve, reject) {
      var timer = setTimeout(function () { reject(new Error('asset deadline')); }, ms);
      promise.then(function (value) { clearTimeout(timer); resolve(value); },
        function (error) { clearTimeout(timer); reject(error); });
    });
  }
  function loadArchiveAssets() {
    if (state.archivePromise) return state.archivePromise;
    state.archivePromise = (async function () {
      var css = document.createElement('link'); css.rel = 'stylesheet'; css.href = '/v3/archive/archive.css?v=20261128';
      await withDeadline(new Promise(function (resolve) { css.onload = resolve; css.onerror = resolve; document.head.appendChild(css); }), ASSET_DEADLINE_MS);
      var files = ['/v3/archive/youtube.js?v=20261128','/v3/archive/source-links.js?v=20261128',
        '/v3/archive/video-live/model.js?v=20261128','/v3/archive/video-live/player.js?v=20261128',
        '/v3/archive/v3-archive.js?v=20261212-truth1','/v3/archive/archive-init.js?v=20261128'];
      for (var i = 0; i < files.length; i++) {
        await withDeadline(new Promise(function (resolve, reject) {
          var script = document.createElement('script'); script.src = files[i]; script.async = false;
          script.onload = resolve; script.onerror = function () { reject(new Error('archive asset failed')); };
          document.head.appendChild(script);
        }), ASSET_DEADLINE_MS);
      }
      // Scripts that load but leave no module behind would otherwise sit on the loading text.
      if (!window.HaressV3Archive || typeof window.HaressV3Archive.load !== 'function') throw new Error('archive module missing');
      var loaded = await window.HaressV3Archive.load();
      // The data request can fail on its own; forget the promise so opening the section retries.
      if (loaded === false) state.archivePromise = null;
    })().catch(function () {
      status('archiveStatus','تعذر تحميل الأقسام الآن. حاول فتح القسم مرة أخرى.',true);
      state.archivePromise = null;
    });
    return state.archivePromise;
  }
  function navigate(id) {
    var ids = ['sched','prayers','qibla','adhkar','media','archive','q','answered','about','account','members','suggestions','sponsors','mybooks','subscribe','greats','tgaudio'];
    // صفحة الدرس عرض مثل بقية العروض: تُفتح من مسارها وتُغلق حين يُفتح غيره.
    var views = ids.concat(['lesson']);
    if (views.indexOf(id) < 0) return;
    views.forEach(function (key) { var el = $(key); if (el) el.hidden = key !== id; });
    var scheduleView = id === 'sched';
    var dailyHome = $('dailyHome');
    if (dailyHome) dailyHome.hidden = !scheduleView;
    document.querySelectorAll('.v4-mobile-nav a, .v4-mobile-nav button').forEach(function (item) {
      var key = item.getAttribute('data-v3-target');
      var current = key ? key !== 'sched' && key === id : scheduleView;
      if (current) item.setAttribute('aria-current','page');
      else item.removeAttribute('aria-current');
    });
    // شريط التنقل العلوي يلوّن القسم المفتوح فقط، لا أول زر دائمًا.
    document.querySelectorAll('.primary-links button[data-v3-target]').forEach(function (button) {
      if (button.getAttribute('data-v3-target') === id) button.setAttribute('aria-current','page');
      else button.removeAttribute('aria-current');
    });
    document.querySelectorAll('.side-nav .nav-item[data-v3-target]').forEach(function (button) {
      var active = button.getAttribute('data-v3-target') === id;
      button.classList.toggle('is-active', active); button.setAttribute('aria-pressed', String(active));
      if (button.closest('.v4-mobile-nav')) { if (active) button.setAttribute('aria-current', 'page'); else button.removeAttribute('aria-current'); }
    });
    var heading = document.querySelector('.section-heading'), next = document.querySelector('.next');
    var managed = $('managedLectures');
    if (managed) managed.hidden = !scheduleView || !managed.childElementCount;
    if (heading) heading.hidden = !scheduleView;
    if (next) next.hidden = !scheduleView;
    var target = $(id);
    if (id === 'media' && location.hash === '#booksHeading' && /^\/v3\/library\/?$/.test(location.pathname)) {
      target = $('booksHeading') || target;
    }
    if (target) {
      target.setAttribute('tabindex','-1');
      target.scrollIntoView({ behavior: reduced ? 'auto' : 'smooth', block: 'start' });
      target.focus({ preventScroll: true });
    }
    if (id === 'media') { loadLectures(); loadLibrary(); }
    if (id === 'prayers') loadPrayerAudio();
    if (id === 'archive') loadArchiveAssets();
    if (id === 'answered' && window.HaressAnswered) window.HaressAnswered.open();
    if (id === 'account' && typeof startAuth === 'function') startAuth();
    if (id === 'members') { if (typeof startAuth === 'function') startAuth(); if (window.HaressMembers) window.HaressMembers.open(); }
    if (id === 'adhkar') renderAdhkar();
    if (id === 'qibla') updateQibla();
  }
  window.addEventListener('haress-v3:navigate', function (event) { navigate(event.detail); });

  /* إذاعة القرآن الكريم: زر واحد في الشريط العلوي، يشغّل البث ويوقفه.
     البث يمرّ عبر العامل (/api/quran-radio) لأن المصدر يبثّ على HTTP فقط،
     والمتصفح يمنع وسيطًا غير مشفّر داخل صفحة مشفّرة. */
  var QURAN_RADIO_STREAM = '/api/quran-radio';
  function initRadio() {
    var button = $('quranRadioButton'), audio = $('quranRadioAudio'), glyph = $('quranRadioGlyph');
    if (!button || !audio) return;
    function say(message) { status('quranRadioStatus', message); }
    function paint(on) {
      button.setAttribute('aria-pressed', String(on));
      button.setAttribute('aria-label', (on ? 'إيقاف' : 'تشغيل') + ' إذاعة القرآن الكريم من القاهرة');
      if (glyph) glyph.textContent = on ? '❙❙' : '◖';
    }
    function stop() {
      audio.pause();
      audio.removeAttribute('src');
      try { audio.load(); } catch (e) {}
      paint(false);
    }
    button.addEventListener('click', function () {
      if (!audio.paused) { stop(); say('أُوقفت الإذاعة.'); return; }
      if (!audio.getAttribute('src')) audio.src = QURAN_RADIO_STREAM;
      var attempt = audio.play();
      if (attempt && attempt.then) {
        attempt.then(function () { paint(true); say('تعمل إذاعة القرآن الكريم من القاهرة.'); })
          .catch(function () { paint(false); say('لم يبدأ البث. اضغط الزر مرة أخرى.'); });
      } else { paint(true); }
    });
    audio.addEventListener('playing', function () { paint(true); });
    audio.addEventListener('error', function () {
      if (!audio.getAttribute('src')) return; /* إيقاف متعمّد، لا خطأ */
      stop(); say('تعذّر تشغيل الإذاعة الآن. جرّب بعد قليل.');
    });
    paint(false);
  }

  /* Prayer calculations and Qibla use the existing pinned Adhan browser bundle. */
  var prayerNames = { fajr:'الفجر', sunrise:'الشروق', dhuhr:'الظهر', asr:'العصر', maghrib:'المغرب', isha:'العشاء' };
  var prayerKeys = Object.keys(prayerNames), salatKeys = ['fajr','dhuhr','asr','maghrib','isha'];
  function loadLocation() {
    try {
      var savedLat = readStore('ahl-athar-latitude'), savedLon = readStore('ahl-athar-longitude');
      var lat = Number(savedLat), lon = Number(savedLon);
      if (savedLat !== null && savedLon !== null &&
          Number.isFinite(lat) && Math.abs(lat) <= 90 && Number.isFinite(lon) && Math.abs(lon) <= 180) return { latitude:lat, longitude:lon };
    } catch (e) {}
    return null;
  }
  /*
   * المكان التلقائي: العامل بيقرأ مكان الزائر التقريبي من شبكة Cloudflare
   * (/api/visitor-location)، فالمواقيت بتظهر من غير ما الزائر يسمح بتحديد الموقع.
   * اختيار الزائر اليدوي بيتغلب على التلقائي وبيتخزن على جهازه، والقاهرة هي
   * الافتراضي لو مفيش مكان متاح أصلًا.
   */
  var LOCATION_SOURCE_KEY = 'ahl-athar-location-source';
  var CAIRO_FALLBACK = { latitude:30.0444, longitude:31.2357, timezone:'Africa/Cairo', label:'القاهرة', automatic:true, resolved:false };
  function locationSource() {
    var saved = readStore(LOCATION_SOURCE_KEY);
    if (saved === 'manual' || saved === 'auto') return saved;
    // إحداثيات محفوظة من قبل الميزة دي كانت اختيارًا يدويًا، فبتفضل كما هي.
    return loadLocation() ? 'manual' : 'auto';
  }
  function markManualLocation() { store(LOCATION_SOURCE_KEY, 'manual'); }
  /*
   * اختيار المدينة/المحافظة من قائمة جاهزة (محافظات مصر ومدن بره مصر).
   * الاختيار ده بيتحفظ زي الموقع اليدوي بالظبط: إحداثيات على جهاز الزائر، ويغلب
   * المكان التلقائي اللي جاي من شبكة الاستضافة، وبيسجّل اسم المكان عشان يظهر
   * في سطر الحالة. القائمة نفسها في /v3/prayer-places.js.
   */
  var LOCATION_PLACE_KEY = 'ahl-athar-location-place';
  function prayerPlaces() {
    var places = window.HaressPrayerPlaces;
    return places && typeof places.byId === 'function' ? places : null;
  }
  function placeLabel(place) {
    var places = prayerPlaces();
    if (places && typeof places.labelOf === 'function') return places.labelOf(place);
    return place && place.name ? place.name : '';
  }
  /* القائمة بتتبني من نفس المصدر اللي بيتحسب منه المكان، فمفيش نسخة تانية من الأسماء. */
  function fillCityChoices() {
    var select = $('cityChoice'); if (!select) return;
    var places = prayerPlaces();
    if (!places) {
      var field = select.closest ? select.closest('.field') : null;
      if (field) field.hidden = true;
      return;
    }
    function addGroup(title, list) {
      if (!list || !list.length) return;
      var group = document.createElement('optgroup');
      group.label = title;
      list.forEach(function (place) {
        var option = document.createElement('option');
        option.value = place.id; option.textContent = placeLabel(place);
        group.appendChild(option);
      });
      select.appendChild(group);
    }
    addGroup('محافظات مصر', places.EGYPT);
    addGroup('مدن خارج مصر', places.WORLD);
  }
  function resetCityChoice() {
    clearStore(LOCATION_PLACE_KEY);
    if ($('cityChoice')) $('cityChoice').value = '';
  }
  function clearStore(key) {
    var storage = safeStorage(); if (!storage) return;
    try { storage.removeItem(key); } catch (e) {}
  }
  function setTimezone(zone) {
    if (typeof zone !== 'string' || !zone.trim()) return false;
    var next = zone.trim();
    try { new Intl.DateTimeFormat('en-US',{timeZone:next}); } catch (e) { return false; }
    tz = next; return true;
  }
  function normalizeAutoLocation(payload) {
    var module = window.HaressVisitorLocation;
    if (module && typeof module.normalize === 'function') return module.normalize(payload);
    return CAIRO_FALLBACK;
  }
  function fetchAutoLocation() {
    if (typeof fetch !== 'function') return Promise.resolve(CAIRO_FALLBACK);
    return fetch(api('/api/visitor-location'), { credentials:'omit', cache:'no-store', headers:{Accept:'application/json'} })
      .then(function (response) { if (!response.ok) throw new Error('status ' + response.status); return response.json(); })
      .then(normalizeAutoLocation)
      .catch(function () { return CAIRO_FALLBACK; });
  }
  function applyAutoLocation(place) {
    if (!place || locationSource() === 'manual') return;
    state.location = { latitude:place.latitude, longitude:place.longitude };
    state.locationAuto = true;
    state.locationLabel = place.resolved ? (place.label || '') : '';
    if (place.timezone) setTimezone(place.timezone);
    if ($('latitude')) $('latitude').value = state.location.latitude.toFixed(6);
    if ($('longitude')) $('longitude').value = state.location.longitude.toFixed(6);
    updateLocationStatus(place.resolved ? 'الموقع التلقائي' : 'تعذر تحديد مكانك تلقائيًا؛ المواقيت على القاهرة');
    updatePrayerTimes(); updateQibla();
  }
  function detectAutoLocation() {
    if (state.autoLocationPending) return;
    state.autoLocationPending = true;
    updateLocationStatus();
    fetchAutoLocation().then(function (place) { state.autoLocationPending = false; applyAutoLocation(place); });
  }
  function useAutoLocation() {
    store(LOCATION_SOURCE_KEY, 'auto');
    clearStore('ahl-athar-latitude'); clearStore('ahl-athar-longitude');
    resetCityChoice();
    state.location = null; state.locationAuto = false; state.locationLabel = '';
    setTimezone(deviceTz);
    if ($('latitude')) $('latitude').value = ''; if ($('longitude')) $('longitude').value = '';
    updatePrayerTimes(); updateQibla();
    detectAutoLocation();
  }
  function methodName() {
    var saved = $('calcMethod').value;
    if (saved !== 'auto') return saved;
    if (tz === 'Africa/Cairo') return 'egypt';
    if (/^Asia\/(Riyadh|Makkah|Kuwait|Qatar|Bahrain)$/.test(tz)) return 'umm';
    return 'mwl';
  }
  function prayerParams() {
    var a = window.adhan, methods = { egypt:a.CalculationMethod.Egyptian, umm:a.CalculationMethod.UmmAlQura, mwl:a.CalculationMethod.MuslimWorldLeague };
    var params = (methods[methodName()] || methods.mwl)();
    params.madhab = $('asrMadhab').value === 'hanafi' ? a.Madhab.Hanafi : a.Madhab.Shafi;
    return params;
  }
  function updateLocationStatus(message) {
    if (!state.location) {
      status('locationStatus','جارٍ تحديد مكانك تلقائيًا… ويمكنك إدخال الموقع يدويًا من الإعدادات.');
      return;
    }
    status('locationStatus', (message || 'الموقع محفوظ محليًا') + ' · ' +
      (state.locationLabel ? state.locationLabel + ' · ' : '') +
      state.location.latitude.toFixed(4) + ', ' + state.location.longitude.toFixed(4));
  }
  function computePrayerTimes(date) {
    return new window.adhan.PrayerTimes(new window.adhan.Coordinates(state.location.latitude, state.location.longitude), date, prayerParams());
  }
  var prayerTimeFormats = {};
  function prayerTimeFormat(zone) {
    if (!prayerTimeFormats[zone]) prayerTimeFormats[zone] = new Intl.DateTimeFormat('ar-EG',{hour:'numeric',minute:'2-digit',timeZone:zone});
    return prayerTimeFormats[zone];
  }
  function formatPrayerTime(date) {
    return prayerTimeFormat(tz).format(date);
  }
  var prayerDay = 0;
  function setPrayerDay(day) {
    prayerDay = day;
    $('prayerToday').setAttribute('aria-pressed', String(day === 0));
    $('prayerTomorrow').setAttribute('aria-pressed', String(day === 1));
    updatePrayerTimes();
  }
  function updatePrayerTimes() {
    var nextCard = $('prayerNextCard'), days = $('prayerDays'), table = $('prayerList');
    var details = $('dailyPrayerDetails'), hint = $('dailyPrayerHint');
    var timezoneLabel = $('timezoneLabel');
    if (timezoneLabel && timezoneLabel.textContent !== tz) timezoneLabel.textContent = tz;
    if (!state.location || !window.adhan) {
      state.nextPrayer = null;
      if (days) days.hidden = true;
      if (table) table.hidden = true;
      if (nextCard) nextCard.hidden = true;
      if (details) details.hidden = true;
      if (hint) {
        hint.hidden = false;
        hint.textContent = state.location ? 'تعذر تحميل المواقيت حاليًا.' : 'اضبط موقعك في صفحة المواقيت لعرض الصلاة التالية.';
      }
      status('prayerDate','حدد موقعك لحساب المواقيت.');
      return;
    }
    try {
      var now = new Date(), times = computePrayerTimes(now);
      var date = new Date(now);
      date.setDate(date.getDate()+prayerDay);
      var shownTimes = prayerDay ? computePrayerTimes(date) : times;
      var dateLabel = new Intl.DateTimeFormat('ar-EG',{dateStyle:'full',timeZone:tz}).format(date) + ' · ' + tz;
      var dateOutput = $('prayerDate');
      if (dateOutput.textContent !== dateLabel) dateOutput.textContent = dateLabel;
      prayerKeys.forEach(function (key) {
        var prayer = window.adhan.Prayer[key.charAt(0).toUpperCase()+key.slice(1)];
        var time = times.timeForPrayer(prayer);
        var shownTime = prayerDay ? shownTimes.timeForPrayer(prayer) : time;
        var output = $('time-'+key);
        if (output) {
          output.textContent = shownTime ? formatPrayerTime(shownTime) : 'غير متاح';
          if (shownTime) output.dateTime = shownTime.toISOString();
          else output.removeAttribute('datetime');
        }
        var cell = $('prayer-'+key);
        if (cell) {
          cell.classList.remove('next-prayer');
          cell.removeAttribute('aria-current');
        }
        var dailyCell = $('dailyPrayer-'+key);
        if (dailyCell) {
          dailyCell.removeAttribute('aria-current');
          var dailyTime = dailyCell.querySelector('time');
          dailyTime.textContent = time ? formatPrayerTime(time) : '—';
          if (time) dailyTime.dateTime = time.toISOString();
          else dailyTime.removeAttribute('datetime');
        }
      });
      state.nextPrayer = null;
      salatKeys.some(function (key) {
        var candidate = times.timeForPrayer(window.adhan.Prayer[key.charAt(0).toUpperCase()+key.slice(1)]);
        if (candidate && candidate > now) {
          state.nextPrayer = candidate; state.nextPrayerName = prayerNames[key];
          if (!prayerDay) {
            var current = $('prayer-'+key);
            if (current) {
              current.classList.add('next-prayer');
              current.setAttribute('aria-current','true');
            }
          }
          var dailyCell = $('dailyPrayer-'+key);
          if (dailyCell) dailyCell.setAttribute('aria-current','true');
          return true;
        }
        return false;
      });
      if (!state.nextPrayer) {
        var tomorrow = new Date(now);
        tomorrow.setDate(tomorrow.getDate()+1);
        state.nextPrayer = (prayerDay ? shownTimes : computePrayerTimes(tomorrow)).fajr;
        state.nextPrayerName = 'الفجر';
      }
      if (days) days.hidden = false;
      if (table) table.hidden = false;
      if (nextCard) nextCard.hidden = !state.nextPrayer;
      if (details && hint) {
        details.hidden = !state.nextPrayer;
        hint.hidden = Boolean(state.nextPrayer);
        if (state.nextPrayer) {
          $('dailyPrayerName').textContent = state.nextPrayerName;
          var nextTime = $('dailyPrayerNextTime');
          nextTime.textContent = formatPrayerTime(state.nextPrayer);
          nextTime.dateTime = state.nextPrayer.toISOString();
        } else hint.textContent = 'المواقيت غير متاحة حاليًا.';
      }
      updatePrayerCountdown();
    } catch (e) {
      state.nextPrayer = null;
      if (days) days.hidden = true;
      if (table) table.hidden = true;
      if (nextCard) nextCard.hidden = true;
      status('prayerDate','تعذر حساب المواقيت.');
      if (details) details.hidden = true;
      if (hint) { hint.hidden = false; hint.textContent = 'تعذر حساب المواقيت. راجع إعدادات الموقع وطريقة الحساب.'; }
      status('locationStatus','تعذر حساب المواقيت. تحقق من الإحداثيات وطريقة الحساب.',true);
    }
  }
  function updatePrayerCountdown() {
    if (!state.nextPrayer) return;
    var remaining = Math.max(0,Math.floor((state.nextPrayer-Date.now())/60000));
    var duration = arDigits(Math.floor(remaining/60)+':'+String(remaining%60).padStart(2,'0'));
    var text = 'متبقّي '+duration+' (ساعة:دقيقة)';
    var next = $('nextPrayerLabel');
    var nextText = state.nextPrayerName+' · '+formatPrayerTime(state.nextPrayer)+' · '+text;
    if (next && next.textContent !== nextText) next.textContent = nextText;
    var daily = $('dailyPrayerCountdown');
    if (daily && daily.textContent !== text) daily.textContent = text;
  }
  function saveLocation() {
    var lat = $('latitude').valueAsNumber, lon = $('longitude').valueAsNumber;
    if (!Number.isFinite(lat) || Math.abs(lat)>90 || !Number.isFinite(lon) || Math.abs(lon)>180) {
      status('locationStatus','أدخل خط عرض بين -90 و90 وخط طول بين -180 و180.',true); return;
    }
    if (!store('ahl-athar-latitude',String(lat)) || !store('ahl-athar-longitude',String(lon))) return;
    markManualLocation();
    resetCityChoice();
    setTimezone(deviceTz);
    state.location = { latitude:lat, longitude:lon }; state.locationAuto=false; state.locationLabel='';
    updateLocationStatus('تم حفظ الموقع'); updatePrayerTimes(); updateQibla();
  }
  /* اختيار المدينة من القائمة: نفس أثر الموقع اليدوي، ومعاه اسم المكان ومنطقته الزمنية. */
  function chooseCity(id) {
    var places = prayerPlaces(), place = places && places.byId(id);
    if (!place) return;
    if (!store('ahl-athar-latitude',String(place.latitude)) || !store('ahl-athar-longitude',String(place.longitude))) return;
    markManualLocation(); store(LOCATION_PLACE_KEY, place.id);
    setTimezone(place.timezone || deviceTz);
    state.location = { latitude:place.latitude, longitude:place.longitude };
    state.locationAuto = false; state.locationLabel = placeLabel(place);
    if ($('latitude')) $('latitude').value = place.latitude;
    if ($('longitude')) $('longitude').value = place.longitude;
    updateLocationStatus('تم اختيار المدينة'); updatePrayerTimes(); updateQibla();
  }
  function locate() {
    if (!navigator.geolocation) { status('locationStatus','تحديد الموقع غير متاح. أدخل الإحداثيات يدويًا.',true); return; }
    status('locationStatus','بانتظار إذنك لتحديد الموقع…');
    navigator.geolocation.getCurrentPosition(function (position) {
      state.location = { latitude:position.coords.latitude, longitude:position.coords.longitude };
      $('latitude').value = state.location.latitude.toFixed(6); $('longitude').value = state.location.longitude.toFixed(6);
      store('ahl-athar-latitude',String(state.location.latitude)); store('ahl-athar-longitude',String(state.location.longitude));
      markManualLocation(); resetCityChoice(); setTimezone(deviceTz); state.locationAuto=false; state.locationLabel='';
      updateLocationStatus('تم تحديد الموقع بإذنك'); updatePrayerTimes(); updateQibla();
    }, function (error) {
      status('locationStatus',({1:'لم يُسمح بالوصول إلى الموقع. أدخل الإحداثيات يدويًا.',2:'تعذر تحديد الموقع الآن.',3:'انتهت مهلة تحديد الموقع.'})[error.code] || 'تعذر تحديد الموقع.',true);
    },{enableHighAccuracy:false,timeout:15000,maximumAge:60000});
  }
  function updateQibla() {
    if (!state.location || !window.adhan) { $('qiblaBearing').textContent='—°'; status('compassStatus','حدد موقعك من قسم الصلاة أولًا.'); return; }
    var bearing = window.adhan.Qibla(new window.adhan.Coordinates(state.location.latitude,state.location.longitude));
    $('qiblaBearing').textContent = Math.round(bearing)+'°';
    $('compassArrow').style.transform = 'rotate('+(bearing-(state.compass || 0))+'deg)';
    status('compassStatus',state.compass === null ? 'الاتجاه محسوب من الشمال. شغّل البوصلة لتحريك المؤشر.' : 'اتجاه القبلة بالنسبة إلى اتجاه الجهاز.');
  }
  function startCompass() {
    if (!window.DeviceOrientationEvent) { status('compassStatus','مستشعر البوصلة غير متاح. استخدم زاوية القبلة الظاهرة.',true); return; }
    var request = window.DeviceOrientationEvent.requestPermission;
    (typeof request === 'function' ? request.call(window.DeviceOrientationEvent) : Promise.resolve('granted'))
      .then(function (permission) {
        if (permission !== 'granted') throw new Error('permission');
        function orientation(event) {
          var heading = Number.isFinite(event.webkitCompassHeading) ? event.webkitCompassHeading :
            event.absolute && Number.isFinite(event.alpha) ? (360-event.alpha)%360 : null;
          if (heading !== null) { state.compass = heading; updateQibla(); }
        }
        window.addEventListener('deviceorientation',orientation);
        if ('ondeviceorientationabsolute' in window) window.addEventListener('deviceorientationabsolute',orientation);
        status('compassStatus','حرّك الهاتف ببطء لمعايرة البوصلة.');
      }).catch(function () { status('compassStatus','تعذر تشغيل مستشعر الاتجاه أو لم يُسمح به.',true); });
  }

  /* Daily adhkar: the counts are device-local; only the prayer-time settings sync. */
  var adhkar = {
    morning:[
      {id:'kursi',text:'آية الكرسي — الله لا إله إلا هو الحي القيوم، تُقرأ كاملة.',count:1,ref:'البقرة: 255'},
      {id:'muawwidhat',text:'سورة الإخلاص وسورتا الفلق والناس.',count:3,ref:'كل سورة ثلاث مرات'},
      {id:'asbahna',text:'أصبحنا وأصبح الملك لله، والحمد لله، لا إله إلا الله وحده لا شريك له، له الملك وله الحمد، وهو على كل شيء قدير.',count:1,ref:'ذكر الصباح'},
      {id:'raditu',text:'رضيت بالله ربًا، وبالإسلام دينًا، وبمحمد ﷺ نبيًا.',count:3,ref:'ثلاث مرات'},
      {id:'bismillah',text:'بسم الله الذي لا يضر مع اسمه شيء في الأرض ولا في السماء وهو السميع العليم.',count:3,ref:'ثلاث مرات'},
      {id:'subhanallah',text:'سبحان الله وبحمده.',count:100,ref:'مئة مرة'}
    ],
    evening:[
      {id:'kursi',text:'آية الكرسي — الله لا إله إلا هو الحي القيوم، تُقرأ كاملة.',count:1,ref:'البقرة: 255'},
      {id:'muawwidhat',text:'سورة الإخلاص وسورتا الفلق والناس.',count:3,ref:'كل سورة ثلاث مرات'},
      {id:'amsayna',text:'أمسينا وأمسى الملك لله، والحمد لله، لا إله إلا الله وحده لا شريك له، له الملك وله الحمد، وهو على كل شيء قدير.',count:1,ref:'ذكر المساء'},
      {id:'raditu',text:'رضيت بالله ربًا، وبالإسلام دينًا، وبمحمد ﷺ نبيًا.',count:3,ref:'ثلاث مرات'},
      {id:'bismillah',text:'بسم الله الذي لا يضر مع اسمه شيء في الأرض ولا في السماء وهو السميع العليم.',count:3,ref:'ثلاث مرات'},
      {id:'subhanallah',text:'سبحان الله وبحمده.',count:100,ref:'مئة مرة'}
    ]
  };
  function dateKey(date) { return date.getFullYear()+'-'+String(date.getMonth()+1).padStart(2,'0')+'-'+String(date.getDate()).padStart(2,'0'); }
  function renderAdhkar() {
    var host = $('adhkarList'); if (!host) return; host.replaceChildren();
    adhkar[state.period].forEach(function (entry) {
      var key = 'ahl-athar-dhikr-'+dateKey(new Date())+'-'+state.period+'-'+entry.id, count = 0;
      try { count = Math.min(entry.count,Number(readStore(key))||0); } catch (e) {}
      var article = document.createElement('article'); article.className = 'v3-dhikr-entry';
      var text = document.createElement('p'); text.textContent = entry.text;
      var footer = document.createElement('div'); footer.className = 'v3-dhikr-footer';
      var ref = document.createElement('span'); ref.textContent = entry.ref;
      var button = document.createElement('button'); button.type = 'button'; button.className = 'v3-counter';
      function paint() { button.textContent = count+' / '+entry.count; button.disabled = count>=entry.count; button.setAttribute('aria-label','تسجيل الذكر '+count+' من '+entry.count); }
      button.addEventListener('click',function () { count=Math.min(entry.count,count+1); if(store(key,String(count))) { paint(); } });
      paint(); footer.append(ref,button); article.append(text,footer); host.appendChild(article);
    });
  }
  function selectPeriod(period) {
    state.period = period;
    [['morningBtn','morning'],['eveningBtn','evening']].forEach(function (pair) {
      var active = pair[1]===period; $(pair[0]).classList.toggle('on',active); $(pair[0]).setAttribute('aria-pressed',String(active));
    });
    renderAdhkar();
  }

  function currentLibraryFilters() {
    return {
      query: $('librarySearch') ? $('librarySearch').value : '',
      category: $('libraryCategoryFilter') ? $('libraryCategoryFilter').value : 'all',
      sheikh: $('librarySheikhFilter') ? $('librarySheikhFilter').value : 'all',
      sort: $('librarySort') ? $('librarySort').value : 'newest'
    };
  }
  function renderLibraryFilters() {
    var categorySelect = $('libraryCategoryFilter');
    var sheikhSelect = $('librarySheikhFilter');
    if (!categorySelect || !sheikhSelect || !window.HaressLibraryMedia) return;
    var all = state.lectures.concat(state.media);
    var categories = window.HaressLibraryMedia.unique(all.map(function (item) { return item.category; }).concat(['books']));
    var sheikhs = window.HaressLibraryMedia.unique(all.map(function (item) { return item.sheikh || item.lecturer || item.author; }));
    var selectedCategory = categorySelect.value || 'all';
    var selectedSheikh = sheikhSelect.value || 'all';
    categorySelect.replaceChildren();
    var allCategory = document.createElement('option'); allCategory.value = 'all'; allCategory.textContent = 'الكل'; categorySelect.appendChild(allCategory);
    categories.forEach(function (value) {
      var item = all.find(function (candidate) { return candidate.category === value; });
      var option = document.createElement('option'); option.value = value;
      option.textContent = item && item.categoryName ? item.categoryName : (value === 'books' ? 'كتب PDF' : value);
      categorySelect.appendChild(option);
    });
    sheikhSelect.replaceChildren();
    var allSheikhs = document.createElement('option'); allSheikhs.value = 'all'; allSheikhs.textContent = 'كل الشيوخ'; sheikhSelect.appendChild(allSheikhs);
    sheikhs.forEach(function (value) { var option = document.createElement('option'); option.value = value; option.textContent = value; sheikhSelect.appendChild(option); });
    categorySelect.value = categories.indexOf(selectedCategory) >= 0 ? selectedCategory : 'all';
    sheikhSelect.value = sheikhs.indexOf(selectedSheikh) >= 0 ? selectedSheikh : 'all';
    if ($('librarySearchClear')) $('librarySearchClear').disabled = !currentLibraryFilters().query;
    if (typeof window.HaressBooksRender === 'function') window.HaressBooksRender(currentLibraryFilters());
  }
  /* بحث المكتبة: مدخل واحد يصفّي كل الأقسام معًا — المحاضرات والمواد وكتب PDF والكتب النصية ورف يوتيوب.
     التطبيع والترتيب في محرّك واحد (library-search.js)، والرسم هنا بعد مهلة قصيرة حتى لا يتجمد الهاتف.
     لا شيء هنا يخرج إلى الخادم: البيانات محمّلة في الصفحة أصلًا، فالبحث فوري وبلا تكلفة. */
  var librarySearchTimer = null;
  var LIBRARY_SECTIONS = [
    { host: 'lectureItems', card: '.v3-library-entry', label: 'محاضرات' },
    { host: 'mediaItems', card: '.v3-library-entry', label: 'مواد' },
    { host: 'bookItems', card: '.v3-library-entry', label: 'كتب PDF' },
    { host: 'textBookItems', card: '.v3-library-entry', label: 'كتب نصية' },
    { host: 'documentItems', card: '.doc-card', label: 'وثائق' },
    { host: 'ytItems', card: '.yt-card', label: 'فيديو' }
  ];
  function librarySearchQuery() { return String(currentLibraryFilters().query || '').trim(); }
  function librarySectionCounts() {
    var counts = [];
    LIBRARY_SECTIONS.forEach(function (entry) {
      var host = $(entry.host); if (!host) return;
      var found = entry.host === 'mediaItems' ? Number(host.dataset.matches || 0) : host.querySelectorAll(entry.card).length;
      if (found) counts.push({ label: entry.label, count: found });
    });
    return counts;
  }
  function renderLibrarySearchSummary() {
    var summary = $('librarySearchSummary'); if (!summary) return;
    var query = librarySearchQuery();
    if (!query) { summary.hidden = true; summary.textContent = ''; return; }
    var parts = librarySectionCounts();
    var total = parts.reduce(function (sum, part) { return sum + part.count; }, 0);
    summary.hidden = false;
    if (!total) { summary.textContent = 'لا نتائج لـ«' + query + '» في المكتبة.'; return; }
    summary.textContent = 'نتائج «' + query + '»: ' + arDigits(total) + ' في ' + arDigits(parts.length) +
      (parts.length === 1 ? ' قسم' : ' أقسام') + ' · ' +
      parts.map(function (part) { return part.label + ' ' + arDigits(part.count); }).join(' · ');
  }
  /* إبراز الكلمات المطابقة داخل العناوين وسطور البيانات، من غير المساس بالروابط داخلها. */
  function highlightLibrarySection(host, query) {
    var shared = window.HaressLibrarySearch;
    if (!host || !shared || !query) return;
    Array.prototype.forEach.call(host.querySelectorAll('h3, h4, .yt-title'), function (node) {
      var walker = document.createTreeWalker(node, NodeFilter.SHOW_TEXT, null);
      var texts = [];
      while (walker.nextNode()) texts.push(walker.currentNode);
      texts.forEach(function (textNode) {
        if (!textNode.nodeValue) return;
        if (textNode.parentNode && textNode.parentNode.nodeName === 'MARK') return;
        var parts = shared.segments(textNode.nodeValue, query);
        if (!parts.some(function (part) { return part.hit; })) return;
        var fragment = document.createDocumentFragment();
        parts.forEach(function (part) {
          if (!part.hit) { fragment.appendChild(document.createTextNode(part.text)); return; }
          var mark = document.createElement('mark'); mark.className = 'library-hit'; mark.textContent = part.text; fragment.appendChild(mark);
        });
        if (textNode.parentNode) textNode.parentNode.replaceChild(fragment, textNode);
      });
    });
  }
  function refreshLibrarySearchView() {
    var query = librarySearchQuery();
    if (!query) { renderLibrarySearchSummary(); return; }
    LIBRARY_SECTIONS.forEach(function (entry) { highlightLibrarySection($(entry.host), query); });
    renderLibrarySearchSummary();
  }
  function applyLibrarySearch() {
    renderLectures();
    renderLibrary();
    if (typeof window.HaressBooksRender === 'function') window.HaressBooksRender(currentLibraryFilters());
    if (typeof window.HaressTextBooksApply === 'function') window.HaressTextBooksApply(currentLibraryFilters());
    if (typeof window.HaressYoutubeApply === 'function') window.HaressYoutubeApply(currentLibraryFilters().query);
    if (typeof window.HaressDocumentsApply === 'function') window.HaressDocumentsApply(currentLibraryFilters().query);
    refreshLibrarySearchView();
  }
  function scheduleLibrarySearch() {
    if (librarySearchTimer) clearTimeout(librarySearchTimer);
    librarySearchTimer = setTimeout(function () { librarySearchTimer = null; applyLibrarySearch(); }, 140);
  }
  /* البحث يُحفظ في الرابط (?q=) فيصلح للمشاركة وللرجوع إليه بعد إعادة التحميل. */
  function syncLibrarySearchUrl() {
    try {
      var url = new URL(window.location.href);
      var query = librarySearchQuery();
      if (query) url.searchParams.set('q', query); else url.searchParams.delete('q');
      window.history.replaceState(window.history.state, '', url.pathname + url.search + url.hash);
    } catch (error) { /* بلا تعديل رابط: البحث يعمل على أي حال */ }
  }
  /* رابط مباشر إلى مكتبة بعينها: /v3/library#shia أو #documents أو #books … يفتح مشهد المكتبة
     وينزل إلى القسم المطلوب، فيصلح للمشاركة وللمداخل من المنتدى. */
  var LIBRARY_HASH_TARGETS = {
    shia: 'shiaBooksSection', 'shia-books': 'shiaBooksSection', shiaBooks: 'shiaBooksSection',
    documents: 'documentsSection', docs: 'documentsSection', manuscripts: 'documentsSection',
    books: 'bookItems', pdf: 'bookItems',
    texts: 'textBooksSection', 'text-books': 'textBooksSection',
    lectures: 'lectureItems', materials: 'mediaItems', youtube: 'ytSection'
  };
  function openLibraryFromHash() {
    var raw = '';
    try { raw = String(window.location.hash || '').replace(/^#/, '').trim(); } catch (error) { return false; }
    if (!raw) return false;
    if (raw === 'media') { navigate('media'); return true; }
    var id = LIBRARY_HASH_TARGETS[raw] || '';
    if (!id) {
      var direct = $(raw);
      if (!direct || !direct.closest || !direct.closest('#media')) return false;
      id = raw;
    }
    navigate('media');
    var target = $(id);
    if (!target) return false;
    setTimeout(function () {
      try { target.scrollIntoView({ block: 'start' }); } catch (error) { /* متصفح قديم: يبقى القسم مفتوحًا بلا تمرير */ }
    }, 80);
    return true;
  }
  function restoreLibrarySearch() {
    var query = '';
    try { query = new URL(window.location.href).searchParams.get('q') || ''; } catch (error) { query = ''; }
    var field = $('librarySearch');
    if (!query || !field) return false;
    field.value = query;
    if ($('librarySearchClear')) $('librarySearchClear').disabled = false;
    var fold = field.closest ? field.closest('details') : null;
    if (fold) fold.open = true;
    applyLibrarySearch();
    return true;
  }
  /* لكل درس عنوانه: الرابط يُبنى من هوية المادة نفسها (app/v3/lesson-model.js)، ويبقى التشغيل
     داخل الصفحة كما هو. البطاقة والعنوان يقودان إلى صفحة الدرس. */
  function lessonHref(item) {
    return window.HaressLessonModel ? window.HaressLessonModel.lessonPath(item) : '';
  }
  function titledHeading(tag, className, item, fallback) {
    var heading = document.createElement(tag);
    if (className) heading.className = className;
    var href = lessonHref(item);
    if (!href) { heading.textContent = item.title || fallback; return heading; }
    var anchor = document.createElement('a');
    anchor.className = 'v3-lesson-link';
    anchor.href = href;
    anchor.textContent = item.title || fallback;
    heading.appendChild(anchor);
    return heading;
  }

  // Only what the record actually carries. A lecture with no sheikh, no duration and no file
  // used to print «غير محدد» three times; an unknown field is now simply absent.
  function arDigits(value) { return String(value).replace(/[0-9]/g, function (d) { return '٠١٢٣٤٥٦٧٨٩'[Number(d)]; }); }
  function lectureWhen(item) {
    var raw = item.starts_at || item.startsAt || item.date;
    if (!raw) return '';
    var when = new Date(raw);
    if (isNaN(when.getTime())) return '';
    try { return when.toLocaleDateString('ar-EG', { day: 'numeric', month: 'long', year: 'numeric' }); }
    catch (error) { return when.toISOString().slice(0, 10); }
  }
  function cardDetails(item, type) {
    var parts = [];
    var sheikh = item.sheikh || item.lecturer || item.author;
    if (sheikh) parts.push('الشيخ: ' + sheikh);
    var category = item.categoryName || item.category;
    if (category) parts.push('التصنيف: ' + category);
    var when = lectureWhen(item);
    if (when) parts.push(when);
    if (Number(item.durationSeconds) > 0) parts.push('المدة: ' + window.HaressLibraryMedia.durationLabel(item));
    var kind = type === 'audio' ? 'صوتي' : type === 'video' ? 'مرئي' : type === 'document' ? 'مادة مكتوبة' : '';
    if (kind) parts.push('النوع: ' + kind);
    return parts.join(' · ');
  }
  function isDirectMediaUrl(value, type, mimeType) {
    if (mimeType && new RegExp('^' + type + '/').test(String(mimeType).toLowerCase())) return true;
    try {
      var url = new URL(value, window.location.origin);
      return /\.(mp3|m4a|aac|ogg|oga|opus|wav|flac|mp4|m4v|webm|m3u8|mpd)(?:$|[?#])/i.test(url.pathname + url.search);
    } catch (error) { return false; }
  }
  /* تسجيلات السلسلة: كل رابط منها مأخوذ من ملفات الموقع نفسها (app/v3/lecture-recordings.js).
     المحاضرة التي لا يُعرف لها تسجيل تبقى معروضة مع تنبيهها الأصلي، فلا تُحجب محاضرة عن الزائر. */
  /* النص يقول «تسجيل السلسلة» لا «تسجيل هذه المحاضرة»: لا يوحي أبدًا أن الرابط هو تسجيل المحاضرة. */
  function recordingLabel(recording) {
    return (Number(recording.total) === 1 ? 'تسجيل السلسلة' : 'تسجيلات السلسلة') + ': ' + recording.series + ' (' + recording.total + ')';
  }
  function recordingBlock(recording) {
    var box = document.createElement('div'); box.className = 'lecture-recordings';
    var label = recordingLabel(recording);
    box.setAttribute('role', 'group');
    box.setAttribute('aria-label', label + '، وليست تسجيل هذه المحاضرة');
    var head = document.createElement('p'); head.className = 'lecture-recordings-title';
    head.textContent = label;
    box.appendChild(head);
    var note = document.createElement('p'); note.className = 'lecture-recordings-note';
    note.textContent = 'تسجيلات من السلسلة نفسها، وليست تسجيل هذه المحاضرة.';
    box.appendChild(note);
    var list = document.createElement('ul'); list.className = 'lecture-recordings-list';
    recording.episodes.forEach(function (episode) {
      var row = document.createElement('li'); row.className = 'lecture-recording';
      var name = document.createElement('span'); name.className = 'lecture-recording-title'; name.textContent = episode.title;
      row.appendChild(name);
      if (episode.kind === 'audio') {
        var play = document.createElement('button'); play.type = 'button'; play.className = 'outline-action lecture-recording-action';
        play.textContent = 'تشغيل'; play.setAttribute('aria-label', 'تشغيل تسجيل من السلسلة: ' + episode.title);
        play.addEventListener('click', function () { openMediaPlayer({ id: episode.url, title: episode.title, mimeType: 'audio/mpeg' }, episode.url, 'audio'); });
        row.appendChild(play);
      } else {
        var watch = document.createElement('a'); watch.className = 'outline-action lecture-recording-action';
        watch.href = episode.url; watch.target = '_blank'; watch.rel = 'noopener noreferrer';
        watch.textContent = 'يوتيوب ↗'; watch.setAttribute('aria-label', 'مشاهدة تسجيل من السلسلة على يوتيوب: ' + episode.title);
        row.appendChild(watch);
      }
      list.appendChild(row);
    });
    box.appendChild(list);
    if (recording.more > 0) {
      var more = document.createElement('a'); more.className = 'lecture-recordings-more'; more.href = '/v3/library';
      more.textContent = 'و ' + recording.more + ' تسجيلًا آخر من السلسلة في المكتبة';
      box.appendChild(more);
    }
    return box;
  }
  function loadRecordings() {
    if (state.recordingPromise) return state.recordingPromise;
    var module = window.HaressLectureRecordings;
    if (!module || typeof module.load !== 'function') return Promise.resolve(null);
    state.recordingPromise = module.load(window.fetch.bind(window)).then(function (index) {
      state.recordingIndex = index || null;
      renderLectures();
      refreshLibrarySearchView();
      return index;
    }).catch(function () { state.recordingIndex = null; return null; });
    return state.recordingPromise;
  }
  function renderLectures() {
    var host = $('lectureItems'); if (!host) return;
    host.replaceChildren();
    var H = window.HaressLibraryMedia;
    var items = H.filterSort(state.lectures, currentLibraryFilters());
    if (state.lectureLoadError) { status('lecturesStatus', 'تعذر تحميل المحاضرات الآن. تحقق من الاتصال ثم أعد المحاولة.', true); return; }
    if (!state.lectures.length) { status('lecturesStatus', 'لا توجد محاضرات منشورة حاليًا.'); return; }
    if (!items.length) { status('lecturesStatus', 'لا توجد نتائج مطابقة لبحثك أو عوامل التصفية.'); return; }
    var recordings = window.HaressLectureRecordings;
    /* عنوان يتكرر يعني محاضرة من دورة في يوم آخر: يُضاف تاريخ الجلسة إلى العنوان
       حتى يفرّق الزائر بين البطاقات، ويُزال التاريخ من سطر البيانات كيلا يتكرر. */
    var titleCounts = {};
    items.forEach(function (i) { var t = String(i.title || '').trim(); if (t) titleCounts[t] = (titleCounts[t] || 0) + 1; });
    /* كل محاضرة تبقى معروضة: الربط بالسلسلة يضيف تسجيلات، ولا يحجب محاضرة بلا تسجيل. */
    status('lecturesStatus', 'عدد المحاضرات: ' + arDigits(items.length));
    items.forEach(function (item) {
      var entry = { item: item, recording: state.recordingIndex && recordings ? recordings.resolve(item, state.recordingIndex) : null };
      var article = document.createElement('article'); article.className = 'v3-library-entry';
      var cardItem = item;
      var sessionDay = titleCounts[String(item.title || '').trim()] > 1 ? lectureWhen(item) : '';
      if (sessionDay) {
        cardItem = Object.assign({}, item, { title: String(item.title).trim() + ' — ' + sessionDay, starts_at: null, startsAt: null, date: null });
      }
      var title = titledHeading('h3', '', cardItem, 'محاضرة علمية');
      var typeKnown = item.content_type || item.kind || item.mime_type || item.mimeType || item.recording_url || item.stream_url;
      var type = typeKnown ? H.mediaType({ kind: item.content_type || item.kind, mimeType: item.mime_type || item.mimeType, url: item.recording_url || item.stream_url }) : 'unknown';
      var details = cardDetails(cardItem, type);
      article.appendChild(title);
      if (details) { var meta = document.createElement('p'); meta.className = 'library-card-meta'; meta.textContent = details; article.appendChild(meta); }
      if (item.description) { var description = document.createElement('p'); description.textContent = item.description; article.appendChild(description); }
      var mediaUrl = item.recording_url || item.stream_url || '';
      if (mediaUrl && isDirectMediaUrl(mediaUrl, type, item.mime_type || item.mimeType)) {
        var play = document.createElement('button'); play.type = 'button'; play.className = 'gold-action library-play-action';
        play.textContent = type === 'audio' ? 'تشغيل المحاضرة الصوتية' : 'تشغيل المحاضرة المرئية';
        play.addEventListener('click', function () { openMediaPlayer(item, mediaUrl, type); });
        article.appendChild(play);
      } else if (mediaUrl) {
        var link = document.createElement('a'); link.className = 'outline-action'; link.href = H.safeUrl(mediaUrl);
        link.target = '_blank'; link.rel = 'noopener noreferrer'; link.textContent = item.recording_url ? 'فتح التسجيل' : 'فتح البث';
        if (!link.href || link.href === 'about:blank') { link.removeAttribute('href'); link.textContent = 'رابط المحتوى غير صالح'; }
        article.appendChild(link);
      } else if (entry.recording) {
        article.appendChild(recordingBlock(entry.recording));
      } else {
        var unavailable = document.createElement('p'); unavailable.className = 'status'; unavailable.textContent = 'لم يُرفق تسجيل أو رابط بث لهذه المحاضرة.'; article.appendChild(unavailable);
      }
      host.appendChild(article);
    });
  }
  async function loadLibrary() {
    if (state.libraryPromise) return state.libraryPromise;
    state.libraryLoadError = false;
    status('mediaStatus', 'جارٍ تحميل المكتبة…');
    state.libraryPromise = (async function () {
      try {
        state.media = await window.HaressLibraryMedia.fetchList(window.fetch.bind(window), api('/api/library'));
        try {
          var archiveResponse = await window.fetch('/v3/archive-audio.json', { credentials: 'omit', headers: { Accept: 'application/json' } });
          if (archiveResponse && archiveResponse.ok) {
            state.media = state.media.concat(window.HaressLibraryMedia.archiveAudioItems(await archiveResponse.json()));
          }
        } catch (archiveError) { /* the archive index is optional */ }
        renderLibraryFilters(); applyLibrarySearch();
      } catch (error) {
        state.media = []; state.libraryLoadError = true;
        if ($('mediaItems')) $('mediaItems').replaceChildren();
        status('mediaStatus', 'تعذر تحميل المكتبة الآن. تحقق من الاتصال ثم أعد المحاولة.', true);
        state.libraryPromise = null;
      }
    })();
    return state.libraryPromise;
  }
  function renderLibrary() {
    var host = $('mediaItems'); if (!host) return;
    host.replaceChildren();
    var H = window.HaressLibraryMedia;
    loadLibraryVideos();
    var items = H.filterSort(state.media, currentLibraryFilters());
    if (state.libraryLoadError) { status('mediaStatus', 'تعذر تحميل المكتبة الآن. تحقق من الاتصال ثم أعد المحاولة.', true); return; }
    if (!state.media.length) { status('mediaStatus', 'لا توجد مواد منشورة في المكتبة حتى الآن.'); return; }
    if (!items.length) { status('mediaStatus', 'لا توجد نتائج مطابقة لبحثك أو عوامل التصفية.'); return; }
    status('mediaStatus', 'عدد مواد المكتبة: ' + items.length);
    /* المواد تُعرض مجموعاتٍ قابلة للفتح، فعدد المطابقات يُحفظ على الحاوية لسطر الملخص. */
    host.dataset.matches = String(items.length);
    function buildCard(item) {
      var article = document.createElement('article'); article.className = 'v3-library-entry';
      var title = titledHeading('h3', '', item, 'مادة علمية');
      var type = H.mediaType(item);
      var details = cardDetails(item, type);
      article.appendChild(title);
      if (details) { var meta = document.createElement('p'); meta.className = 'library-card-meta'; meta.textContent = details; article.appendChild(meta); }
      if (item.description) { var description = document.createElement('p'); description.textContent = item.description; article.appendChild(description); }
      if (type === 'audio' || type === 'video') {
        var play = document.createElement('button'); play.type = 'button'; play.className = 'gold-action library-play-action';
        play.textContent = type === 'audio' ? 'تشغيل الصوت' : 'تشغيل الفيديو';
        play.addEventListener('click', function () { openMediaPlayer(item, /^https:\/\//.test(item.url) ? item.url : api(item.url), type); });
        article.appendChild(play);
      } else {
        var link = document.createElement('a'); link.className = 'outline-action'; link.href = H.safeUrl(/^https:\/\//.test(item.url) ? item.url : api(item.url));
        link.textContent = 'فتح / تحميل المادة'; link.target = '_blank'; link.rel = 'noopener noreferrer';
        article.appendChild(link);
      }
      if (item.uploadedAt) { var date = document.createElement('time'); date.dateTime = item.uploadedAt; date.textContent = new Intl.DateTimeFormat('ar-EG', { dateStyle: 'medium' }).format(new Date(item.uploadedAt)); article.appendChild(date); }
      return article;
    }
    items.filter(function (item) { return !item.collection && !item.group; }).forEach(function (item) { host.appendChild(buildCard(item)); });
    var groups = H.groupItems(items);
    var archiveHost = $('archiveCollections'), archiveSection = $('audioArchiveSection');
    if (archiveHost) {
      archiveHost.replaceChildren();
      groups.forEach(function (group) { archiveHost.appendChild(buildCollection(group)); });
      if (archiveSection) archiveSection.hidden = groups.length === 0;
    } else {
      groups.forEach(function (group) { host.appendChild(buildCollection(group)); });
    }
  }

  /* One collapsible section per collection. The list is built the first time the section opens,
     so a collection with hundreds of rows costs nothing until someone asks for it. */
  function buildCollection(group) {
    var section = document.createElement('section'); section.className = 'v3-collection';
    var bodyId = 'v3-collection-' + String(group.id).replace(/[^\w-]/g, '_');
    var toggle = document.createElement('button');
    toggle.type = 'button'; toggle.className = 'v3-collection-toggle';
    toggle.setAttribute('aria-expanded', 'false'); toggle.setAttribute('aria-controls', bodyId);
    var label = document.createElement('span'); label.className = 'v3-collection-label'; label.textContent = group.name;
    var count = document.createElement('span'); count.className = 'v3-collection-count'; count.textContent = arDigits(group.items.length) + ' مادة';
    var seriesCov = window.HaressLibraryMedia ? window.HaressLibraryMedia.coverage(group.items) : null;
    if (seriesCov && seriesCov.max > 0) {
      count.textContent = arDigits(group.items.length) + ' مادة · ' + (seriesCov.missing.length
        ? arDigits(seriesCov.missing.length) + ' غير متاح'
        : 'الترقيم كامل حتى ' + arDigits(seriesCov.max));
      count.title = seriesCov.missing.length
        ? 'أرقام غير موجودة في الأرشيف: ' + seriesCov.missing.map(arDigits).join('، ')
        : 'كل الأرقام من ١ إلى ' + arDigits(seriesCov.max) + ' موجودة';
    }
    var chevron = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    chevron.setAttribute('viewBox', '0 0 24 24'); chevron.setAttribute('aria-hidden', 'true'); chevron.setAttribute('class', 'v3-collection-chevron');
    var path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    path.setAttribute('d', 'm6 9 6 6 6-6'); path.setAttribute('fill', 'none'); path.setAttribute('stroke', 'currentColor');
    path.setAttribute('stroke-width', '2'); path.setAttribute('stroke-linecap', 'round'); path.setAttribute('stroke-linejoin', 'round');
    chevron.appendChild(path);
    toggle.append(label, count, chevron);
    var body = document.createElement('div'); body.className = 'v3-collection-body'; body.id = bodyId; body.hidden = true;
    var built = false;
    function open() {
      if (!built) { renderCollectionBody(body, group); built = true; }
      body.hidden = false; toggle.setAttribute('aria-expanded', 'true'); section.classList.add('is-open');
    }
    function close() { body.hidden = true; toggle.setAttribute('aria-expanded', 'false'); section.classList.remove('is-open'); }
    toggle.addEventListener('click', function () { if (toggle.getAttribute('aria-expanded') === 'true') close(); else open(); });
    section.append(toggle, body);
    if (group.items.length === 1) open();
    return section;
  }

  function renderCollectionBody(body, group) {
    var H = window.HaressLibraryMedia;
    var list = document.createElement('ol'); list.className = 'v3-rows';
    var rows = H && typeof H.sequence === 'function' ? H.sequence(group.items) : group.items.map(function (item) { return { gap: false, item: item }; });
    rows.forEach(function (entry) {
      list.appendChild(entry.gap ? buildGapRow(entry.number) : buildRow(entry.item));
    });
    body.appendChild(list);
  }

  /* A number with no recording behind it. It keeps the series readable instead of letting
     the numbering jump, and it says plainly that the archive does not have it. */
  function buildGapRow(number) {
    var li = document.createElement('li'); li.className = 'v3-row is-missing';
    var num = document.createElement('span'); num.className = 'v3-row-number'; num.textContent = arDigits(number);
    var main = document.createElement('div'); main.className = 'v3-row-main';
    var title = document.createElement('span'); title.className = 'v3-row-title';
    title.textContent = 'المجلس ' + arDigits(number) + ' — غير متاح في الأرشيف';
    main.appendChild(title);
    li.append(num, main);
    return li;
  }

  /* Clips: an item can have a video as well as its audio. The map is built from the channel's own
     uploads and matched by session number, so a row only offers a video when that session exists. */
  function videoFor(item) {
    if (!item || !item.number) return null;
    var group = String(item.group || '');
    var section = /بخاري/.test(group) ? 'bukhari' : /مسلم/.test(group) ? 'muslim' : '';
    if (!section || !state.libraryVideos) return null;
    return (state.libraryVideos.sections || {})[section] && state.libraryVideos.sections[section][String(item.number)] || null;
  }
  function loadLibraryVideos() {
    if (state.libraryVideosPromise) return state.libraryVideosPromise;
    state.libraryVideosPromise = fetch('/v3/library-videos.json', { credentials: 'omit', headers: { Accept: 'application/json' } })
      .then(function (r) { return r.ok ? r.json() : null; })
      .then(function (data) { state.libraryVideos = data || null; return data; })
      .catch(function () { state.libraryVideos = null; return null; });
    return state.libraryVideosPromise;
  }

  /* A compact row, not a card: number, title, length, one small play button. */
  function buildRow(item) {
    var H = window.HaressLibraryMedia;
    var li = document.createElement('li'); li.className = 'v3-row'; li.dataset.id = item.id;
    var num = document.createElement('span'); num.className = 'v3-row-number';
    num.textContent = item.number > 0 ? String(item.number) : '•';
    var main = document.createElement('div'); main.className = 'v3-row-main';
    var title = titledHeading('span', 'v3-row-title', item, 'مادة علمية');
    var meta = document.createElement('span'); meta.className = 'v3-row-meta';
    var bits = [];
    if (item.part > 0) bits.push('جزء ' + item.part);
    var dur = item.durationSeconds > 0 ? H.durationLabel(item) : ''; if (dur && dur !== '—') bits.push(dur);
    if (item.kind === 'video') bits.push('فيديو');
    if (item.kind === 'video' && !item.durationSeconds) bits.push('الصوت لم يُرفع بعد');
    meta.textContent = bits.join(' · ');
    main.append(title);
    if (meta.textContent) main.appendChild(meta);
    var play = document.createElement('button'); play.type = 'button'; play.className = 'v3-row-play';
    var isVideoRow = item.kind === 'video' && item.youtubeId;
    play.setAttribute('aria-label', (isVideoRow ? 'تشغيل الفيديو: ' : 'تشغيل الصوت: ') + (item.title || ''));
    // A video row must not wear the audio triangle: the control says what it will play.
    play.innerHTML = isVideoRow
      ? '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><rect x="2.6" y="5.4" width="18.8" height="13.2" rx="2.4" fill="none" stroke="currentColor" stroke-width="1.7"/><path d="M10.2 9.3v5.4l4.8-2.7z" fill="currentColor"/></svg>'
      : '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M8 5.5v13l11-6.5z" fill="currentColor"/></svg>';
    li.append(num, main);
    if (item.kind === 'video' && item.youtubeId) {
      play.addEventListener('click', function () { openVideoRow(li, item, play); });
    } else {
      play.addEventListener('click', function () {
        var url = /^https:\/\//.test(item.url || '') ? item.url : api(item.url);
        openAudioRow(li, item, url, play);
      });
    }
    var clip = item.kind === 'audio' ? videoFor(item) : null;
    var controls = document.createElement('div'); controls.className = 'v3-row-controls';
    controls.appendChild(play);
    if (clip) {
      var watch = document.createElement('button'); watch.type = 'button'; watch.className = 'v3-row-watch';
      watch.textContent = 'فيديو';
      watch.setAttribute('aria-label', 'تشغيل الفيديو: ' + (item.title || ''));
      watch.addEventListener('click', function () {
        openVideoRow(li, { youtubeId: clip.id, title: item.title }, watch);
      });
      controls.appendChild(watch);
    }
    li.appendChild(controls);
    return li;
  }

  /* Audio plays in a small box inside its own row: nothing is fetched until the row is played.
     The box is the site's own player, not the browser control: a round play/pause button, a thin
     gold progress line and the times, in the same palette as the rest of the page. */
  function clock(seconds) {
    var total = Math.max(0, Math.floor(Number(seconds) || 0));
    var h = Math.floor(total / 3600), m = Math.floor((total % 3600) / 60), sec = total % 60;
    var tail = (h ? String(m).padStart(2, '0') : String(m)) + ':' + String(sec).padStart(2, '0');
    return h ? h + ':' + tail : tail;
  }
  var ICON_PLAY = '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M8 5.5v13l11-6.5z" fill="currentColor"/></svg>';
  var ICON_PAUSE = '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M7 5h3.4v14H7zM13.6 5H17v14h-3.4z" fill="currentColor"/></svg>';
  function paintProgress(seek, ratio) {
    var pct = Math.max(0, Math.min(100, ratio * 100));
    seek.style.setProperty('--p', pct + '%');
    seek.setAttribute('aria-valuetext', Math.round(pct) + '%');
  }
  function openAudioRow(li, item, url, play) {
    var host = li.parentNode;
    if (host && host.querySelectorAll) {
      host.querySelectorAll('.v3-row-audio').forEach(function (box) {
        if (box.parentNode !== li) { var a = box.querySelector('audio'); if (a) a.pause(); }
      });
      host.querySelectorAll('.v3-row-play.is-playing').forEach(function (btn) { if (btn !== play) btn.classList.remove('is-playing'); });
    }
    var existing = li.querySelector('.v3-row-audio');
    if (existing) {
      var existingToggle = existing.querySelector('.v3-row-pp');
      if (existingToggle) existingToggle.click();
      return;
    }
    var box = document.createElement('div'); box.className = 'v3-row-audio';
    var audio = document.createElement('audio');
    audio.className = 'v3-row-audio-el'; audio.preload = 'metadata'; audio.playsInline = true;
    audio.setAttribute('playsinline', ''); audio.setAttribute('aria-label', item.title || 'تشغيل');
    audio.src = url;
    var toggle = document.createElement('button');
    toggle.type = 'button'; toggle.className = 'v3-row-pp'; toggle.innerHTML = ICON_PLAY;
    toggle.setAttribute('aria-label', 'تشغيل');
    var seek = document.createElement('input');
    seek.type = 'range'; seek.className = 'v3-row-seek'; seek.min = '0'; seek.max = '1000'; seek.value = '0';
    seek.setAttribute('aria-label', 'موضع التشغيل'); seek.setAttribute('step', '1');
    paintProgress(seek, 0);
    var time = document.createElement('span'); time.className = 'v3-row-time';
    time.textContent = '0:00 / ' + (item.durationSeconds > 0 ? clock(item.durationSeconds) : '--:--');
    box.append(audio, toggle, seek, time);
    li.appendChild(box);
    var dragging = false;
    function label(state) {
      toggle.innerHTML = state ? ICON_PAUSE : ICON_PLAY;
      toggle.setAttribute('aria-label', state ? 'إيقاف مؤقت' : 'تشغيل');
      if (state) play.classList.add('is-playing'); else play.classList.remove('is-playing');
    }
    function paint() {
      var duration = Number.isFinite(audio.duration) && audio.duration > 0 ? audio.duration : Number(item.durationSeconds) || 0;
      if (!dragging && duration > 0) paintProgress(seek, audio.currentTime / duration);
      time.textContent = clock(audio.currentTime) + ' / ' + (duration > 0 ? clock(duration) : '--:--');
    }
    toggle.addEventListener('click', function () {
      if (audio.paused) audio.play().catch(function () { label(false); });
      else audio.pause();
    });
    seek.addEventListener('input', function () {
      dragging = true;
      var duration = Number.isFinite(audio.duration) && audio.duration > 0 ? audio.duration : Number(item.durationSeconds) || 0;
      paintProgress(seek, Number(seek.value) / 1000);
      if (duration > 0) {
        try { audio.currentTime = duration * Number(seek.value) / 1000; } catch (error) {}
        time.textContent = clock(audio.currentTime) + ' / ' + clock(duration);
      }
    });
    seek.addEventListener('change', function () { dragging = false; });
    audio.addEventListener('play', function () { label(true); });
    audio.addEventListener('pause', function () { label(false); });
    audio.addEventListener('timeupdate', paint);
    audio.addEventListener('loadedmetadata', paint);
    audio.addEventListener('ended', function () { label(false); paintProgress(seek, 0); time.textContent = '0:00 / ' + clock(audio.duration || item.durationSeconds); });
    audio.play().catch(function () { label(false); });
  }

  /* Video entries are shown, not hosted: a modal over the same page opens an autoplay youtube-nocookie
     embed (16:9) with a close button and a share button. Audio keeps the in-row site player. */
  function openVideoRow(li, item, play) {
    closeVideoModal();
    var id = String(item.youtubeId || '');
    /* A majlis whose recording opens with a long intro carries startSeconds: the player and the
       links then open at the first second of the majlis itself, without touching the source video. */
    var start = Math.round(Number(item.startSeconds) || 0);
    var watchUrl = 'https://www.youtube.com/watch?v=' + encodeURIComponent(id) + (start > 0 ? '&t=' + start + 's' : '');
    var overlay = document.createElement('div'); overlay.className = 'v3-video-modal'; overlay.id = 'v3VideoModal';
    overlay.setAttribute('role', 'dialog'); overlay.setAttribute('aria-modal', 'true');
    overlay.setAttribute('aria-label', item.title || 'فيديو');
    var box = document.createElement('div'); box.className = 'v3-video-box';
    var bar = document.createElement('div'); bar.className = 'v3-video-bar';
    var title = document.createElement('span'); title.className = 'v3-video-title'; title.textContent = item.title || 'فيديو';
    var share = document.createElement('button'); share.type = 'button'; share.className = 'v3-video-btn v3-video-share';
    share.textContent = 'مشاركة'; share.setAttribute('aria-label', 'مشاركة الفيديو');
    var close = document.createElement('button'); close.type = 'button'; close.className = 'v3-video-btn v3-video-close';
    close.textContent = '\u00d7'; close.setAttribute('aria-label', 'إغلاق الفيديو');
    var external = document.createElement('a'); external.className = 'v3-video-btn v3-video-external';
    external.href = watchUrl; external.target = '_blank'; external.rel = 'noopener noreferrer';
    external.textContent = 'يوتيوب \u2197'; external.setAttribute('aria-label', 'فتح الفيديو على يوتيوب');
    bar.append(title, share, external, close);
    var frame = document.createElement('div'); frame.className = 'v3-video-frame';
    var iframe = document.createElement('iframe');
    iframe.src = 'https://www.youtube-nocookie.com/embed/' + encodeURIComponent(id) + '?autoplay=1&rel=0' + (start > 0 ? '&start=' + start : '');
    iframe.title = item.title || 'فيديو';
    iframe.setAttribute('allow', 'accelerometer; autoplay; clipboard-write; encrypted-media; picture-in-picture');
    iframe.setAttribute('allowfullscreen', '');
    frame.appendChild(iframe);
    box.append(bar, frame); overlay.appendChild(box);
    var note = document.createElement('span'); note.className = 'v3-video-note'; note.setAttribute('role', 'status'); bar.after(note);
    share.addEventListener('click', async function () {
      try {
        if (navigator.share) await navigator.share({ title: item.title || 'فيديو', url: watchUrl });
        else { await navigator.clipboard.writeText(watchUrl); note.textContent = 'تم نسخ رابط الفيديو.'; }
      } catch (e) { if (e.name !== 'AbortError') note.textContent = 'تعذرت المشاركة.'; }
    });
    close.addEventListener('click', closeVideoModal);
    overlay.addEventListener('click', function (e) { if (e.target === overlay) closeVideoModal(); });
    overlay._opener = play || null;
    document.body.appendChild(overlay); document.body.classList.add('v3-video-open');
    close.focus();
  }
  function closeVideoModal() {
    var m = document.getElementById('v3VideoModal'); if (!m) return;
    var opener = m._opener; m.remove(); document.body.classList.remove('v3-video-open');
    if (opener && opener.focus) { try { opener.focus({ preventScroll: true }); } catch (e) {} }
  }
  /* نافذة الفيديو متاحة لبقية وحدات الصفحة (قسم «عظماء الإسلام» وغيره) حتى تُشغّل الحلقة
     داخل الموقع بدل تحويل الزائر إلى يوتيوب. */
  if (typeof window !== 'undefined') window.HaressVideoModal = { open: function (item, opener) { openVideoRow(null, item || {}, opener || null); } };
  document.addEventListener('keydown', function (e) { if (e.key === 'Escape') closeVideoModal(); });

  function closeMediaPlayer() {
    var panel = $('libraryPlayer'), host = $('libraryPlayerMedia');
    if (state.activePlayer) {
      try { state.activePlayer.pause(); state.activePlayer.removeAttribute('src'); state.activePlayer.load(); } catch (error) {}
      state.activePlayer = null;
    }
    if (host) host.replaceChildren();
    if (panel) { panel.hidden = true; panel.classList.remove('is-open'); }
    document.body.classList.remove('library-player-open');
    document.body.classList.remove('library-player-open');
  }
  function openMediaPlayer(item, source, type) {
    if (!['audio', 'video'].includes(type)) return;
    var H = window.HaressLibraryMedia, url = H.safeUrl(source);
    if (!url || !isDirectMediaUrl(url, type, item.mimeType || item.mime_type)) {
      status('libraryPlayerStatus', 'رابط الوسائط غير مباشر أو غير مدعوم داخل المشغل.', true); return;
    }
    track('item', item.id || item.number || item.title);
    closeMediaPlayer();
    var panel = $('libraryPlayer'), host = $('libraryPlayerMedia');
    if (!panel || !host) return;
    var player = document.createElement(type);
    player.controls = true; player.preload = 'metadata'; player.playsInline = true;
    player.setAttribute('playsinline', '');
    player.setAttribute('aria-label', item.title || 'مشغل الوسائط');
    player.src = url;
    state.activePlayer = player;
    $('libraryPlayerTitle').textContent = item.title || 'مشغل الوسائط';
    host.appendChild(player);
    panel.hidden = false; panel.classList.add('is-open'); document.body.classList.add('library-player-open'); document.body.classList.add('library-player-open');
    var saved = Number(readStore(H.progressKey(item.id)));
    player.addEventListener('loadedmetadata', function () {
      if (Number.isFinite(saved) && saved > 0 && (!Number.isFinite(player.duration) || saved < player.duration - 2)) {
        try { player.currentTime = saved; } catch (error) {}
      }
      status('libraryPlayerStatus', 'يمكنك متابعة التشغيل من آخر موضع محفوظ على هذا الجهاز.');
    }, { once: true });
    player.addEventListener('timeupdate', function () {
      if (player.currentTime > 0 && Number.isFinite(player.currentTime)) store(H.progressKey(item.id), String(Math.floor(player.currentTime)));
    });
    player.addEventListener('error', function () { status('libraryPlayerStatus', 'تعذر تشغيل هذا الملف. تحقق من الرابط أو صيغة الوسائط.', true); });
    player.load();
    var attempt = player.play();
    if (attempt && attempt.catch) attempt.catch(function () { status('libraryPlayerStatus', 'اضغط زر التشغيل داخل المشغل لبدء المحتوى.'); });
  }
  function seekPlayer(seconds) {
    if (!state.activePlayer || !Number.isFinite(state.activePlayer.duration)) return;
    state.activePlayer.currentTime = Math.max(0, Math.min(state.activePlayer.duration, state.activePlayer.currentTime + seconds));
  }
  function initLibraryPlayer() {
    $('libraryPlayerClose').addEventListener('click', closeMediaPlayer);
    $('librarySeekBack').addEventListener('click', function () { seekPlayer(-15); });
    $('librarySeekForward').addEventListener('click', function () { seekPlayer(15); });
    $('libraryPlayPause').addEventListener('click', function () {
      if (!state.activePlayer) return;
      if (state.activePlayer.paused) state.activePlayer.play().catch(function () { status('libraryPlayerStatus', 'تعذر بدء التشغيل.', true); });
      else state.activePlayer.pause();
    });
    $('librarySpeed').addEventListener('change', function () { if (state.activePlayer) state.activePlayer.playbackRate = Number(this.value) || 1; });
    $('libraryVolume').addEventListener('input', function () { if (state.activePlayer) state.activePlayer.volume = Number(this.value); });
  }

  /* Turnstile + questions: */

  function siteKey() { return String(window.AHL_TURNSTILE_SITE_KEY || '').trim(); }
  function loadTurnstile() {
    if (window.turnstile) return Promise.resolve();
    if (state.turnstilePromise) return state.turnstilePromise;
    state.turnstilePromise = new Promise(function (resolve,reject) {
      var script=document.createElement('script'); script.src='https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
      script.async=true; script.defer=true; script.onload=function(){window.turnstile?resolve():reject(new Error('Turnstile unavailable'));};
      script.onerror=function(){reject(new Error('Turnstile failed'));}; document.head.appendChild(script);
    });
    return state.turnstilePromise;
  }
  async function prepareSignupTurnstile() {
    if(!siteKey())return true;
    $('signupTurnstile').hidden=false;$('signupTurnstileStatus').hidden=false;
    try{
      await loadTurnstile();
      if(state.signupTurnstileId===null)state.signupTurnstileId=window.turnstile.render($('signupTurnstile'),{
        sitekey:siteKey(),action:'auth',theme:'light',language:'ar',
        callback:function(){status('signupTurnstileStatus','اكتمل التحقق الأمني.');},
        'expired-callback':function(){status('signupTurnstileStatus','انتهت صلاحية التحقق. أعد التحقق.');},
        'error-callback':function(){status('signupTurnstileStatus','تعذر إكمال التحقق الأمني.',true);}
      });
      return true;
    }catch(e){status('signupTurnstileStatus','تعذر تحميل التحقق الأمني. حاول مجددًا.',true);return false;}
  }
  async function prepareRecoveryTurnstile() {
    if (!siteKey()) return true;
    $('recoveryTurnstile').hidden=false;
    try {
      await loadTurnstile();
      if(state.recoveryTurnstileId===null)state.recoveryTurnstileId=window.turnstile.render($('recoveryTurnstile'),{
        sitekey:siteKey(),action:'auth',theme:'light',language:'ar'
      });
      return true;
    }catch(e){status('authMessage','تعذر تحميل التحقق الأمني. حاول مجددًا.',true);return false;}
  }
  async function authRecoveryToken(retry) {
    if (!siteKey()) return '';
    if(!(retry ? await prepareRecoveryTurnstile() : await prepareSignupTurnstile()))return null;
    var id=retry ? state.recoveryTurnstileId : state.signupTurnstileId;
    var token=window.turnstile.getResponse(id)||'';
    if(!token){status('authMessage','أكمل التحقق الأمني أولًا.',true);return null;}
    return token;
  }
  async function prepareTurnstile() {
    if (!siteKey()) return false;
    $('questionTurnstile').hidden=false; $('questionTurnstileStatus').hidden=false;
    try {
      await loadTurnstile();
      if (state.turnstileId===null) state.turnstileId=window.turnstile.render($('questionTurnstile'),{
        sitekey:siteKey(),action:'submit_question',
        callback:function(){status('questionTurnstileStatus','اكتمل التحقق الأمني.');},
        'expired-callback':function(){status('questionTurnstileStatus','انتهت صلاحية التحقق. أعد التحقق.');},
        'error-callback':function(){status('questionTurnstileStatus','تعذر إكمال التحقق الأمني.',true);}
      });
      return true;
    } catch(e) { status('questionTurnstileStatus','تعذر تحميل التحقق الأمني. حاول مجددًا.',true); return false; }
  }
  async function sendQuestion() {
    var question=$('qt').value.trim(), button=$('sendQuestionBtn');
    if(question.length<5||question.length>1600){status('qm','اكتب سؤالًا بين 5 و1600 حرف.',true);return;}
    if(!$('questionConsent').checked){status('qm','وافق على إرسال السؤال للمراجعة أولًا.',true);return;}
    /* وسيلة التواصل اختيارية: تُرسل مع السؤال إلى تيليجرام فقط، ولا تُحفظ في الموقع. */
    var category=$('questionCategory')?$('questionCategory').value:'';
    var contact=$('questionContact')?$('questionContact').value.trim():'';
    if(!category){status('qm','اختر تصنيف السؤال: عبادات أو معاملات أو عقيدة أو أسرة.',true);return;}
    if(contact.length>120){status('qm','وسيلة التواصل أطول من المسموح (120 حرفًا).',true);return;}
    var token='';
    if(siteKey()) {
      if(!await prepareTurnstile()) return;
      token=window.turnstile.getResponse(state.turnstileId)||'';
      if(!token){status('qm','أكمل التحقق الأمني قبل الإرسال.',true);return;}
    }
    button.disabled=true; status('qm','جارٍ إرسال السؤال للمراجعة…');
    try {
      var payload={question:question}; if(category) payload.category=category; if(contact) payload.contact=contact; if(token) payload.turnstileToken=token;
      var response=await fetch(api('/api/questions'),{method:'POST',headers:{'Content-Type':'application/json; charset=utf-8'},body:JSON.stringify(payload)});
      var result; try { result=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(await response.arrayBuffer())); }
      catch(e){throw new Error('حدث خطأ غير متوقع. حاول لاحقًا.');}
      if(!response.ok) throw new Error(result.error||'تعذر إرسال السؤال.');
      status('qm','وصل سؤالك إلى الشيخ على Telegram. سيطّلع عليه الشيخ بنفسه.');
    } catch(e) { status('qm',e instanceof TypeError?'تعذر الاتصال بالخدمة. تحقق من الإنترنت وحاول مجددًا.':e.message,true); }
    finally { if(window.turnstile&&state.turnstileId!==null)window.turnstile.reset(state.turnstileId); button.disabled=!$('questionConsent').checked; }
  }

  async function prepareSuggestionTurnstile() {
    if (!siteKey()) { status('suggestionTurnstileStatus','التحقق الأمني غير مهيأ. لا يمكن إرسال الاقتراح الآن.',true); return false; }
    $('suggestionTurnstile').hidden=false; $('suggestionTurnstileStatus').hidden=false;
    try {
      await loadTurnstile();
      if (state.suggestionTurnstileId===null) state.suggestionTurnstileId=window.turnstile.render($('suggestionTurnstile'),{
        sitekey:siteKey(),action:'suggestion',
        callback:function(){status('suggestionTurnstileStatus','اكتمل التحقق الأمني.');},
        'expired-callback':function(){status('suggestionTurnstileStatus','انتهت صلاحية التحقق. أعد التحقق.');},
        'error-callback':function(){status('suggestionTurnstileStatus','تعذر إكمال التحقق الأمني.',true);}
      });
      return true;
    } catch(e) { status('suggestionTurnstileStatus','تعذر تحميل التحقق الأمني. حاول مجددًا.',true); return false; }
  }
  async function sendSuggestion() {
    var button=$('sendSuggestionBtn');
    var title=$('suggestionTitle').value.trim();
    var description=$('suggestionDescription').value.trim();
    var category=$('suggestionCategory').value;
    if(title.length<4||title.length>120){status('suggestionStatus','اكتب عنوانًا بين 4 و120 حرفًا.',true);return;}
    if(description.length<10||description.length>3000){status('suggestionStatus','اكتب تفاصيل بين 10 و3000 حرف.',true);return;}
    var config=window.AHL_SUPABASE_CONFIG||{};
    if(!config.anonKey){status('suggestionStatus','إعداد الاتصال بالخدمة غير مكتمل. حاول لاحقًا.',true);return;}
    if(!await prepareSuggestionTurnstile()) return;
    var token=window.turnstile.getResponse(state.suggestionTurnstileId)||'';
    if(!token){status('suggestionStatus','أكمل التحقق الأمني قبل الإرسال.',true);return;}
    button.disabled=true; button.textContent='جارٍ إرسال الاقتراح…'; status('suggestionStatus','جارٍ إرسال اقتراحك بأمان…');
    try {
      var response=await fetch(api('/api/suggestions'),{
        method:'POST',
        headers:{'Content-Type':'application/json; charset=utf-8',apikey:config.anonKey},
        body:JSON.stringify({category:category,title:title,description:description,turnstileToken:token})
      });
      var result;
      try { result=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(await response.arrayBuffer())); }
      catch(e) { throw new Error('حدث خطأ غير متوقع. حاول لاحقًا.'); }
      if(!response.ok) throw new Error(result.error||'تعذر إرسال الاقتراح. حاول مجددًا.');
      status('suggestionStatus','تم إرسال اقتراحك بنجاح. شكرًا لمساهمتك في تطوير المجلس.');
      $('suggestionTitle').value=''; $('suggestionDescription').value='';
    } catch(e) {
      status('suggestionStatus',e instanceof TypeError?'تعذر الاتصال بالخدمة. تحقق من الإنترنت وحاول مجددًا.':e.message,true);
    } finally {
      if(window.turnstile&&state.suggestionTurnstileId!==null) window.turnstile.reset(state.suggestionTurnstileId);
      button.disabled=false; button.textContent='إرسال الاقتراح ←';
    }
  }

  /* Supabase client contract is provided by the generated authentication bundle. */
  /* The account row carries the two prayer-time preferences and nothing else;
     the dhikr counters are device-local (see app/v3/user-data-sync.js). */
  async function syncAccount(user,merge) {
    if(!user||!window.ahlAuth||!window.ahlAuth.configured)return;
    if(!window.ahlUserData||typeof window.ahlUserData.payload!=='function')return;
    status('syncStatus','جارٍ مزامنة طريقة حساب المواقيت…');
    try {
      var settings=merge?window.ahlUserData.settingsFrom(await window.ahlAuth.loadUserData(user.id)):{};
      if(merge&&settings.calculationMethod){$('calcMethod').value=settings.calculationMethod;store('ahl-athar-calculation-method',settings.calculationMethod);}
      if(merge&&settings.asrMadhab){$('asrMadhab').value=settings.asrMadhab;store('ahl-athar-asr-madhab',settings.asrMadhab);}
      if(!merge) await window.ahlAuth.saveUserData(user.id,window.ahlUserData.payload($('calcMethod').value,$('asrMadhab').value));
      renderAdhkar();updatePrayerTimes();status('syncStatus','تمت المزامنة. عدّادات الأذكار والموقع الدقيق محفوظان على هذا الجهاز فقط.');
    } catch(e) { status('syncStatus','تعذرت المزامنة: '+e.message,true); }
  }
  function scheduleSync() {
    if(!state.account||!window.ahlAuth||!window.ahlAuth.configured)return;
    clearTimeout(state.syncTimer);state.syncTimer=setTimeout(function(){syncAccount(state.account,false);},600);
  }
  /* A recovery link lands as /v3/#access_token=...&type=recovery. The panel must open from the
     URL itself, not only from the auth client's event, so it still appears if the client is slow,
     fails to load, or the link has expired. */
  function recoveryFromUrl() {
    // The hash and the query are checked separately: joining them can put one in the middle of
    // the other and hide the marker.
    return /(?:^|[#&?])type=recovery(?:$|[&#?])/.test(location.hash) ||
      /(?:^|[#&?])type=recovery(?:$|[&#?])/.test(location.search);
  }
  function recoveryErrorFromUrl() {
    var raw = location.hash || location.search;
    var match = raw.match(/error_description=([^&]+)/);
    return match ? decodeURIComponent(match[1].replace(/\+/g, ' ')) : '';
  }
  function clearRecoveryUrl() {
    try {
      if (!/(?:^|[#&?])type=recovery/.test(location.hash + location.search)) return;
      var search = location.search.replace(/([?&])(type|error|error_code|error_description)=[^&]*/g, '$1').replace(/[?&]$/, '');
      if (search === '?') search = '';
      history.replaceState(null, '', location.pathname + search);
    } catch (e) { /* the address bar is cosmetic; the panel already works */ }
  }
  function showRecoveryPanel(message) {
    state.recovery = true;
    var form = $('authForm'), signed = $('accountSignedIn');
    if (form) form.hidden = true;
    if (signed) signed.hidden = true;
    var panel = $('passwordResetPanel');
    if (panel) panel.hidden = false;
    if (message) status('authMessage', message);
    navigate('account');
    var focusTarget = $('newAuthPassword');
    if (focusTarget) try { focusTarget.focus(); } catch (e) { /* focus is a courtesy */ }
  }

  /* A supervisor who signs in here should not have to sign in again on /admin. The only thing
     that decides this is the server: /api/admin/session answers 200 for a supervisor and 403 for
     everyone else, so the entry can never be shown to the wrong person. The admin page shares the
     same saved session, so the link opens it already signed in. */
  var adminEntryChecked = null;
  async function refreshAdminEntry(user) {
    var entry = $('adminEntry');
    if (!entry) return;
    if (!user) { entry.hidden = true; adminEntryChecked = null; return; }
    if (adminEntryChecked === user.id) return;
    try {
      var token = window.ahlAuth && window.ahlAuth.getAccessToken ? await window.ahlAuth.getAccessToken() : null;
      if (!token) return;
      var response = await fetch(api('/api/admin/session'), { headers: { Authorization: 'Bearer ' + token }, credentials: 'omit' });
      if (!response.ok) { entry.hidden = true; return; }
      var data = await response.json().catch(function () { return null; });
      if (!data || !data.user || data.user.id !== user.id) { entry.hidden = true; return; }
      adminEntryChecked = user.id;
      entry.hidden = false;
    } catch (e) { entry.hidden = true; }
  }

  /* A failed health probe is not a missing config. The login form keeps working without that
     probe, so the notice says what actually happened instead of claiming the setup is broken. */
  function showAuthServiceNotice(on) {
    var box = $('authServiceNotice'); if (!box) return;
    box.hidden = !on;
    if (!on) { var text = $('authServiceNoticeText'); if (text) text.textContent = 'تعذّر التحقق من خدمة الحساب الآن، والإعداد موجود. تسجيل الدخول قد يشتغل عادي.'; }
  }
  function retryAuthService() {
    var button = $('authRetryBtn'), text = $('authServiceNoticeText');
    if (!window.ahlAuth || typeof window.ahlAuth.probe !== 'function') return;
    if (button) button.disabled = true;
    if (text) text.textContent = 'جارٍ التحقق من خدمة الحساب…';
    Promise.resolve(window.ahlAuth.probe()).then(function (ok) {
      if (button) button.disabled = false;
      if (ok) { showAuthServiceNotice(false); status('authMessage','خدمة الحساب متاحة. سجّل الدخول أو أنشئ حسابًا.'); }
      else if (text) text.textContent = 'خدمة الحساب لا تستجيب الآن. الإعداد موجود، والمشكلة في الاتصال أو في الخدمة نفسها.';
    }, function () {
      if (button) button.disabled = false;
      if (text) text.textContent = 'خدمة الحساب لا تستجيب الآن. جرّب تاني بعد شوية.';
    });
  }
  function accountState(info) {
    var form=$('authForm'), signed=$('accountSignedIn');
    if(!info.configured){state.account=null;$('authConfigMissing').hidden=false;form.hidden=true;signed.hidden=true;refreshAdminEntry(null);status('authMessage','الحسابات غير مفعّلة حاليًا.');return;}
    $('authConfigMissing').hidden=true;
    /* Only a notice: the form and the signed-in block stay exactly as the last real auth event left them. */
    if(info.event==='SERVICE_CHECK_FAILED'){showAuthServiceNotice(true);return;}
    showAuthServiceNotice(false);state.account=info.user;
    if(info.event==='PASSWORD_RECOVERY'){state.recovery=true;showRecoveryPanel('أدخل كلمة المرور الجديدة لإكمال الاستعادة.');return;}
    if(state.recovery){$('passwordResetPanel').hidden=false;form.hidden=true;signed.hidden=true;refreshAdminEntry(null);return;}
    $('passwordResetPanel').hidden=true;
    if(!info.user){form.hidden=false;signed.hidden=true;refreshAdminEntry(null);if(window.HaressMembers)window.HaressMembers.onAuth(null);if(window.HaressOwnedBooks)window.HaressOwnedBooks.onAuth(null);status('authMessage','سجّل الدخول أو أنشئ حسابًا بالبريد الإلكتروني.');return;}
    form.hidden=true;signed.hidden=false;$('accountEmail').textContent=info.user.email||'';
    status('authMessage','تسجيل الدخول محفوظ تلقائيًا على هذا الجهاز.');
    refreshAdminEntry(info.user);
    if(window.HaressMembers)window.HaressMembers.onAuth(info.user);
    if(window.HaressOwnedBooks)window.HaressOwnedBooks.onAuth(info.user);
    syncAccount(info.user,true);
  }
  /* The auth bundle (~224 KB) is loaded only when needed: a saved session, an auth link
     (recovery / confirmation) or the visitor opening the account tab. */
  var AUTH_SRC='/auth-client.js?v=20261224-session2';
  function loadAuthClient() {
    if(window.ahlAuth)return Promise.resolve(window.ahlAuth);
    if(state.authLoad)return state.authLoad;
    state.authLoad=new Promise(function(resolve,reject){
      var s=document.createElement('script');s.src=AUTH_SRC;
      s.onload=function(){window.ahlAuth?resolve(window.ahlAuth):reject(new Error('auth'));};
      s.onerror=function(){reject(new Error('auth'));};
      document.head.appendChild(s);
    }).catch(function(e){state.authLoad=null;throw e;});
    return state.authLoad;
  }
  function startAuth() {
    if(state.authStarted)return;state.authStarted=true;
    status('authMessage','جارٍ تحميل تسجيل الدخول…');
    loadAuthClient().then(function(auth){auth.init(accountState);})
      .catch(function(){state.authStarted=false;status('authMessage','تعذر تحميل مكتبة تسجيل الدخول.',true);});
  }
  function authNeededNow() {
    try{
      var storage=safeStorage();
      if(storage)for(var i=0;i<storage.length;i++){var k=storage.key(i);if(k&&k.indexOf('ahl-athar-auth')===0)return true;}
    }catch(e){}
    return /(?:^|[#&?])(?:access_token|refresh_token|code|error_code|type)=/.test(location.hash+location.search);
  }
  function initAuth() {
    renderAuthProviders();
    var retryService = $('authRetryBtn');
    if (retryService) retryService.addEventListener('click', retryAuthService);
    if(recoveryFromUrl()){startAuth();showRecoveryPanel('فتحت رابط الاستعادة.');}
    else if(recoveryErrorFromUrl()){showRecoveryPanel('انتهت صلاحية رابط الاستعادة أو استُخدم من قبل. اطلب رابطًا جديدًا.');$('recoveryRetryBtn').hidden=false;if(siteKey())prepareRecoveryTurnstile();}
    window.addEventListener('haress-v3:navigate',function(event){if(event.detail==='account'){renderAuthProviders();startAuth();}});
    document.addEventListener('click',function(event){
      var t=event.target.closest&&event.target.closest('[data-v3-target="account"]');if(t)startAuth();
    });
    if(authNeededNow()){
      if(/(?:^|[#&?])(?:access_token|refresh_token|code|error_code|type)=/.test(location.hash+location.search))startAuth();
      else if(window.requestIdleCallback)requestIdleCallback(startAuth,{timeout:2500});else setTimeout(startAuth,1500);
    }
    // Sign-in options. Four cards are always visible, and each one tells the truth about itself.
    // The truth comes from the project's own public settings endpoint (/auth/v1/settings), which
    // lists exactly which providers are enabled, so a card can never drift out of sync with the
    // dashboard. A card is clickable only when its provider is on there.
    var providerHost = $('authOptions');
    var PROVIDER_COPY = {
      google: { label: 'الدخول بحساب Google', off: 'غير مفعّل بعد' },
      phone: { label: 'الدخول برقم الهاتف', off: 'قريبًا' },
      facebook: { label: 'الدخول بحساب Facebook', off: 'غير مفعّل بعد' },
      twitter: { label: 'الدخول بحساب X', off: 'بانتظار اعتماد بيانات X' }
    };
    function paintProvider(card, on, note) {
      card.setAttribute('data-state', on ? 'on' : 'off');
      card.setAttribute('aria-disabled', on ? 'false' : 'true');
      var text = card.querySelector('.auth-option-note');
      if (text) text.textContent = on ? 'متاح الآن' : (note || 'غير متاح');
      card.onclick = on ? function () {
        if (!window.ahlAuth || !window.ahlAuth.signInWithProvider) { status('authMessage', 'تسجيل الدخول بهذه الطريقة غير متاح الآن.', true); return; }
        var name = card.getAttribute('data-provider');
        status('authMessage', 'جارٍ التحويل إلى ' + ((PROVIDER_COPY[name] || {}).label || name) + '…');
        try { window.ahlAuth.signInWithProvider(name, location.origin + '/v3/'); }
        catch (error) { status('authMessage', 'تعذر بدء تسجيل الدخول: ' + error.message, true); }
      } : null;
    }
    function renderAuthProviders() {
      if (!providerHost) return;
      var cards = providerHost.querySelectorAll('[data-provider]');
      cards.forEach(function (card) {
        var copy = PROVIDER_COPY[card.getAttribute('data-provider')] || {};
        var label = card.querySelector('b');
        if (label && copy.label) label.textContent = copy.label;
      });
      var override = Array.isArray(window.AHL_AUTH_PROVIDERS) ? window.AHL_AUTH_PROVIDERS : null;
      if (override) { cards.forEach(function (card) { paintProvider(card, override.indexOf(card.getAttribute('data-provider')) >= 0); }); return; }
      var cfg = window.AHL_SUPABASE_CONFIG || {};
      if (!cfg.url || !cfg.anonKey) return;
      fetch(String(cfg.url).replace(/\/+$/, '') + '/auth/v1/settings', { headers: { apikey: cfg.anonKey }, credentials: 'omit' })
        .then(function (response) { return response.ok ? response.json() : null; })
        .then(function (data) {
          var external = (data && data.external) || {};
          cards.forEach(function (card) {
            var name = card.getAttribute('data-provider');
            var on = name === 'phone' ? data && data.phone === true : external[name] === true;
            paintProvider(card, on, (PROVIDER_COPY[name] || {}).off);
          });
        })
        .catch(function () {
          cards.forEach(function (card) { paintProvider(card, false, 'تعذر التحقق الآن'); });
        });
    }
    $('authForm').addEventListener('submit',async function(event){
      event.preventDefault();if(!$('authForm').reportValidity())return;
      var loginToken='';
      if(siteKey()){
        if(!await prepareSignupTurnstile())return;
        loginToken=window.turnstile.getResponse(state.signupTurnstileId)||'';
        if(!loginToken){status('authMessage','أكمل التحقق الأمني أولًا.',true);return;}
      }
      $('signInBtn').disabled=true;$('signUpBtn').disabled=true;status('authMessage','جارٍ تسجيل الدخول…');
      try{var result=siteKey()?await window.ahlAuth.signInGated($('authEmail').value.trim(),$('authPassword').value,loginToken):await window.ahlAuth.signIn($('authEmail').value.trim(),$('authPassword').value);if(result.error)throw result.error;status('authMessage','تم تسجيل الدخول.');}
      catch(e){status('authMessage','تعذر تسجيل الدخول: '+e.message,true);}
      finally{$('signInBtn').disabled=false;$('signUpBtn').disabled=false;if(window.turnstile&&state.signupTurnstileId!==null)window.turnstile.reset(state.signupTurnstileId);}
    });
    $('signUpBtn').addEventListener('click',async function(){
      if(!$('authForm').reportValidity())return;
      if(!$('signupConsent').checked){status('authMessage','وافق على الخصوصية والشروط أولًا لإنشاء الحساب.',true);$('signupConsent').focus();return;}
      var captcha='';
      if(siteKey()){
        if(!await prepareSignupTurnstile())return;
        captcha=window.turnstile.getResponse(state.signupTurnstileId)||'';
        if(!captcha){status('authMessage','أكمل التحقق الأمني أولًا.',true);return;}
      }
      $('signInBtn').disabled=true;$('signUpBtn').disabled=true;status('authMessage','جارٍ إنشاء الحساب…');
      try{var result=siteKey()?await window.ahlAuth.signUpGated($('authEmail').value.trim(),$('authPassword').value,captcha):await window.ahlAuth.signUp($('authEmail').value.trim(),$('authPassword').value,captcha);if(result.error)throw result.error;
        status('authMessage',(result.data&&result.data.session)?'تم إنشاء الحساب وتسجيل الدخول.':'تم إنشاء الحساب. افتح رسالة البريد لتأكيد العنوان ثم سجّل الدخول.');}
      catch(e){status('authMessage','تعذر إنشاء الحساب: '+e.message,true);}
      finally{$('signInBtn').disabled=false;$('signUpBtn').disabled=false;if(window.turnstile&&state.signupTurnstileId!==null)window.turnstile.reset(state.signupTurnstileId);}
    });
    $('signupConsent').addEventListener('change',function(){if(this.checked&&siteKey())prepareSignupTurnstile();});
    $('authForm').addEventListener('focusin',function(){if(siteKey()&&state.signupTurnstileId===null)prepareSignupTurnstile();});
    $('resetPasswordBtn').addEventListener('click',async function(){
      var email=$('authEmail').value.trim();
      if(!email||!$('authEmail').checkValidity()){status('authMessage','أدخل بريدك الإلكتروني الصحيح أولًا.',true);$('authEmail').focus();return;}
      var captcha=await authRecoveryToken(false);if(captcha===null)return;
      $('resetPasswordBtn').disabled=true;
      try{var result=await window.ahlAuth.requestPasswordReset(email,captcha);if(result.error)throw result.error;status('authMessage','إذا كان البريد مسجلًا، فستصلك رسالة استعادة كلمة المرور.');}
      catch(e){status('authMessage','تعذر إرسال رابط الاستعادة: '+e.message,true);}
      finally{$('resetPasswordBtn').disabled=false;if(window.turnstile&&state.signupTurnstileId!==null)window.turnstile.reset(state.signupTurnstileId); }
    });
    $('updatePasswordBtn').addEventListener('click',async function(){
      var password=$('newAuthPassword').value, again=$('newAuthPassword2').value;
      if(password.length<8){status('authMessage','كلمة المرور يجب ألا تقل عن 8 أحرف.',true);$('newAuthPassword').focus();return;}
      if(password!==again){status('authMessage','الكلمتان غير متطابقتين. أعد كتابة التأكيد.',true);$('newAuthPassword2').focus();return;}
      $('updatePasswordBtn').disabled=true;status('authMessage','جارٍ حفظ كلمة المرور…');
      try{
        var result=await window.ahlAuth.updatePassword(password);
        if(result.error)throw result.error;
        state.recovery=false;clearRecoveryUrl();
        $('passwordResetPanel').hidden=true;$('newAuthPassword').value='';$('newAuthPassword2').value='';$('recoveryRetryBtn').hidden=true;
        var user=(result.data&&result.data.user)||state.account;
        if(user){$('accountSignedIn').hidden=false;$('authForm').hidden=true;$('accountEmail').textContent=user.email||'';state.account=user;refreshAdminEntry(user);syncAccount(user,true);}
        else{$('authForm').hidden=false;}
        status('authMessage','تم تحديث كلمة المرور. يمكنك الدخول بها الآن.');
      }catch(e){
        $('recoveryRetryBtn').hidden=false;
        if(siteKey())prepareRecoveryTurnstile();
        status('authMessage','تعذر تحديث كلمة المرور: '+e.message+' — إن انتهت صلاحية الرابط فاطلب رابطًا جديدًا.',true);
      }
      finally{$('updatePasswordBtn').disabled=false;}
    });
    $('recoveryRetryBtn').addEventListener('click',async function(){
      var email=(state.account&&state.account.email)||$('authEmail').value.trim();
      if(!email){status('authMessage','اكتب بريدك الإلكتروني في حقل البريد أولًا.',true);$('authForm').hidden=false;$('authEmail').focus();return;}
      var captcha=await authRecoveryToken(true);if(captcha===null)return;
      $('recoveryRetryBtn').disabled=true;
      try{var result=await window.ahlAuth.requestPasswordReset(email,captcha);if(result.error)throw result.error;status('authMessage','إذا كان البريد مسجلًا، فستصلك رسالة استعادة جديدة.');}
      catch(e){status('authMessage','تعذر إرسال رابط الاستعادة: '+e.message,true);}
      finally{$('recoveryRetryBtn').disabled=false;if(window.turnstile&&state.recoveryTurnstileId!==null)window.turnstile.reset(state.recoveryTurnstileId); }
    });
    $('signOutBtn').addEventListener('click',async function(){
      refreshAdminEntry(null);status('authMessage','جارٍ تسجيل الخروج…');try{var result=await window.ahlAuth.signOut();if(result.error)throw result.error;status('authMessage','تم تسجيل الخروج.');}
      catch(e){status('authMessage','تعذر تسجيل الخروج: '+e.message,true);}
    });
  }

  /* Support, clipboard, sharing and install */
  window.copySupportNumber = async function(button) {
    var number=button&&button.getAttribute('data-support-number');if(!number)return;
    var feedback=button.parentElement&&button.parentElement.parentElement.querySelector('.copy-feedback');
    try{await navigator.clipboard.writeText(number);if(feedback)feedback.textContent='تم نسخ رقم إنستا باي.';}
    catch(e){if(feedback)feedback.textContent='تعذر النسخ. يمكنك نسخ الرقم يدويًا.';}
  };
  document.addEventListener('click', function (event) {
    var link = event.target.closest && event.target.closest('[data-scroll-to]'); if (!link) return;
    var el = document.getElementById(link.getAttribute('data-scroll-to')); if (!el) return;
    event.preventDefault();
    el.setAttribute('tabindex', '-1');
    el.scrollIntoView({ behavior: reduced ? 'auto' : 'smooth', block: 'center' });
    if (event.detail === 0) el.focus({ preventScroll: true });
  });
  document.addEventListener('click', function (event) {
    var btn = event.target.closest && event.target.closest('[data-reveal-number]'); if (!btn) return;
    var scope = btn.parentElement, target = scope.querySelector('.reveal-target');
    var box = btn.nextElementSibling && btn.nextElementSibling.classList.contains('reveal-box') ? btn.nextElementSibling : scope;
    target = box.querySelector('.reveal-target'); if (!target) return;
    target.textContent = btn.getAttribute('data-reveal-number'); target.hidden = false;
    box.querySelectorAll('[hidden]').forEach(function (n) { n.hidden = false; });
    if (box.hidden) box.hidden = false;
    btn.setAttribute('aria-expanded', 'true'); btn.hidden = true;
  });
  window.copyQ = async function() {
    var value=$('qt').value;if(!value){status('qm','اكتب سؤالك أولًا.');return;}
    try{await navigator.clipboard.writeText(value);status('qm','تم نسخ السؤال.');}
    catch(e){status('qm','تعذر نسخ السؤال. تحقق من إذن الحافظة.',true);}
  };
  window.share = async function() {
    try{if(navigator.share)await navigator.share({title:'استراحة أهل الأثر',url:location.href});
      else {await navigator.clipboard.writeText(location.href);status('prayerDate','تم نسخ رابط المجلس.');}}
    catch(e){if(e.name!=='AbortError')status('prayerDate','تعذرت مشاركة التطبيق.',true);}
  };
  window.addEventListener('beforeinstallprompt',function(event){event.preventDefault();state.installPrompt=event;$('inst').hidden=false;});
  window.install = async function() {
    if(!state.installPrompt)return;
    state.installPrompt.prompt();await state.installPrompt.userChoice;state.installPrompt=null;$('inst').hidden=true;
  };

  function init() {
    renderSchedule(); updateScheduleClock(); Promise.all([loadLectures(), loadLibrary()]);
    $('calcMethod').value=readStore('ahl-athar-calculation-method')||'auto';
    $('asrMadhab').value=readStore('ahl-athar-asr-madhab')||'shafi';
    state.location = locationSource()==='manual' ? loadLocation() : null;
    if(state.location){
      var savedPlace = prayerPlaces() ? prayerPlaces().byId(readStore(LOCATION_PLACE_KEY)) : null;
      if(savedPlace){state.locationLabel=placeLabel(savedPlace);if(savedPlace.timezone)setTimezone(savedPlace.timezone);if($('cityChoice'))$('cityChoice').value=savedPlace.id;}
      $('latitude').value=state.location.latitude;$('longitude').value=state.location.longitude;updateLocationStatus('الموقع المحفوظ');
    }
    else detectAutoLocation();
    $('calcMethod').addEventListener('change',function(){store('ahl-athar-calculation-method',this.value);updatePrayerTimes();scheduleSync();});
    $('asrMadhab').addEventListener('change',function(){store('ahl-athar-asr-madhab',this.value);updatePrayerTimes();scheduleSync();});
    if ($('prayerToday') && $('prayerTomorrow')) {
      $('prayerToday').addEventListener('click',function(){setPrayerDay(0);});
      $('prayerTomorrow').addEventListener('click',function(){setPrayerDay(1);});
    }
    $('saveLocation').addEventListener('click',saveLocation);$('locateBtn').addEventListener('click',locate);$('qiblaLocateBtn').addEventListener('click',locate);$('compassBtn').addEventListener('click',startCompass);
    if($('autoLocationBtn'))$('autoLocationBtn').addEventListener('click',useAutoLocation);
    fillCityChoices();
    if($('cityChoice'))$('cityChoice').addEventListener('change',function(){ if(this.value) chooseCity(this.value); });
    $('morningBtn').addEventListener('click',function(){selectPeriod('morning');});$('eveningBtn').addEventListener('click',function(){selectPeriod('evening');});
    $('librarySearch').addEventListener('input',function(){ $('librarySearchClear').disabled=!this.value; scheduleLibrarySearch(); syncLibrarySearchUrl(); });
    $('librarySearchClear').addEventListener('click',function(){ $('librarySearch').value=''; this.disabled=true; applyLibrarySearch(); syncLibrarySearchUrl(); $('librarySearch').focus(); });
    ['libraryCategoryFilter','librarySheikhFilter','librarySort'].forEach(function(id){ $(id).addEventListener('change',function(){applyLibrarySearch();}); });
    /* «/» يفتح البحث من أي مكان في الصفحة، و«Esc» داخل الحقل يمسحه. */
    document.addEventListener('keydown',function(event){
      var target=event.target,tag=target&&target.tagName?String(target.tagName).toLowerCase():'';
      if(event.key!=='/'||event.ctrlKey||event.metaKey||event.altKey)return;
      if(tag==='input'||tag==='textarea'||tag==='select'||(target&&target.isContentEditable))return;
      var field=$('librarySearch');if(!field)return;
      event.preventDefault();
      var fold=field.closest?field.closest('details'):null;if(fold)fold.open=true;
      field.focus();
    });
    $('librarySearch').addEventListener('keydown',function(event){
      if(event.key!=='Escape'||!this.value)return;
      this.value='';if($('librarySearchClear'))$('librarySearchClear').disabled=true;
      applyLibrarySearch();syncLibrarySearchUrl();
    });
    restoreLibrarySearch();
    openLibraryFromHash();
    window.addEventListener('hashchange', openLibraryFromHash);
    initLibraryPlayer();
    window.addEventListener('pagehide', closeMediaPlayer);
    $('questionConsent').addEventListener('change',function(){ $('sendQuestionBtn').disabled=!this.checked;if(this.checked&&siteKey())prepareTurnstile();if(!this.checked&&window.turnstile&&state.turnstileId!==null)window.turnstile.reset(state.turnstileId);});
    $('sendQuestionBtn').addEventListener('click',sendQuestion);
    $('sendSuggestionBtn').addEventListener('click',sendSuggestion);
    $('adhanUrl').value=readStore('ahl-athar-adhan-url')||'';
    $('saveAdhan').addEventListener('click',function(){
      try{var url=new URL($('adhanUrl').value.trim());if(url.protocol!=='https:')throw new Error('protocol');
        store('ahl-athar-adhan-url',url.href);$('adhanAudio').src=url.href;$('adhanAudio').load();status('audioStatus','حُفظ الرابط. هيشتغل لوحده وقت الأذان.');
      }catch(e){status('audioStatus','أدخل رابط HTTPS صحيحًا لتسجيل الأذان.',true);}
    });
    $('adhanAudio').addEventListener('error',function(){status('audioStatus','تعذر تحميل تسجيل الأذان.',true);});
    $('adhanAudio').addEventListener('play',function(){status('audioStatus','يُشغّل التسجيل الآن.');});
    renderAdhkar(); updatePrayerTimes(); updateQibla(); initRadio(); initAuth();
    setInterval(updateScheduleClock,1000);setInterval(updatePrayerCountdown,1000);setInterval(updatePrayerTimes,60000);
    if(document.documentElement.getAttribute('data-haress-reader')!=='true' && 'serviceWorker' in navigator) navigator.serviceWorker.register('/v3/sw.js',{scope:'/v3/'}).catch(function(){});
    track('page', location.pathname || '/v3/');
    document.body.classList.add('v3-ready');
    var opening=document.querySelector('.opening');if(opening&&!reduced)opening.classList.add('is-revealed');
    window.dispatchEvent(new CustomEvent('haress-v3:ready'));
  }
  if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',init,{once:true});else init();
  window.HaressV3Runtime={navigate:navigate,loadLibrary:loadLibrary,renderAdhkar:renderAdhkar,refreshLibrarySearch:refreshLibrarySearchView};
})();
