/* "عظماء الإسلام". Shown to all visitors; ?greats=preview also opens it on load.
   Public YouTube videos from the sheikh's own channel, shown as a grid of episode cards. No lock, no storage,
   no API calls: each card shows the video's own YouTube cover image (i.ytimg.com), the episode's real length in
   the corner of that image, and every episode plays inside the site in the same video modal the library uses,
   so the visitor is never sent away to YouTube. If that modal is unavailable for any reason, the episode opens
   on YouTube instead. */
(function () {
  'use strict';
  /* عدّاد الحلقات يُكتب بالأرقام العربية مثل بقية الصفحة؛ الدالة محلية هنا حتى لا تعتمد على نطاق وحدة أخرى. */
  function arDigits(value) { return String(value).replace(/[0-9]/g, function (d) { return '٠١٢٣٤٥٦٧٨٩'[Number(d)]; }); }
  /* لكل حلقة ثلاثة أشياء: العنوان الكامل كما هو على يوتيوب (يُقرأ في aria-label وفي نافذة الفيديو)،
     والاسم القصير الذي يظهر على البطاقة (اسم الشخصية وحده، بلا شرح ولا «رحمه الله»)،
     والمدة الحقيقية بالثواني مأخوذة من صفحة الفيديو نفسها على يوتيوب — لا تقدير من العنوان. */
  var EPISODES = [
  {
    "id": "lCNSMeE23Eo",
    "name": "الشيخ أحمد ديدات",
    "duration": 2954,
    "title": "عظماء الإسلام: الشيخ أحمد ديدات رحمه الله تعالى"
  },
  {
    "id": "_kH5NhDVCD8",
    "name": "عبد الرحمن بن عوف",
    "duration": 6557,
    "title": "عظماء الإسلام: عبد الرحمن بن عوف (مؤسس علم الاقتصاد الإسلامي)"
  },
  {
    "id": "nvjgDVBpt3Q",
    "name": "محمد بن أمية",
    "duration": 9507,
    "title": "عظماء الإسلام: محمد بن أمية"
  },
  {
    "id": "B4vw62N--KI",
    "name": "هارون الرشيد",
    "duration": 5079,
    "title": "عظماء الإسلام: هارون الرشيد",
    "tight": true
  },
  {
    "id": "eRZOk_QYDNM",
    "name": "الإمام أحمد بن حنبل",
    "duration": 9717,
    "title": "عظماء الإسلام: الإمام أحمد بن حنبل"
  },
  {
    "id": "2AdnfMgdiQ8",
    "name": "نور الدين زنكي",
    "duration": 2348,
    "title": "عظماء الإسلام: نور الدين زنكي الشهيد"
  },
  {
    "id": "VXQM7ciy1ns",
    "name": "أحمد بن فضلان",
    "duration": 4814,
    "title": "عظماء الإسلام: المحارب الثالث عشر أحمد بن فضلان"
  },
  {
    "id": "F-eq-FmsDdI",
    "name": "العبادلة الأربعة",
    "duration": 5169,
    "title": "عظماء الإسلام: العبادلة الأربعة",
    "tight": true
  },
  {
    "id": "Y7T7Q7FVoPE",
    "name": "محمد علي جناح",
    "duration": 3723,
    "title": "عظماء الإسلام: محمد علي جناح"
  },
  {
    "id": "CCzEzza2WQ8",
    "name": "المخلفون الثلاثة",
    "duration": 5526,
    "title": "عظماء الإسلام: المخلفون الثلاثة"
  },
  {
    "id": "Z8M8Pq5K4iE",
    "name": "أورانج زايب",
    "duration": 4612,
    "title": "عظماء الإسلام: أورانج زايب عالم قير"
  }
];
  var PLAY_ICON = '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M9 6.05v11.9c0 .57.62.92 1.11.63l9.35-5.95a.74.74 0 0 0 0-1.26L10.11 5.42A.74.74 0 0 0 9 6.05Z"/></svg>';
  /* صورة الغلاف هي صورة الحلقة نفسها على يوتيوب؛ لا واجهة برمجية ولا مفتاح ولا طلب إلى حساب. */
  function thumbUrl(id) { return 'https://i.ytimg.com/vi/' + encodeURIComponent(id) + '/hqdefault.jpg'; }
  /* المدة كساعة:دقيقة:ثانية، أو دقيقة:ثانية لما تقل عن ساعة — بأرقام لاتينية كساعة مشغّل الفيديو في الموقع. */
  function durationText(seconds) {
    var total = Math.round(Number(seconds));
    if (!isFinite(total) || total <= 0) return '';
    var h = Math.floor(total / 3600), m = Math.floor((total % 3600) / 60), s = total % 60;
    var ss = s < 10 ? '0' + s : String(s);
    if (h > 0) return h + ':' + (m < 10 ? '0' + m : String(m)) + ':' + ss;
    return m + ':' + ss;
  }
  function enabled() { return true; }
  function previewFlag() {
    try { return new URLSearchParams(location.search).get('greats') === 'preview'; } catch (e) { return false; }
  }
  /* التشغيل جوّه الموقع: نافذة الفيديو نفسها التي تستعملها المكتبة (مشغّل يوتيوب المضمّن). */
  function openEpisode(item, opener) {
    var modal = typeof window !== 'undefined' ? window.HaressVideoModal : null;
    if (modal && typeof modal.open === 'function') { modal.open({ youtubeId: item.id, title: item.title }, opener); return; }
    try { window.open('https://www.youtube.com/watch?v=' + item.id, '_blank', 'noopener'); } catch (e) {}
  }
  /* اسم الشخصية وحده تحت الصورة؛ «عظماء الإسلام» عنوان القسم كله فلا يتكرر على كل بطاقة،
     والشرح الطويل («مؤسس علم الاقتصاد الإسلامي») و«رحمه الله» مكانهما aria-label ونافذة الفيديو. */
  function episodeName(item) {
    if (item && item.name) return String(item.name);
    var name = String((item && item.title) || '').replace(/^\s*عظماء\s*الإسلام\s*[:：]\s*/, '').trim();
    return name || String((item && item.title) || '');
  }
  function card(item, index) {
    var b = document.createElement('button');
    b.type = 'button';
    b.className = 'greats-btn';
    var length = durationText(item.duration);
    b.setAttribute('aria-label', 'تشغيل الحلقة داخل الموقع: ' + item.title + (length ? ' — المدة ' + length : ''));
    var thumb = document.createElement('span'); thumb.className = 'greats-thumb';
    /* حلقتان غلافهما صورة طولية داخل إطار عريض، فنقرّب الصورة عليهما بدل هامش فاضي. */
    if (item.tight) thumb.classList.add('is-tight');
    var img = document.createElement('img');
    img.src = thumbUrl(item.id);
    img.alt = '';
    img.width = 480; img.height = 360;
    img.loading = index < 4 ? 'eager' : 'lazy';
    img.decoding = 'async';
    /* لو حُجبت صورة يوتيوب تبقى البطاقة خضراء بعلامة تشغيل، لا فارغة. */
    img.addEventListener('error', function () { thumb.classList.add('is-fallback'); if (img.parentNode) img.parentNode.removeChild(img); });
    var play = document.createElement('span'); play.className = 'greats-play'; play.setAttribute('aria-hidden', 'true');
    play.innerHTML = PLAY_ICON;
    thumb.appendChild(img); thumb.appendChild(play);
    /* مدة الفيديو الحقيقية في الزاوية المقابلة لعلامة التشغيل، بنفس ستايل شارة صغيرة على الصورة. */
    if (length) {
      var badge = document.createElement('span');
      badge.className = 'greats-duration';
      badge.setAttribute('aria-hidden', 'true');
      badge.textContent = length;
      thumb.appendChild(badge);
    }
    var name = document.createElement('span'); name.className = 'greats-title'; name.textContent = episodeName(item);
    b.appendChild(thumb); b.appendChild(name);
    b.addEventListener('click', function () { openEpisode(item, b); });
    return b;
  }
  function init() {
    if (!enabled()) return;
    var nav = document.getElementById('t11'), sec = document.getElementById('greats'), grid = document.getElementById('greatsItems');
    if (!nav || !sec || !grid) return;
    nav.hidden = false;
    EPISODES.forEach(function (e, i) { grid.appendChild(card(e, i)); });
    var countNode = document.getElementById('greatsCount');
    if (countNode) countNode.textContent = arDigits(EPISODES.length);
    var open = function () { nav.click(); };
    if (previewFlag()) { if (document.readyState === 'complete') open(); else window.addEventListener('load', open); }
  }
  if (typeof document !== 'undefined') {
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init); else init();
  }
  /* نفس القائمة متاحة لبقية وحدات الصفحة (تسجيلات المحاضرات) بدل تكرار الروابط. */
  if (typeof window !== 'undefined') window.HaressGreats = { EPISODES: EPISODES };
  if (typeof module !== 'undefined') module.exports = { EPISODES: EPISODES, durationText: durationText };
})();
