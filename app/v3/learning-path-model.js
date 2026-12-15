(function (root) {
  'use strict';
  /* مسار تعلّم تجريبي: سلسلة واحدة موجودة على القناة، مرتّبة بأرقام دروسها،
   وتقدّم محفوظ على الجهاز. المنطق هنا نقي بلا DOM حتى يُختبر وحده. */
  var PILOT = {
    id: 'manahij',
    series: 'manahij',
    title: 'مسار أصول التفسير',
    short: 'مناهج البيان',
    summary: 'سبعة دروس في أصول التفسير وقواعد فهم القرآن، شرح مقدمة ابن تيمية.'
  };
  var YOUTUBE_ID = /^[A-Za-z0-9_-]{11}$/;

  /* خطوة واحدة من عنصر أرشيف: تحتاج معرّف يوتيوب ورقم درس. غير ذلك لا يدخل المسار. */
  function stepOf(item) {
    var id = String((item && item.id) || '');
    var videoId = String((item && item.youtubeId) || '');
    if (!YOUTUBE_ID.test(videoId) && id.indexOf('youtube:') === 0) videoId = id.slice(8);
    /* الأرشيف العام يرسل معرّف الفيديو وحده، وبطاقات المكتبة ترسله بادئةً بـyoutube: */
    if (!YOUTUBE_ID.test(videoId) && YOUTUBE_ID.test(id)) videoId = id;
    if (!YOUTUBE_ID.test(videoId)) return null;
    var episode = Number(item && item.episode);
    if (!(episode > 0)) return null;
    return {
      episode: episode,
      videoId: videoId,
      title: String(item.title || '').trim() || 'الدرس ' + episode,
      durationSeconds: Number(item.durationSeconds) > 0 ? Number(item.durationSeconds) : 0,
      href: '/v3/lesson/youtube-' + videoId
    };
  }

  /* خطوات المسار من أرشيف السلسلة: مرتّبة بالرقم، ورقم مكرر واحد فقط يُحتفظ بأوله. */
  function stepsOf(items, seriesId) {
    var wanted = String(seriesId || PILOT.series);
    var seen = {};
    var out = [];
    (Array.isArray(items) ? items : []).forEach(function (item) {
      if (!item || String(item.series || '') !== wanted) return;
      var step = stepOf(item);
      if (!step || seen[step.episode]) return;
      seen[step.episode] = true;
      out.push(step);
    });
    return out.sort(function (a, b) { return a.episode - b.episode; });
  }

  function parseProgress(raw) {
    var data = null;
    try { data = typeof raw === 'string' ? JSON.parse(raw) : raw; } catch (error) { data = null; }
    var done = [];
    if (data && Array.isArray(data.done)) {
      data.done.forEach(function (value) {
        var n = Number(value);
        if (n > 0 && done.indexOf(n) < 0) done.push(n);
      });
    }
    return { done: done.sort(function (a, b) { return a - b; }) };
  }

  function serializeProgress(progress) {
    var done = (progress && Array.isArray(progress.done) ? progress.done : [])
      .map(Number).filter(function (n) { return n > 0; });
    return JSON.stringify({ version: 1, done: done });
  }

  function markDone(progress, episode) {
    var parsed = parseProgress(progress);
    var n = Number(episode);
    if (n > 0 && parsed.done.indexOf(n) < 0) parsed.done.push(n);
    parsed.done.sort(function (a, b) { return a - b; });
    return parsed;
  }

  function isDone(progress, episode) {
    return parseProgress(progress).done.indexOf(Number(episode)) >= 0;
  }

  function doneCount(steps, progress) {
    var done = parseProgress(progress).done;
    return (Array.isArray(steps) ? steps : []).filter(function (step) {
      return done.indexOf(step.episode) >= 0;
    }).length;
  }

  /* أول خطوة لم تُعلَّم. كل الخطوات معلّمة تعود null. */
  function nextStep(steps, progress) {
    var done = parseProgress(progress).done;
    var list = Array.isArray(steps) ? steps : [];
    for (var i = 0; i < list.length; i += 1) {
      if (done.indexOf(list[i].episode) < 0) return list[i];
    }
    return null;
  }

  /* الخطوة التي بعد خطوة معيّنة، أو null لو كانت الأخيرة. */
  function stepAfter(steps, episode) {
    var list = Array.isArray(steps) ? steps : [];
    var n = Number(episode);
    for (var i = 0; i < list.length; i += 1) {
      if (list[i].episode === n) return i + 1 < list.length ? list[i + 1] : null;
    }
    return null;
  }

  function toArabic(value) {
    return String(value).replace(/[0-9]/g, function (digit) { return '٠١٢٣٤٥٦٧٨٩'[Number(digit)]; });
  }

  function hoursLabel(hours) {
    if (hours === 1) return 'ساعة';
    if (hours === 2) return 'ساعتين';
    return toArabic(hours) + ' ساعات';
  }

  function durationLabel(seconds) {
    var total = Math.round(Number(seconds) / 60);
    if (!(total > 0)) return '';
    var hours = Math.floor(total / 60);
    var minutes = total % 60;
    if (!hours) return toArabic(minutes) + ' دقيقة';
    if (!minutes) return hoursLabel(hours);
    return hoursLabel(hours) + ' و' + toArabic(minutes) + ' دقيقة';
  }

  /* صورة الغلاف من يوتيوب: نفس مصدر بطاقة الفيديو في الموقع، بلا مفتاح ولا واجهة برمجية. */
  function thumbUrl(videoId) {
    var id = String(videoId || '');
    if (!YOUTUBE_ID.test(id)) return '';
    return 'https://i.ytimg.com/vi/' + encodeURIComponent(id) + '/hqdefault.jpg';
  }

  /* العنوان القصير الذي يظهر تحت الصورة: رقم الدرس واسم السلسلة. */
  function lessonLabel(step) {
    var episode = Number(step && step.episode);
    if (!(episode > 0)) return '';
    return 'الدرس ' + toArabic(episode) + ' · ' + PILOT.short;
  }

  function progressLabel(steps, progress) {
    var total = Array.isArray(steps) ? steps.length : 0;
    var done = doneCount(steps, progress);
    return 'كمّلت ' + toArabic(done) + ' من ' + toArabic(total);
  }

  var api = {
    PILOT: PILOT,
    stepOf: stepOf,
    stepsOf: stepsOf,
    parseProgress: parseProgress,
    serializeProgress: serializeProgress,
    markDone: markDone,
    isDone: isDone,
    doneCount: doneCount,
    nextStep: nextStep,
    stepAfter: stepAfter,
    durationLabel: durationLabel,
    thumbUrl: thumbUrl,
    lessonLabel: lessonLabel,
    progressLabel: progressLabel,
    toArabic: toArabic
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (root) root.HaressLearningPath = api;
})(typeof window !== 'undefined' ? window : globalThis);
