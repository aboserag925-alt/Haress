/* "عظماء الإسلام" PREVIEW. Hidden unless the page is opened with ?greats=preview.
   Public YouTube videos from the sheikh's own channel. No lock, no storage, no API calls. */
(function () {
  'use strict';
  var EPISODES = [
  {
    "id": "lCNSMeE23Eo",
    "title": "عظماء الإسلام: الشيخ أحمد ديدات رحمه الله تعالى"
  },
  {
    "id": "_kH5NhDVCD8",
    "title": "عظماء الإسلام: عبد الرحمن بن عوف (مؤسس علم الاقتصاد الإسلامي)"
  },
  {
    "id": "nvjgDVBpt3Q",
    "title": "عظماء الإسلام: محمد بن أمية"
  },
  {
    "id": "B4vw62N--KI",
    "title": "عظماء الإسلام: هارون الرشيد"
  },
  {
    "id": "eRZOk_QYDNM",
    "title": "عظماء الإسلام: الإمام أحمد بن حنبل"
  },
  {
    "id": "2AdnfMgdiQ8",
    "title": "عظماء الإسلام: نور الدين زنكي الشهيد"
  },
  {
    "id": "VXQM7ciy1ns",
    "title": "عظماء الإسلام: المحارب الثالث عشر أحمد بن فضلان"
  },
  {
    "id": "F-eq-FmsDdI",
    "title": "عظماء الإسلام: العبادلة الأربعة"
  },
  {
    "id": "Y7T7Q7FVoPE",
    "title": "عظماء الإسلام: محمد علي جناح"
  },
  {
    "id": "CCzEzza2WQ8",
    "title": "عظماء الإسلام: المخلفون الثلاثة"
  },
  {
    "id": "Z8M8Pq5K4iE",
    "title": "عظماء الإسلام: أورانج زايب عالم قير"
  }
];
  function enabled() {
    try { return new URLSearchParams(location.search).get('greats') === 'preview'; } catch (e) { return false; }
  }
  function card(item) {
    var el = document.createElement('article');
    el.className = 'yt-card';
    var stage = document.createElement('button');
    stage.type = 'button'; stage.className = 'live-stage yt-stage';
    stage.setAttribute('aria-label', 'تشغيل: ' + item.title);
    var img = document.createElement('img');
    img.alt = ''; img.loading = 'lazy'; img.decoding = 'async';
    img.src = 'https://i.ytimg.com/vi/' + item.id + '/mqdefault.jpg';
    var play = document.createElement('span');
    play.className = 'live-play yt-play'; play.setAttribute('aria-hidden', 'true');
    stage.appendChild(img); stage.appendChild(play);
    stage.addEventListener('click', function () {
      var f = document.createElement('iframe');
      f.src = 'https://www.youtube-nocookie.com/embed/' + item.id + '?rel=0&autoplay=1';
      f.title = item.title;
      f.allow = 'autoplay; encrypted-media; picture-in-picture; fullscreen';
      f.allowFullscreen = true; f.referrerPolicy = 'strict-origin-when-cross-origin';
      stage.replaceWith(f);
    });
    var title = document.createElement('a');
    title.className = 'yt-title'; title.href = 'https://www.youtube.com/watch?v=' + item.id; title.target = '_blank'; title.rel = 'noopener noreferrer';
    title.textContent = item.title;
    el.appendChild(stage); el.appendChild(title);
    return el;
  }
  function init() {
    if (!enabled()) return;
    var nav = document.getElementById('t11'), sec = document.getElementById('greats'), grid = document.getElementById('greatsItems');
    if (!nav || !sec || !grid) return;
    nav.hidden = false;
    EPISODES.forEach(function (e) { grid.appendChild(card(e)); });
    document.getElementById('greatsCount').textContent = EPISODES.length;
    var open = function () { nav.click(); };
    if (document.readyState === 'complete') open(); else window.addEventListener('load', open);
  }
  if (typeof document !== 'undefined') {
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init); else init();
  }
  if (typeof module !== 'undefined') module.exports = { EPISODES: EPISODES };
})();
