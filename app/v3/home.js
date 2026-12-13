(function () {
  'use strict';

  var home = document.getElementById('dailyHome');
  var cards = document.getElementById('recentLessons');
  var status = document.getElementById('recentLessonsStatus');
  var model = window.HaressLessonModel;
  var media = window.HaressLibraryMedia;
  if (!home || !cards || !status || !model || !media) return;

  function readCollection(url) {
    return fetch(url, { credentials: 'omit', signal: AbortSignal.timeout(8000) })
      .then(function (response) { return response.ok ? response.json() : null; })
      .catch(function () { return null; });
  }

  function renderRecent(items) {
    var recent = model.latest(items, 6);
    status.hidden = Boolean(recent.length);
    if (!recent.length) status.textContent = 'تعذّر تحميل أحدث الدروس. يمكنك تصفّح المكتبة.';
    recent.forEach(function (item) {
      var card = document.createElement('a');
      card.href = model.lessonPath(item);

      var thumbnail = document.createElement('img');
      var video = model.youtubeIdOf(item);
      thumbnail.src = video ? 'https://i.ytimg.com/vi/' + video + '/mqdefault.jpg' : '/v3/yawmi-portrait.webp';
      thumbnail.alt = '';
      thumbnail.width = 96;
      thumbnail.height = 64;
      thumbnail.loading = 'lazy';

      var copy = document.createElement('span');
      var title = document.createElement('strong');
      title.textContent = item.title;
      var date = document.createElement('small');
      date.textContent = model.dateLabel(item);
      copy.append(title, date);
      card.append(thumbnail, copy);
      cards.appendChild(card);
    });
  }

  function loadRecent() {
    if (cards.dataset.loaded) return;
    cards.dataset.loaded = 'true';
    Promise.all([
      readCollection('/api/youtube-archive'),
      readCollection('/v3/archive-audio.json'),
      readCollection('/api/library')
    ]).then(function (parts) {
      var video = parts[0] || {};
      var audio = parts[1] ? media.archiveAudioItems(parts[1]) : [];
      var library = parts[2] && Array.isArray(parts[2].items) ? parts[2].items : [];
      renderRecent(model.videoItems(video.items, video.series).concat(audio, library));
    });
  }

  if (/^\/v3\/?$/.test(location.pathname)) loadRecent();
  window.addEventListener('haress-v3:navigate', function (event) {
    if (event.detail === 'sched') loadRecent();
  });
})();
