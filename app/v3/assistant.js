/* Library assistant, phase 1. It never writes its own answer text about religion:
   it only finds items the site already publishes (the channel's full archive, released
   audio majalis, the curated archive page, books, library media) and shows their titles
   with links. No AI service, no key, no network call except same-origin site lists.
   Free allowance: 3 questions per browser (stored locally). */
(function (root) {
  'use strict';
  var FREE_LIMIT = 3, COUNT_KEY = 'ahl_assist_count';
  var STOP = ['ما', 'ماذا', 'هل', 'من', 'في', 'عن', 'على', 'الى', 'إلى', 'هو', 'هي', 'هذا', 'هذه', 'كيف', 'لماذا', 'متى', 'اين', 'أين', 'حكم', 'ان', 'أن', 'إن', 'او', 'أو', 'ثم', 'مع', 'كان', 'يا', 'لي', 'لا', 'نعم', 'الشيخ', 'شيخ', 'درس', 'دروس', 'كتاب', 'شرح', 'اريد', 'أريد', 'ابحث', 'عند', 'بين', 'كل', 'بعض'];

  function norm(s) {
    return String(s || '')
      .replace(/[\u064B-\u065F\u0670\u0640]/g, '')
      .replace(/[إأآٱ]/g, 'ا').replace(/ى/g, 'ي').replace(/ة/g, 'ه').replace(/ؤ/g, 'و').replace(/ئ/g, 'ي')
      .replace(/[\u06F0-\u06F9\u0660-\u0669]/g, function (d) { return String(d.charCodeAt(0) & 15); })
      .replace(/[^\p{L}\p{N}\s]/gu, ' ').toLowerCase().replace(/\s+/g, ' ').trim();
  }
  var STOPSET = {};
  STOP.forEach(function (w) { STOPSET[norm(w)] = true; });
  function stem(w) {
    /* Strip one article only: optional و/ف + optional ب/ك/ل + ال (الكفارات, والكفارات, بالتوحيد, للصلاة).
       The word left must have 3+ letters. Words that really start with والد / والي (parents, ruler)
       keep their و, so "والدين" is not read as "و + الدين". Plain words such as "كفارات" are left alone:
       no single-letter strip, because ك and ل are often the first letter of the word itself. */
    var m;
    if (/^وال[دي]/.test(w)) return w;
    m = w.match(/^[وف]?[بكل]?ال(.{3,})$/) || w.match(/^[وف]?لل(.{3,})$/);
    if (m) return m[1];
    return w;
  }
  function tokens(s) {
    return norm(s).split(' ').filter(function (w) { return w.length >= 2 && !STOPSET[w]; }).map(stem).filter(function (w) { return w.length >= 2; });
  }
  function tokenMatch(q, t) {
    if (q === t) return true;
    return q.length >= 3 && t.length >= 3 && (t.indexOf(q) === 0 || q.indexOf(t) === 0);
  }
  var VIDEO_ID = /^[A-Za-z0-9_-]{11}$/;
  function safeUrl(u) {
    u = String(u || '');
    if (/^https:\/\//i.test(u) || /^\/[^/\\]/.test(u)) return u;
    return '';
  }

  /* Turn each site source into one flat list: {title, url, kind, label, text}.
     Everything the site actually publishes goes in: the channel's full YouTube archive,
     the released audio majalis, the curated archive page, books, the library manifest
     and the latest videos. One item per real thing, so a video listed twice appears once. */
  function buildIndex(src, opts) {
    var out = [], seen = {}, titles = {};
    src = src || {};
    var lessonPages = !!(opts && opts.lessonPages);
    function add(title, url, kind, label, extra, key) {
      url = safeUrl(url);
      title = String(title || '').trim();
      if (!title || !url) return;
      key = key || url;
      if (seen[key]) return;
      seen[key] = true;
      /* The same lesson can reach the index twice: a re-upload on the channel, or the same
         item listed by two sources. The visitor should see it once, and the row kept should
         be the one that stays on the site (a lesson page or the audio file), not an outside link. */
      var titleKey = kind + '|' + norm(title);
      if (Object.prototype.hasOwnProperty.call(titles, titleKey)) {
        var kept = out[titles[titleKey]];
        if (url.charAt(0) === '/' && kept.url.charAt(0) !== '/') {
          kept.url = url;
          kept.label = label || kept.label;
          kept.text = title + ' ' + (extra || '');
        }
        return;
      }
      titles[titleKey] = out.length;
      out.push({ title: title, url: url, kind: kind, label: label, text: title + ' ' + (extra || '') });
    }
    function videoKey(url) {
      var m = String(url || '').match(/[?&]v=([A-Za-z0-9_-]{11})/);
      return m ? 'youtube:' + m[1] : '';
    }
    var arch = src.archive;
    if (arch && Array.isArray(arch.subjects)) {
      arch.subjects.forEach(function (s) {
        (s.lessons || []).forEach(function (l) {
          (l.resources || []).forEach(function (r) {
            add(r.title || l.title, r.url, r.type === 'video' ? 'فيديو' : 'درس', r.sourceLabel || s.title, (l.title || '') + ' ' + (s.title || ''));
          });
        });
      });
    }
    /* The channel archive (/api/youtube-archive): every upload the library page already lists.
       A video links to its own lesson page once the site serves one, and to YouTube until then. */
    var yt = src.youtubeArchive;
    if (yt && Array.isArray(yt.items)) {
      var series = {};
      (Array.isArray(yt.series) ? yt.series : []).forEach(function (s) {
        if (s && s.id) series[String(s.id)] = String(s.name || '');
      });
      yt.items.forEach(function (v) {
        if (!v || typeof v !== 'object') return;
        var id = String(v.id || '');
        if (!VIDEO_ID.test(id)) return;
        var seriesName = series[String(v.series || '')] || '';
        var url = (lessonPages && '/v3/lesson/youtube-' + id) || 'https://www.youtube.com/watch?v=' + id;
        add(v.title, url, 'فيديو', seriesName || 'أرشيف الشيخ على يوتيوب', seriesName + ' ' + (v.episode ? 'المجلس ' + v.episode : ''), 'youtube:' + id);
      });
    }
    /* Released audio majalis: the same list the library page plays from /audio/. */
    var audio = src.audio;
    if (audio && audio.published === true && Array.isArray(audio.items)) {
      var collections = {};
      (Array.isArray(audio.collections) ? audio.collections : []).forEach(function (c) {
        if (c && c.id) collections[String(c.id)] = c;
      });
      audio.items.forEach(function (m) {
        if (!m || typeof m !== 'object' || m.release !== true) return;
        var collection = collections[String(m.collection || '')];
        if (collection && collection.hidden) return;
        var file = String(m.file || '');
        if (!/^[A-Za-z0-9._-]+\.(mp3|m4a)$/i.test(file)) return;
        var group = String(m.group || '');
        add(m.title, '/audio/' + file, 'صوت', (collection && collection.title) || group || 'أرشيف المجالس', group + ' ' + (m.book || '') + ' ' + (m.part || ''), 'audio:' + file);
      });
    }
    if (Array.isArray(src.books)) {
      src.books.forEach(function (b) {
        var first = b.parts && b.parts[0] && b.parts[0].file;
        var reader = b.id ? '/books-reader.html?id=' + encodeURIComponent(b.id) : '';
        add(b.title, reader || first || b.source, 'كتاب', b.sourceLabel || 'مكتبة المجلس', (b.scope || '') + ' ' + (b.note || ''));
      });
    }
    if (src.library && Array.isArray(src.library.items)) {
      src.library.items.forEach(function (i) { add(i.title, i.url || i.audioUrl || i.link, 'مادة', i.sheikh || 'مكتبة المجلس', (i.description || '') + ' ' + (i.category || '')); });
    }
    if (src.youtube && Array.isArray(src.youtube.items)) {
      src.youtube.items.forEach(function (v) { add(v.title, v.url, 'فيديو', 'قناة الشيخ على يوتيوب', '', videoKey(v.url) || undefined); });
    }
    /* Telegram channel items are not used: the channel is not confirmed as the sheikh's. */
    return out;
  }

  /* Pure function: returns only items found in the index. Nothing is generated. */
  function answer(question, index) {
    var q = tokens(question);
    if (!q.length) return { found: false, reason: 'empty', sources: [] };
    var seen = {}, scored = [];
    (index || []).forEach(function (item) {
      if (seen[item.url]) return; seen[item.url] = true;
      var t = tokens(item.text), tt = tokens(item.title), hit = 0, titleHit = 0;
      q.forEach(function (w) {
        if (t.some(function (x) { return tokenMatch(w, x); })) hit++;
        if (tt.some(function (x) { return tokenMatch(w, x); })) titleHit++;
      });
      var coverage = hit / q.length;
      var need = q.length === 1 ? 1 : Math.ceil(q.length * 0.5);
      if (hit >= need) scored.push({ item: item, score: coverage * 10 + titleHit });
    });
    scored.sort(function (a, b) { return b.score - a.score; });
    /* One row per item: two uploads that carry the same title are the same lesson to a visitor. */
    var top = [], usedTitle = {};
    scored.forEach(function (s) {
      if (top.length >= 5) return;
      var key = s.item.kind + '|' + norm(s.item.title);
      if (usedTitle[key]) return;
      usedTitle[key] = true;
      top.push(s.item);
    });
    return top.length ? { found: true, sources: top } : { found: false, reason: 'nomatch', sources: [] };
  }

  function used() { try { return Number(root.localStorage.getItem(COUNT_KEY) || 0) || 0; } catch (e) { return FREE_LIMIT; } }
  function remaining() { return Math.max(0, FREE_LIMIT - used()); }
  function consume() { try { root.localStorage.setItem(COUNT_KEY, String(used() + 1)); } catch (e) {} }

  var MSG = {
    found: 'وجدت في مكتبة المجلس هذه المواد المتعلقة بسؤالك. الإجابة في المواد نفسها، وهذه روابطها:',
    none: 'لم أجد في مواد المكتبة ما يتعلق بسؤالك، فلن أجيب من خارجها. يمكنك إرسال السؤال للشيخ من تبويب «السؤال».',
    empty: 'اكتب سؤالك بكلمات أوضح.',
    limit: (typeof document !== 'undefined' && document.documentElement.getAttribute('data-haress-reader') === 'true'
      ? 'لا يمكن إرسال المزيد من الأسئلة الآن. يمكنك تصفح المكتبة والبحث فيها كما تشاء.'
      : 'انتهت الأسئلة المجانية الثلاثة على هذا الجهاز. يمكنك تصفح المكتبة والبحث فيها كما تشاء.')
  };

  function fetchJson(url) {
    return root.fetch(url, { method: 'GET', credentials: 'omit', headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(12000) })
      .then(function (r) { return r.ok ? r.json() : null; }).catch(function () { return null; });
  }
  var indexPromise = null;
  /* The per-lesson pages (/v3/lesson/<slug>) are a separate route: probe it once with a real
     archive id so the assistant links there when the site serves them and to YouTube otherwise. */
  function lessonRouteLive(sampleId) {
    if (!VIDEO_ID.test(String(sampleId || ''))) return Promise.resolve(false);
    return root.fetch('/v3/lesson/youtube-' + sampleId, { method: 'HEAD', credentials: 'omit', signal: AbortSignal.timeout(8000) })
      .then(function (r) { return !!r && r.ok; }).catch(function () { return false; });
  }
  function loadIndex() {
    if (!indexPromise) {
      indexPromise = Promise.all([
        fetchJson('/v3/archive/archive-data.json'), fetchJson('/books.json'), fetchJson('/api/library'),
        fetchJson('/api/youtube-archive'), fetchJson('/v3/archive-audio.json'), fetchJson('/api/youtube-videos')
      ]).then(function (r) {
        var archive = r[3];
        var sample = archive && Array.isArray(archive.items) && archive.items[0] ? archive.items[0].id : '';
        return lessonRouteLive(sample).then(function (live) {
          return buildIndex({ archive: r[0], books: r[1], library: r[2], youtubeArchive: archive, audio: r[4], youtube: r[5] }, { lessonPages: live });
        });
      });
    }
    return indexPromise;
  }

  function init() {
    var form = document.getElementById('assistForm');
    if (!form) return;
    var input = document.getElementById('assistInput'), status = document.getElementById('assistStatus'),
      list = document.getElementById('assistResults'), left = document.getElementById('assistLeft');
    function paintLeft() {
      // Play reader build: no quota wording in front of a reviewer.
      if (document.documentElement.getAttribute('data-haress-reader') === 'true') { left.textContent = ''; return; }
      left.textContent = 'المتبقي من الأسئلة المجانية: ' + remaining() + ' من ' + FREE_LIMIT;
    }
    paintLeft();
    form.addEventListener('submit', function (ev) {
      ev.preventDefault();
      list.textContent = '';
      var q = input.value.trim();
      if (!tokens(q).length) { status.textContent = MSG.empty; return; }
      if (remaining() <= 0) { status.textContent = MSG.limit; return; }
      status.textContent = 'جارٍ البحث في المكتبة…';
      loadIndex().then(function (idx) {
        var res = answer(q, idx);
        consume(); paintLeft();
        status.textContent = res.found ? MSG.found : MSG.none;
        res.sources.forEach(function (s) {
          var li = document.createElement('li'), a = document.createElement('a'), tag = document.createElement('span');
          a.href = s.url; a.textContent = s.title; a.target = '_blank'; a.rel = 'noopener noreferrer';
          tag.textContent = ' — ' + s.kind + ' · ' + s.label;
          li.appendChild(a); li.appendChild(tag); list.appendChild(li);
        });
      });
    });
  }
  if (typeof document !== 'undefined') {
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init); else init();
  }
  if (typeof module !== 'undefined') module.exports = { norm: norm, tokens: tokens, buildIndex: buildIndex, answer: answer, remaining: remaining, consume: consume, FREE_LIMIT: FREE_LIMIT, MSG: MSG };
})(typeof window !== 'undefined' ? window : globalThis);
