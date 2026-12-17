(function (root) {
  'use strict';
  /* منطق فيد الريلز: تنقية صفوف الخادم، التنقل بين الريلز، وتنسيق التاريخ والمدة.
     نقي بلا DOM حتى يُختبر وحده، وapp/v3/reels.js هو الذي يبني الصفحة. */
  var YOUTUBE_ID = /^[A-Za-z0-9_-]{11}$/;
  var PAGE_TOKEN = /^[A-Za-z0-9_-]{1,100}$/;
  /* كم ريل قبل آخر المحمَّل نطلب الصفحة التالية، حتى لا يقف الزائر على آخر بطاقة. */
  var FETCH_AHEAD = 4;

  function arabicDigits(value) {
    return String(value == null ? '' : value).replace(/[0-9]/g, function (digit) {
      return '٠١٢٣٤٥٦٧٨٩'[Number(digit)];
    });
  }

  function thumbUrl(id) {
    return 'https://i.ytimg.com/vi/' + id + '/maxresdefault.jpg';
  }

  /* لو ماكس ريز مش موجود للفيديو، صورة القناة القياسية بدلها. */
  function thumbFallback(id) {
    return 'https://i.ytimg.com/vi/' + id + '/hqdefault.jpg';
  }

  function lessonHref(id) {
    return '/v3/lesson/youtube-' + id;
  }

  /* المشغّل داخل الموقع. لا يُنشأ إلا عند الضغط على «شغّل»، فالصفحة لا تحمّل مشغّلًا
     لكل ريل مرة واحدة، والسحب فوق منطقة الفيديو يظل يعمل قبل التشغيل. */
  function embedUrl(id, autoplay) {
    if (!YOUTUBE_ID.test(String(id || ''))) return '';
    return 'https://www.youtube-nocookie.com/embed/' + id +
      '?rel=0&playsinline=1&modestbranding=1' + (autoplay ? '&autoplay=1' : '');
  }

  /* صف واحد من الخادم إلى ريل جاهز للعرض، أو null لو لم يكن فيديو حقيقي من القناة. */
  function reelOf(item) {
    if (!item || typeof item !== 'object') return null;
    var id = String(item.id || '');
    if (!YOUTUBE_ID.test(id)) return null;
    var title = String(item.title || '').replace(/\s+/g, ' ').trim();
    if (!title || /^(Private|Deleted) video$/i.test(title)) return null;
    var thumbnail = String(item.thumbnail || '');
    if (!/^https:\/\/[a-z0-9.-]+\//i.test(thumbnail)) thumbnail = thumbUrl(id);
    var duration = Math.floor(Number(item.durationSeconds));
    return {
      id: id,
      title: title,
      published: String(item.published || ''),
      durationSeconds: Number.isFinite(duration) && duration > 0 ? duration : 0,
      thumbnail: thumbnail,
      lesson: lessonHref(id),
      url: 'https://www.youtube.com/watch?v=' + id
    };
  }

  /* ردّ /api/reels كما هو، مع إسقاط أي صف مكرر أو غير صالح. */
  function parsePayload(json) {
    var out = { ok: false, items: [], nextPageToken: '', error: '' };
    if (!json || typeof json !== 'object') return out;
    out.ok = json.ok === true;
    out.error = typeof json.error === 'string' ? json.error : '';
    var token = String(json.nextPageToken || '');
    out.nextPageToken = PAGE_TOKEN.test(token) ? token : '';
    var seen = Object.create(null);
    (Array.isArray(json.items) ? json.items : []).forEach(function (row) {
      var reel = reelOf(row);
      if (!reel || seen[reel.id]) return;
      seen[reel.id] = true;
      out.items.push(reel);
    });
    return out;
  }

  function clampIndex(index, total) {
    var count = Math.max(0, Math.floor(Number(total) || 0));
    var value = Math.floor(Number(index) || 0);
    if (!count) return 0;
    if (value < 0) return 0;
    if (value > count - 1) return count - 1;
    return value;
  }

  function step(index, delta, total) {
    return clampIndex(clampIndex(index, total) + Math.trunc(Number(delta) || 0), total);
  }

  function shouldFetchMore(index, total) {
    var count = Math.max(0, Math.floor(Number(total) || 0));
    if (!count) return false;
    return clampIndex(index, count) >= count - FETCH_AHEAD;
  }

  function positionLabel(index, total) {
    var count = Math.max(0, Math.floor(Number(total) || 0));
    if (!count) return '';
    return arabicDigits(clampIndex(index, count) + 1) + ' من ' + arabicDigits(count);
  }

  /* التاريخ كما يقرأه الزائر بالعربية، ولو تعذّر التنسيق يبقى الميلادي. */
  function formatDate(value) {
    var time = Date.parse(String(value == null ? '' : value));
    if (!Number.isFinite(time)) return '';
    try {
      return new Intl.DateTimeFormat('ar-EG', { day: 'numeric', month: 'long', year: 'numeric' }).format(new Date(time));
    } catch (error) {
      return new Date(time).toISOString().slice(0, 10);
    }
  }

  function durationLabel(seconds) {
    var total = Math.floor(Number(seconds));
    if (!Number.isFinite(total) || total <= 0) return '';
    var hours = Math.floor(total / 3600);
    var minutes = Math.floor((total % 3600) / 60);
    var rest = total % 60;
    var pad = function (part) { return String(part).padStart(2, '0'); };
    return hours ? hours + ':' + pad(minutes) + ':' + pad(rest) : minutes + ':' + pad(rest);
  }

  /* سطر واحد تحت العنوان: التاريخ والمدة، وكل مجهول يُحذف ولا يُختلق. */
  function metaLine(reel) {
    var parts = [];
    var date = formatDate(reel && reel.published);
    if (date) parts.push(date);
    var length = durationLabel(reel && reel.durationSeconds);
    if (length) parts.push('المدة ' + arabicDigits(length));
    return parts.join(' · ');
  }

  var api = {
    FETCH_AHEAD: FETCH_AHEAD,
    arabicDigits: arabicDigits,
    thumbUrl: thumbUrl,
    thumbFallback: thumbFallback,
    lessonHref: lessonHref,
    embedUrl: embedUrl,
    reelOf: reelOf,
    parsePayload: parsePayload,
    clampIndex: clampIndex,
    step: step,
    shouldFetchMore: shouldFetchMore,
    positionLabel: positionLabel,
    formatDate: formatDate,
    durationLabel: durationLabel,
    metaLine: metaLine
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (root) root.HaressReels = api;
})(typeof window !== 'undefined' ? window : globalThis);
