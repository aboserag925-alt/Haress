(function () {
  'use strict';
  var CHANNEL = 'https://www.youtube.com/@Khaled_Najm';
  var TELEGRAM = 'https://t.me/horaseosona';
  var TIKTOK = ''; // optional: set the sheikh's TikTok live link here when known
  var box = document.getElementById('liveNow');
  var body = document.getElementById('liveNowBody');
  if (!box || !body) return;
  var current = '';
  function link(href, text) {
    var a = document.createElement('a');
    a.className = 'outline-action';
    a.href = href; a.target = '_blank'; a.rel = 'noopener noreferrer';
    a.textContent = text;
    return a;
  }
  function render(state, id, title, viewers) {
    var key = state + ':' + (id || '') + ':' + (title || '') + ':' + (viewers == null ? '' : viewers);
    if (key === current) return;
    current = key;
    body.textContent = '';
    if (state === 'live' && /^[A-Za-z0-9_-]{11}$/.test(id || '')) {
      var badge = document.createElement('span');
      badge.className = 'live-badge'; badge.textContent = 'مباشر';
      var player = window.HaressYouTubePlayer;
      var stage = player.thumbnail(id, title || 'البث المباشر للدكتور خالد الحارس', { live: true });
      body.appendChild(badge);
      if (typeof title === 'string' && title) {
        var heading = document.createElement('p');
        heading.className = 'live-title'; heading.textContent = title;
        body.appendChild(heading);
      }
      if (typeof viewers === 'number' && isFinite(viewers) && viewers >= 0) {
        var count = document.createElement('p');
        count.className = 'live-viewers';
        count.textContent = viewers.toLocaleString('ar-EG') + ' يشاهدون الآن';
        body.appendChild(count);
      }
      body.appendChild(stage); body.appendChild(watch);
      body.appendChild(link('https://www.youtube.com/watch?v=' + id, 'افتح على يوتيوب'));
      body.appendChild(link(TELEGRAM, 'قناة تيليجرام'));
      box.hidden = false;
      return;
    }
    var q = document.createElement('p');
    q.className = 'status'; q.setAttribute('role', 'status');
    // A trial broadcast: say so plainly, and never word a normal gap as a failure.
    q.textContent = state === 'offline'
      ? 'لا يوجد بث مباشر الآن. البث في هذه المرحلة تجريبي، ونعلن الموعد هنا عند بدايته.'
      : 'البث في هذه المرحلة تجريبي، ولم نتأكد من حالته الآن. تابع القنوات أدناه.';
    body.appendChild(q);
    if (TIKTOK) body.appendChild(link(TIKTOK, 'بث مباشر الآن على تيك توك'));
    body.appendChild(link(CHANNEL, 'قناة الدكتور خالد على يوتيوب'));
    body.appendChild(link(TELEGRAM, 'قناة تيليجرام'));
    // Show the card only when it has a live link-out; otherwise stay hidden when simply offline.
    box.hidden = !(TIKTOK || state === 'unknown') && state === 'offline';
  }
  function poll() {
    fetch('/api/live-status', { headers: { Accept: 'application/json' } })
      .then(function (r) { return r.ok ? r.json() : { state: 'unknown' }; })
      .then(function (d) { render(d.state, d.videoId, d.title, d.viewers); })
      .catch(function () { render('unknown'); });
  }
  poll();
  setInterval(function () { if (!document.hidden) poll(); }, 60000);
})();
