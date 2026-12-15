/* Recordings for the lecture cards («المحاضرات والدروس»).
   A lecture row from the lectures table often arrives with no file and no link, so the card used
   to end in a sentence saying no recording is attached. The site already publishes the recordings
   of the same courses as series: the audio archive (archive-audio.json), the channel clips
   (library-videos.json) and the section index (archive/archive-data.json). This module reads those
   files and attaches their real links to a lecture whose title names one of the site's own series
   (the classifier in src/worker/youtube-series.js, kept in step by a test).
   Nothing is invented: a lecture gets links only when the classifier recognises its series and that
   series has at least one real link in the site's data. Every other lecture is reported as
   unmatched, so the page keeps it with its own «لم يُرفق تسجيل» note; no lecture is hidden. */
(function (root) {
  'use strict';
  var LM = (typeof module !== 'undefined' && module.exports) ? require('./library-media.js') : (root && root.HaressLibraryMedia);

  /* نفس جدول src/worker/youtube-series.js حرفًا بحرف: سلسلة واحدة يعرفها الموقع في كل مكان. */
  var SERIES = [
    { id: 'muslim', name: 'قراءة وشرح صحيح مسلم', test: /صحيح\s+(?:صحيح\s+)?(?:الإمام\s+)?مسلم/ },
    { id: 'bukhari', name: 'قراءة وشرح صحيح البخاري', test: /صحيح\s+(?:الإمام\s+)?البخاري/ },
    { id: 'qawaid', name: 'قواعد عقائد أهل السنة والجماعة', test: /قواعد\s+عقائد\s+أهل\s+السنة/ },
    { id: 'wasitiyya', name: 'شرح العقيدة الواسطية', test: /العقيدة\s+الواسطية/ },
    { id: 'greats', name: 'عظماء الإسلام', test: /^\s*عظماء\s+الإسلام/ },
    { id: 'manarat', name: 'منارات المحدثين في علم مصطلح الحديث', test: /منارات\s+المحدثين|مصطلح\s+الحديث|مصلح\s+الحديث/ },
    { id: 'manahij', name: 'مناهج البيان في أصول التفسير', test: /مناهج\s+البيان/ },
    { id: 'usul', name: 'أصول الفقه (مدارج الاستنباط)', test: /مدارج\s+الاستنباط|شرح\s+أصول\s+الفقه/ },
    { id: 'aisha', name: 'موسوعة علم أم المؤمنين عائشة', test: /موسوعة\s+علم\s+أم\s+المؤمنين/ },
    {
      id: 'munazarat',
      name: 'المناظرات والحوارات',
      kind: 'debate',
      test: /مناظر|محاور[ةه]|حوار|الرد\s+على|رد\s+على|ردود|نقد|تعليق(?:ي)?\s+على|طعن|تفنيد|شبهات|يجيب|أدعو|مواجه|بيان\s+حول|كشف\s+البدع|تحذير/
    }
  ];

  var YOUTUBE_ID = /^[A-Za-z0-9_-]{11}$/;
  var YOUTUBE_WATCH = /^https:\/\/www\.youtube\.com\/watch\?v=([A-Za-z0-9_-]{11})$/;
  var RELEASE_AUDIO = /^\/audio\/[A-Za-z0-9._-]+\.(?:mp3|m4a)$/;
  var ARCHIVE_AUDIO = /^https:\/\/archive\.org\/download\//;
  var EPISODE_LIMIT = 6;

  /* نفس التنظيف في العامل: التشكيل والتطويل يُزالان حتى يطابق العنوان عنوانًا مكتوبًا بغيرهما. */
  function normalizeTitle(title) {
    return String(title || '').replace(/[\u064B-\u065F\u0670\u0640]/g, '').replace(/[《》«»()（）\[\]]/g, ' ').replace(/\s+/g, ' ').trim();
  }
  function seriesOf(title) {
    var text = normalizeTitle(title);
    if (!text) return '';
    for (var i = 0; i < SERIES.length; i++) if (SERIES[i].test.test(text)) return SERIES[i].id;
    return '';
  }
  function seriesName(id) {
    for (var i = 0; i < SERIES.length; i++) if (SERIES[i].id === id) return SERIES[i].name;
    return '';
  }
  /* A YouTube link is accepted only when the host, the path and the id agree. */
  function youtubeLink(value) {
    var match = YOUTUBE_WATCH.exec(String(value || ''));
    return match ? 'https://www.youtube.com/watch?v=' + match[1] : '';
  }
  function videoEpisode(id, title, date) {
    var name = String(title || '').trim();
    if (!YOUTUBE_ID.test(String(id || '')) || !name) return null;
    return { kind: 'video', url: 'https://www.youtube.com/watch?v=' + id, title: name, date: String(date || '') };
  }
  function audioEpisode(item) {
    if (!item) return null;
    var title = String(item.title || '').trim();
    if (!title) return null;
    if (item.kind === 'video') return videoEpisode(item.youtubeId, title, item.uploadedAt);
    var url = String(item.url || '');
    if (!RELEASE_AUDIO.test(url) && !ARCHIVE_AUDIO.test(url)) return null;
    return { kind: 'audio', url: url, title: title, date: String(item.uploadedAt || ''), number: Number(item.number) || 0 };
  }
  /* الأحدث أولًا؛ وملفات المجالس كلها بتاريخ واحد، فيرتّبها رقم المجلس تنازليًا. */
  function byNewest(a, b) {
    var byDate = (Date.parse(b.date || '') || 0) - (Date.parse(a.date || '') || 0);
    if (byDate) return byDate;
    return (Number(b.number) || 0) - (Number(a.number) || 0);
  }
  /* Every episode here comes from a file the site already serves; nothing is typed in by hand. */
  function buildIndex(sources) {
    var index = {};
    function add(series, episode) {
      if (!series || !episode) return;
      var list = index[series] || (index[series] = []);
      for (var i = 0; i < list.length; i++) if (list[i].url === episode.url) return;
      list.push(episode);
    }
    var archive = sources && sources.archive;
    if (archive && Array.isArray(archive.subjects)) {
      archive.subjects.forEach(function (subject) {
        var lessons = subject && Array.isArray(subject.lessons) ? subject.lessons : [];
        lessons.forEach(function (lesson) {
          var lessonSeries = seriesOf(lesson && lesson.title);
          var resources = lesson && Array.isArray(lesson.resources) ? lesson.resources : [];
          resources.forEach(function (resource) {
            if (!resource) return;
            var link = youtubeLink(resource.url);
            if (!link) return;
            var series = seriesOf(resource.title) || lessonSeries;
            add(series, videoEpisode(YOUTUBE_WATCH.exec(link)[1], resource.title, ''));
          });
        });
      });
    }
    var videos = sources && sources.videos;
    if (videos && videos.sections) {
      Object.keys(videos.sections).forEach(function (section) {
        if (!seriesName(section)) return;
        var clips = videos.sections[section] || {};
        Object.keys(clips).forEach(function (number) {
          var clip = clips[number] || {};
          add(section, videoEpisode(clip.id, clip.title, clip.published));
        });
      });
    }
    var audio = sources && sources.audio;
    if (audio && LM && typeof LM.archiveAudioItems === 'function') {
      LM.archiveAudioItems(audio).forEach(function (item) {
        add(seriesOf(item.group) || seriesOf(item.collectionTitle), audioEpisode(item));
      });
    }
    var greats = sources && sources.greats;
    if (Array.isArray(greats)) {
      greats.forEach(function (episode) { add('greats', videoEpisode(episode && episode.id, episode && episode.title, '')); });
    }
    Object.keys(index).forEach(function (id) { index[id].sort(byNewest); });
    return index;
  }
  function hasAny(index) {
    return Boolean(index) && Object.keys(index).some(function (id) { return index[id] && index[id].length > 0; });
  }
  /* A lecture with its own recording_url or stream_url keeps it; this only fills the gap. */
  function resolve(lecture, index, limit) {
    if (!lecture || !index) return null;
    var id = seriesOf(lecture.title);
    if (!id) return null;
    var list = index[id] || [];
    if (!list.length) return null;
    var max = Number(limit) > 0 ? Number(limit) : EPISODE_LIMIT;
    return {
      seriesId: id,
      series: seriesName(id),
      total: list.length,
      episodes: list.slice(0, max),
      more: Math.max(0, list.length - max)
    };
  }
  function greatsEpisodes() {
    var shelf = root && root.HaressGreats;
    return shelf && Array.isArray(shelf.EPISODES) ? shelf.EPISODES : [];
  }
  var indexPromise = null;
  /* One request per page view; a failed read is not cached, so the next view retries. */
  function load(fetchImpl) {
    if (indexPromise) return indexPromise;
    var get = fetchImpl || (typeof fetch === 'function' ? fetch : null);
    if (!get) return Promise.resolve(null);
    function json(url) {
      return Promise.resolve(get(url, { credentials: 'omit', headers: { Accept: 'application/json' } }))
        .then(function (response) { return response && response.ok ? response.json() : null; })
        .catch(function () { return null; });
    }
    indexPromise = Promise.all([
      json('/v3/archive-audio.json'),
      json('/v3/library-videos.json'),
      json('/v3/archive/archive-data.json')
    ]).then(function (files) {
      var index = buildIndex({ audio: files[0], videos: files[1], archive: files[2], greats: greatsEpisodes() });
      return hasAny(index) ? index : null;
    }).catch(function () { return null; });
    return indexPromise;
  }
  var api = {
    SERIES: SERIES,
    EPISODE_LIMIT: EPISODE_LIMIT,
    normalizeTitle: normalizeTitle,
    seriesOf: seriesOf,
    seriesName: seriesName,
    youtubeLink: youtubeLink,
    buildIndex: buildIndex,
    resolve: resolve,
    load: load,
    reset: function () { indexPromise = null; }
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (root) root.HaressLectureRecordings = api;
})(typeof window !== 'undefined' ? window : globalThis);
