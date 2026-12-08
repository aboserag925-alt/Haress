(function (root) {
  'use strict';
  /* محرّك البحث الموحّد (library-search.js) يُستخدم حين يكون محمّلًا: تطبيع واحد لكل أقسام
     المكتبة وترتيب بالصلة. بلا المحرّك تبقى المطابقة البسيطة أدناه خطة بديلة. */
  function engine() {
    if (root && root.HaressLibrarySearch) return root.HaressLibrarySearch;
    if (typeof require === 'function') {
      try { return require('./library-search.js'); } catch (error) { return null; }
    }
    return null;
  }
  function text(value) {
    var shared = engine();
    if (shared) return shared.normalize(value);
    return String(value == null ? '' : value).normalize('NFKD')
      .replace(/[\u064B-\u065F\u0670]/g, '').replace(/\u0640/g, '')
      .toLocaleLowerCase('ar').trim();
  }
  function unique(values) {
    var seen = new Set();
    return values.filter(function (value) {
      var key = text(value);
      if (!key || seen.has(key)) return false;
      seen.add(key); return true;
    });
  }
  function search(items, query) {
    var shared = engine();
    if (shared) return shared.search(items, query);
    var needle = text(query);
    if (!needle) return items.slice();
    return items.filter(function (item) {
      return [item.title, item.sheikh, item.lecturer, item.author,
        item.description, item.category, item.categoryName]
        .some(function (value) { return text(value).includes(needle); });
    });
  }
  function filterSort(items, filters) {
    filters = filters || {};
    var result = search(items, filters.query || '').filter(function (item) {
      var categoryOk = !filters.category || filters.category === 'all' ||
        text(item.category) === text(filters.category);
      var sheikh = item.sheikh || item.lecturer || item.author || '';
      var sheikhOk = !filters.sheikh || filters.sheikh === 'all' ||
        text(sheikh) === text(filters.sheikh);
      return categoryOk && sheikhOk;
    });
    var shared = engine();
    var ranked = Boolean(shared) && shared.tokenize(filters.query || '').length > 0;
    if (filters.sort === 'name') {
      result.sort(function (a, b) { return text(a.title).localeCompare(text(b.title), 'ar'); });
      return result;
    }
    /* مع وجود بحث يبقى ترتيب الصلة هو المعتمد؛ والتاريخ للفرز وحده حين لا بحث. */
    if (ranked) return result;
    result.sort(function (a, b) {
      var aDate = Date.parse(a.uploadedAt || a.created_at || a.starts_at || '') || 0;
      var bDate = Date.parse(b.uploadedAt || b.created_at || b.starts_at || '') || 0;
      return bDate - aDate;
    });
    return result;
  }
  function mediaType(item) {
    var kind = text(item && item.kind);
    var mime = text(item && item.mimeType);
    var url = text(item && (item.recording_url || item.stream_url || item.url || item.fileName));
    if (kind === 'audio' || mime.indexOf('audio/') === 0 || /\.(mp3|m4a|aac|ogg|oga|opus|wav|flac)(?:$|[?#])/.test(url)) return 'audio';
    if (kind === 'video' || mime.indexOf('video/') === 0 || /\.(mp4|m4v|webm|mov|m3u8|mpd)(?:$|[?#])/.test(url) || /youtube\.com|youtu\.be|vimeo\.com/.test(url)) return 'video';
    return 'document';
  }
  function durationLabel(item) {
    var seconds = Number(item && (item.durationSeconds || item.duration_seconds));
    if (!Number.isFinite(seconds) || seconds <= 0) {
      var raw = item && item.duration;
      return raw == null || raw === '' ? 'غير محددة' : String(raw);
    }
    var minutes = Math.floor(seconds / 60), remainder = Math.round(seconds % 60);
    return minutes + ':' + String(remainder).padStart(2, '0');
  }
  async function fetchList(fetchImpl, url) {
    var response = await fetchImpl(url, { method: 'GET', credentials: 'omit', headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(12000) });
    if (!response || !response.ok) throw new Error('Public list request failed');
    var result = await response.json();
    if (!result || !Array.isArray(result.items)) throw new Error('Invalid public list response');
    return result.items;
  }
  // Static index of audio hosted on archive.org (the site stores no audio). Nothing is shown
  // unless the file says "published": true, which stays false until the sheikh approves publishing.
  var ARCHIVE_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{2,99}$/;
  // Audio can also live as assets of the public GitHub release aboserag925-alt/haress-audio (tag majalis).
  // An entry then has "release": true and "file"; the URL is built here, never taken from the data file.
  // Streamed through the Worker at /audio/, not linked to the release host: iOS Safari will not
  // play an asset sent as application/octet-stream with Content-Disposition: attachment.
  var RELEASE_BASE = '/audio/';
  var RELEASE_FILE = /^(?:majlis-\d{3,4}|estraha-\d{3,6}|academy-\d{3,6}|recrdings-\d{1,6})\.(mp3|m4a)$/;
  // Collections are data, not code: each entry names one, and the file declares its title and order.
  // A new collection (another book, a lecture series, a video series) is a data change only.
  function collectionMeta(data) {
    var out = {};
    var list = data && Array.isArray(data.collections) ? data.collections : [];
    list.forEach(function (c) {
      if (!c || !c.id) return;
      out[String(c.id)] = {
        id: String(c.id),
        title: String(c.title || c.id),
        order: Number(c.order) > 0 ? Number(c.order) : 50,
        kind: c.kind ? String(c.kind) : 'audio',
        hidden: c.hidden === true
      };
    });
    return out;
  }
  var YOUTUBE_ID = /^[A-Za-z0-9_-]{11}$/;
  function archiveAudioItems(data) {
    if (!data || data.published !== true || !Array.isArray(data.items)) return [];
    var meta = collectionMeta(data);
    var items = [];
    data.items.forEach(function (entry) {
      if (!entry || typeof entry !== 'object') return;
      var identifier = String(entry.identifier || ''), file = String(entry.file || '');
      var title = String(entry.title || '').trim();
      var onRelease = entry.release === true;
      var video = String(entry.kind || '') === 'video';
      var youtubeId = video && YOUTUBE_ID.test(String(entry.youtubeId || '')) ? String(entry.youtubeId) : '';
      if (video) {
        if (!youtubeId || !title) return;
      } else if (onRelease) {
        if (!RELEASE_FILE.test(file) || !title) return;
      } else if (!ARCHIVE_ID.test(identifier) || !title || !/^[^/\\]+\.(mp3|m4a|ogg|opus|wav|flac)$/i.test(file)) return;
      var parts = [entry.book, entry.part].filter(Boolean).map(String);
      var duration = Number(entry.durationSeconds);
      var collectionId = entry.collection ? String(entry.collection) : (entry.group ? String(entry.group).trim() : '');
      var declared = meta[collectionId];
      // A collection marked hidden stays in the data file but never reaches the public page
      // (the draft bucket of unverified titles is one of these).
      if (declared && declared.hidden) return;
      items.push({
        id: video ? 'youtube:' + youtubeId : (onRelease ? 'release:' + file : 'archive:' + identifier + '/' + file),
        title: title,
        sheikh: entry.sheikh ? String(entry.sheikh) : '',
        category: video ? 'video' : 'audio',
        kind: video ? 'video' : 'audio',
        youtubeId: youtubeId,
        collection: collectionId,
        collectionTitle: declared ? declared.title : (entry.group ? String(entry.group).trim() : ''),
        group: entry.group ? String(entry.group).trim() : '',
        number: Number(entry.number) > 0 ? Number(entry.number) : 0,
        part: Number(entry.part) > 0 ? Number(entry.part) : 0,
        groupOrder: declared ? declared.order : (Number(entry.groupOrder) > 0 ? Number(entry.groupOrder) : 0),
        description: parts.join(' · '),
        kind: video ? 'video' : 'audio',
        mimeType: /\.m4a$/i.test(file) ? 'audio/mp4' : 'audio/mpeg',
        url: video ? '' : (onRelease ? RELEASE_BASE + file : 'https://archive.org/download/' + identifier + '/' + encodeURIComponent(file)),
        sourceUrl: Number.isInteger(Number(entry.telegramId)) && Number(entry.telegramId) > 0 ? 'https://t.me/horaseosona/' + Number(entry.telegramId) : '',
        detailsUrl: onRelease ? 'https://github.com/aboserag925-alt/haress-audio/releases/tag/majalis' : 'https://archive.org/details/' + identifier,
        durationSeconds: Number.isFinite(duration) && duration > 0 ? duration : 0,
        uploadedAt: entry.date || ''
      });
    });
    return items;
  }
  // Items that carry a group (book/series), grouped, groups A-Z (Arabic), items by number inside each group.
  function groupItems(items) {
    var map = new Map(), titles = new Map();
    items.forEach(function (item) {
      var id = item.collection || item.group || '';
      if (!id) return;
      if (!map.has(id)) { map.set(id, []); titles.set(id, item.collectionTitle || item.group || id); }
      map.get(id).push(item);
    });
    function order(id) { var o = map.get(id)[0].groupOrder; return o > 0 ? o : 50; }
    return Array.from(map.keys()).sort(function (a, b) { return order(a) - order(b) || a.localeCompare(b, 'ar'); }).map(function (id) {
      var list = map.get(id).slice().sort(function (a, b) {
        return (a.number || 0) - (b.number || 0) || (a.part || 0) - (b.part || 0) || String(a.title).localeCompare(String(b.title), 'ar');
      });
      return { id: id, name: titles.get(id), items: list };
    });
  }
  /* Which majlis numbers a section has and which are missing up to its highest number. */
  function coverage(items) {
    var seen = {}, max = 0;
    (items || []).forEach(function (i) { var n = Number(i.number) || 0; if (n > 0) { seen[n] = true; if (n > max) max = n; } });
    var present = Object.keys(seen).map(Number).sort(function (a, b) { return a - b; });
    var missing = [];
    for (var n = 1; n <= max; n++) if (!seen[n]) missing.push(n);
    return { present: present, missing: missing, max: max };
  }
  /* A numbered series in reading order: every majlis row where the number exists, and a
     placeholder where a number is missing, so the numbers never jump without a trace.
     Items without a number keep their place at the end of the series. */
  function sequence(items) {
    var list = (items || []).slice();
    var byNumber = new Map(), rest = [];
    list.forEach(function (item) {
      var n = Number(item && item.number) || 0;
      if (n <= 0) { rest.push(item); return; }
      if (!byNumber.has(n)) byNumber.set(n, []);
      byNumber.get(n).push(item);
    });
    var out = [];
    if (byNumber.size) {
      var max = Math.max.apply(null, Array.from(byNumber.keys()));
      for (var n = 1; n <= max; n++) {
        var found = byNumber.get(n);
        if (!found) { out.push({ gap: true, number: n }); continue; }
        found.slice().sort(function (a, b) {
          return (Number(a.part) || 0) - (Number(b.part) || 0) || String(a.title).localeCompare(String(b.title), 'ar');
        }).forEach(function (item) { out.push({ gap: false, number: n, item: item }); });
      }
    }
    rest.forEach(function (item) { out.push({ gap: false, number: 0, item: item }); });
    return out;
  }
  function progressKey(id) { return 'haress-media-progress-v1:' + String(id || ''); }
  function safeUrl(value) {
    try {
      var url = new URL(String(value || ''), root && root.location ? root.location.origin : 'https://haress.invalid');
      return url.protocol === 'https:' || url.origin === (root && root.location ? root.location.origin : 'https://haress.invalid') ? url.href : '';
    } catch (error) { return ''; }
  }
  var api = { text: text, unique: unique, search: search, filterSort: filterSort,
    mediaType: mediaType, durationLabel: durationLabel, archiveAudioItems: archiveAudioItems, collectionMeta: collectionMeta, groupItems: groupItems, coverage: coverage, sequence: sequence, progressKey: progressKey, safeUrl: safeUrl, fetchList: fetchList };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (root) root.HaressLibraryMedia = api;
})(typeof window !== 'undefined' ? window : globalThis);
