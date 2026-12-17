(function (root) {
  'use strict';
  /* مسارات التعلّم: كل مسار قائمة دروس مرتّبة مبنية على محتوى موجود بالفعل على الموقع —
     سلسلة من قناة الشيخ على يوتيوب، أو مجالس صوتية من الأرشيف، أو معرّفات دروس مختارة بالترتيب.
     المنطق هنا نقي بلا DOM ولا تخزين، حتى يُختبر وحده. التقدّم يُحفظ على الجهاز،
     وللحساب المسجّل في Supabase صف user_data واحد (app/v3/user-data-sync.js). */
  var YOUTUBE_ID = /^[A-Za-z0-9_-]{11}$/;

  var PATHS = [
    {
      id: 'wasitiyya',
      title: 'شرح العقيدة الواسطية',
      short: 'الواسطية',
      summary: 'سلسلة شرح العقيدة الواسطية لشيخ الإسلام ابن تيمية من قناة الشيخ، مرتّبة بأرقام المحاضرات.',
      source: { kind: 'series', series: 'wasitiyya' }
    },
    {
      id: 'bukhari-1-10',
      title: 'صحيح البخاري — من المجلس ١ إلى ١٠',
      short: 'البخاري',
      summary: 'مجالس قراءة وشرح صحيح البخاري من أول الكتاب، من تسجيلات المجلس الصوتية.',
      note: 'المجلس ١٠ غير موجود في أرشيف الصوتيات بعد، فالمسار يقف عند التاسع حتى يُرفع.',
      source: { kind: 'audio', collection: 'bukhari', from: 1, to: 10 }
    },
    {
      id: 'usul-sunna',
      title: 'أصول السنة',
      short: 'أصول السنة',
      summary: 'المحاضرات المرقّمة من سلسلة قواعد عقائد أهل السنة والجماعة، وهي أصول الاعتقاد التي بُني عليها المسار.',
      note: 'المحاضرات المرقّمة في الأرشيف ثلاث فقط؛ وبقية السلسلة غير مرقّمة بعد.',
      source: { kind: 'videos', ids: ['GMGmDeDFhP4', 'awj0MxrfcbU', 'g8l9bNHWwe8'] }
    },
    {
      id: 'manahij',
      title: 'أصول التفسير',
      short: 'مناهج البيان',
      summary: 'سبعة دروس في أصول التفسير وقواعد فهم القرآن، شرح مقدمة ابن تيمية.',
      source: { kind: 'series', series: 'manahij' }
    }
  ];

  function toArabic(value) {
    return String(value).replace(/[0-9]/g, function (digit) { return '٠١٢٣٤٥٦٧٨٩'[Number(digit)]; });
  }

  /* نفس قاعدة lesson-model.js: هوية المادة هي الرابط، لا ترتيبها في قائمة. */
  function slugText(value) {
    return String(value == null ? '' : value)
      .replace(/\.[a-z0-9]+$/i, '')
      .toLowerCase()
      .replace(/[^a-z0-9._-]+/g, '-')
      .replace(/-{2,}/g, '-')
      .replace(/^[-.]+|[-.]+$/g, '')
      .slice(0, 110);
  }

  function videoIdOf(item) {
    var id = String((item && item.youtubeId) || '');
    if (!YOUTUBE_ID.test(id) && String((item && item.id) || '').indexOf('youtube:') === 0) {
      id = String(item.id).slice(8);
    }
    if (!YOUTUBE_ID.test(id) && YOUTUBE_ID.test(String((item && item.id) || ''))) id = String(item.id);
    return YOUTUBE_ID.test(id) ? id : '';
  }

  /* خطوة من فيديو يوتيوب: تحتاج معرّف فيديو ورقم درس. غير ذلك لا تدخل المسار. */
  function stepFromVideo(item) {
    var videoId = videoIdOf(item);
    if (!videoId) return null;
    var episode = Number(item && item.episode);
    if (!(episode > 0)) return null;
    return {
      key: 'youtube-' + videoId,
      kind: 'video',
      episode: episode,
      videoId: videoId,
      title: String(item.title || '').trim() || 'الدرس ' + episode,
      durationSeconds: Number(item.durationSeconds) > 0 ? Number(item.durationSeconds) : 0,
      href: '/v3/lesson/youtube-' + videoId
    };
  }

  /* خطوة من مجلس صوتي: الملف هو الهوية (majlis-105.mp3 ← /v3/lesson/majlis-105). */
  function stepFromAudio(item, number) {
    var slug = slugText(item && item.file);
    var n = Number(number || (item && item.number));
    if (!slug || !(n > 0)) return null;
    return {
      key: slug,
      kind: 'audio',
      episode: n,
      title: String((item && item.title) || '').trim() || 'المجلس ' + n,
      durationSeconds: Number(item && item.durationSeconds) > 0 ? Number(item.durationSeconds) : 0,
      href: '/v3/lesson/' + slug
    };
  }

  /* جزء من مجلس: «(جزء 2)» في العنوان تعني أن الملف جزء لا مجلس كامل. */
  function partOf(title) {
    var match = String(title || '').match(/\(\s*جزء\s*([0-9]+)\s*\)/);
    return match ? Number(match[1]) : 0;
  }

  /* مجلس واحد لكل رقم: الجزء الأول إن وُجد، وإلا أطول تسجيل، حتى لا يتكرر الرقم في المسار. */
  function betterAudio(current, candidate) {
    if (!current) return candidate;
    var partCurrent = partOf(current.title);
    var partCandidate = partOf(candidate.title);
    if (partCurrent !== partCandidate) return partCandidate < partCurrent ? candidate : current;
    return Number(candidate.durationSeconds || 0) > Number(current.durationSeconds || 0) ? candidate : current;
  }

  function audioSteps(items, collection, from, to) {
    var lowest = Number(from) > 0 ? Number(from) : 1;
    var highest = Number(to) > 0 ? Number(to) : Infinity;
    var chosen = {};
    (Array.isArray(items) ? items : []).forEach(function (item) {
      if (!item || String(item.collection || '') !== String(collection || '')) return;
      if (item.release === false) return;
      var number = Number(item.number);
      if (!(number >= lowest && number <= highest)) return;
      chosen[number] = betterAudio(chosen[number], item);
    });
    return Object.keys(chosen)
      .map(Number)
      .sort(function (a, b) { return a - b; })
      .map(function (number) { return stepFromAudio(chosen[number], number); })
      .filter(Boolean);
  }

  function seriesSteps(items, seriesId) {
    var wanted = String(seriesId || '');
    var seen = {};
    var out = [];
    (Array.isArray(items) ? items : []).forEach(function (item) {
      if (!item || String(item.series || '') !== wanted) return;
      var step = stepFromVideo(item);
      /* رقم واحد = درس واحد: إعادة رفع المحاضرة نفسها لا تكررها في المسار. */
      if (!step || seen[step.episode]) return;
      seen[step.episode] = true;
      out.push(step);
    });
    return out.sort(function (a, b) { return a.episode - b.episode; });
  }

  /* معرّفات مختارة بالترتيب: تُحلّ إلى خطوات من الأرشيف، وتُحفظ العناوين كما هي هناك. */
  function listedSteps(items, ids) {
    var byId = {};
    (Array.isArray(items) ? items : []).forEach(function (item) {
      var videoId = videoIdOf(item);
      if (videoId && !byId[videoId]) byId[videoId] = item;
    });
    return (Array.isArray(ids) ? ids : []).map(function (id) {
      var item = byId[String(id)];
      if (!item) return null;
      return stepFromVideo({ id: 'youtube:' + String(id), youtubeId: String(id), title: item.title, durationSeconds: item.durationSeconds, episode: item.episode || 0 }) ||
        { key: 'youtube-' + String(id), kind: 'video', episode: 0, videoId: String(id), title: String(item.title || ''), durationSeconds: Number(item.durationSeconds) || 0, href: '/v3/lesson/youtube-' + String(id) };
    }).filter(Boolean);
  }

  function stepsForPath(pathDef, data) {
    var source = (pathDef && pathDef.source) || {};
    var videos = (data && data.videos) || [];
    var audio = (data && data.audio) || [];
    if (source.kind === 'series') return seriesSteps(videos, source.series);
    if (source.kind === 'audio') return audioSteps(audio, source.collection, source.from, source.to);
    if (source.kind === 'videos') return listedSteps(videos, source.ids);
    return [];
  }

  /* كل المسارات بخطواتها؛ المسار الذي لا خطوات له لا يُعرض. */
  function allPaths(data) {
    return PATHS.map(function (pathDef) {
      return { id: pathDef.id, title: pathDef.title, short: pathDef.short, summary: pathDef.summary, note: pathDef.note || '', steps: stepsForPath(pathDef, data) };
    }).filter(function (path) { return path.steps.length > 0; });
  }

  /* المخزن كله في مفتاح واحد: مسار ← دروسه المكتملة، وآخر درس فُتح. */
  function emptyStore() {
    return { version: 2, paths: {}, last: null };
  }

  function cleanKey(value) {
    var key = String(value == null ? '' : value).trim();
    return key && key.length <= 130 ? key : '';
  }

  function parseStore(raw) {
    var data = null;
    try { data = typeof raw === 'string' ? JSON.parse(raw) : raw; } catch (error) { data = null; }
    var store = emptyStore();
    if (!data || typeof data !== 'object' || Array.isArray(data)) return store;
    var paths = data.paths && typeof data.paths === 'object' && !Array.isArray(data.paths) ? data.paths : {};
    Object.keys(paths).forEach(function (pathId) {
      var entry = paths[pathId];
      var done = entry && Array.isArray(entry.done) ? entry.done : [];
      var keys = [];
      done.forEach(function (value) {
        var key = cleanKey(value);
        if (key && keys.indexOf(key) < 0) keys.push(key);
      });
      if (keys.length) store.paths[pathId] = { done: keys };
    });
    if (data.last && cleanKey(data.last.path) && cleanKey(data.last.key)) {
      store.last = { path: String(data.last.path), key: String(data.last.key) };
    }
    return store;
  }

  function serializeStore(store) {
    var clean = emptyStore();
    var paths = (store && store.paths) || {};
    Object.keys(paths).forEach(function (pathId) {
      var done = paths[pathId] && Array.isArray(paths[pathId].done) ? paths[pathId].done : [];
      var keys = [];
      done.forEach(function (value) {
        var key = cleanKey(value);
        if (key && keys.indexOf(key) < 0) keys.push(key);
      });
      if (keys.length) clean.paths[pathId] = { done: keys };
    });
    if (store && store.last && cleanKey(store.last.path) && cleanKey(store.last.key)) {
      clean.last = { path: String(store.last.path), key: String(store.last.key) };
    }
    return JSON.stringify(clean);
  }

  function doneKeys(store, pathId) {
    var entry = store && store.paths && store.paths[pathId];
    return entry && Array.isArray(entry.done) ? entry.done : [];
  }

  /* نسخة المسار القديمة كانت تحفظ أرقام الدروس؛ تُقرأ كما هي حتى لا يضيع تقدّم أحد. */
  function isDone(store, pathId, step) {
    if (!step) return false;
    var done = doneKeys(store, pathId);
    if (done.indexOf(step.key) >= 0) return true;
    return step.episode > 0 && done.indexOf(String(step.episode)) >= 0;
  }

  function doneCount(steps, store, pathId) {
    return (Array.isArray(steps) ? steps : []).filter(function (step) {
      return isDone(store, pathId, step);
    }).length;
  }

  function markDone(store, pathId, step) {
    var next = parseStore(serializeStore(store));
    if (!step || !pathId) return next;
    var done = doneKeys(next, pathId).slice();
    if (done.indexOf(step.key) < 0) done.push(step.key);
    next.paths[pathId] = { done: done };
    return next;
  }

  function setLast(store, pathId, key) {
    var next = parseStore(serializeStore(store));
    if (pathId && cleanKey(key)) next.last = { path: String(pathId), key: String(key) };
    return next;
  }

  /* «كمّل من حيث وقفت»: آخر درس فُتح في هذا المسار إن لم يكن مكتملًا، وإلا أول درس ناقص. */
  function nextStep(steps, store, pathId) {
    var list = Array.isArray(steps) ? steps : [];
    var last = store && store.last;
    if (last && last.path === pathId) {
      for (var i = 0; i < list.length; i += 1) {
        if (list[i].key === last.key && !isDone(store, pathId, list[i])) return list[i];
      }
    }
    for (var j = 0; j < list.length; j += 1) {
      if (!isDone(store, pathId, list[j])) return list[j];
    }
    return null;
  }

  function stepAfter(steps, key) {
    var list = Array.isArray(steps) ? steps : [];
    for (var i = 0; i < list.length; i += 1) {
      if (list[i].key === key) return i + 1 < list.length ? list[i + 1] : null;
    }
    return null;
  }

  /* آخر درس في أي مسار، للشريط الذي يفتح به الزائر المكتبة. */
  function resume(paths, store) {
    var last = store && store.last;
    if (!last) return null;
    var path = (Array.isArray(paths) ? paths : []).filter(function (entry) { return entry.id === last.path; })[0];
    if (!path) return null;
    var step = path.steps.filter(function (entry) { return entry.key === last.key; })[0];
    return step ? { path: path, step: step } : null;
  }

  function progressLabel(done, total) {
    return 'كمّلت ' + toArabic(done) + ' من ' + toArabic(total);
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

  function thumbUrl(videoId) {
    var id = String(videoId || '');
    if (!YOUTUBE_ID.test(id)) return '';
    return 'https://i.ytimg.com/vi/' + encodeURIComponent(id) + '/hqdefault.jpg';
  }

  function lessonLabel(step, pathShort) {
    var episode = Number(step && step.episode);
    var name = String(pathShort || '');
    if (!(episode > 0)) return name;
    var word = step && step.kind === 'audio' ? 'المجلس ' : 'الدرس ';
    return word + toArabic(episode) + (name ? ' · ' + name : '');
  }

  var api = {
    PATHS: PATHS,
    toArabic: toArabic,
    slugText: slugText,
    stepFromVideo: stepFromVideo,
    stepFromAudio: stepFromAudio,
    audioSteps: audioSteps,
    seriesSteps: seriesSteps,
    listedSteps: listedSteps,
    stepsForPath: stepsForPath,
    allPaths: allPaths,
    emptyStore: emptyStore,
    parseStore: parseStore,
    serializeStore: serializeStore,
    doneKeys: doneKeys,
    isDone: isDone,
    doneCount: doneCount,
    markDone: markDone,
    setLast: setLast,
    nextStep: nextStep,
    stepAfter: stepAfter,
    resume: resume,
    progressLabel: progressLabel,
    durationLabel: durationLabel,
    thumbUrl: thumbUrl,
    lessonLabel: lessonLabel
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (root) root.HaressLearningPath = api;
})(typeof window !== 'undefined' ? window : globalThis);
