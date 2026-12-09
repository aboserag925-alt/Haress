/* "عظماء الإسلام". Shown to all visitors; ?greats=preview also opens it on load.
   Public YouTube videos from the sheikh's own channel, shown as a list of buttons. No lock, no storage, no API calls. */
(function () {
  'use strict';
  /* عدّاد الحلقات يُكتب بالأرقام العربية مثل بقية الصفحة؛ الدالة محلية هنا حتى لا تعتمد على نطاق وحدة أخرى. */
  function arDigits(value) { return String(value).replace(/[0-9]/g, function (d) { return '٠١٢٣٤٥٦٧٨٩'[Number(d)]; }); }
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
  function enabled() { return true; }
  function previewFlag() {
    try { return new URLSearchParams(location.search).get('greats') === 'preview'; } catch (e) { return false; }
  }
  function button(item) {
    var a = document.createElement('a');
    a.className = 'outline-action greats-btn';
    a.href = 'https://www.youtube.com/watch?v=' + item.id;
    a.target = '_blank'; a.rel = 'noopener noreferrer';
    a.textContent = item.title + ' \u2197';
    return a;
  }
  function init() {
    if (!enabled()) return;
    var nav = document.getElementById('t11'), sec = document.getElementById('greats'), grid = document.getElementById('greatsItems');
    if (!nav || !sec || !grid) return;
    nav.hidden = false;
    EPISODES.forEach(function (e) { grid.appendChild(button(e)); });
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
  if (typeof module !== 'undefined') module.exports = { EPISODES: EPISODES };
})();
