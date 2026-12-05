(function (root) {
  'use strict';
  /* One model for a lesson, shared by the lesson page and the library links.
     A lesson is anything the site already publishes: a majlis from the audio archive,
     a clip from the sheikh's YouTube channel, a library item or a lecture.
     Its address is /v3/lesson/<slug>, and the slug is derived from the stored identity,
     so the same item always gets the same link. */
  var SITE = 'استراحة أهل الأثر';
  var UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  var YOUTUBE_ID = /^[A-Za-z0-9_-]{11}$/;
  var SLUG = /^[A-Za-z0-9][A-Za-z0-9._-]{0,119}$/;

  function slugText(value) {
    return String(value == null ? '' : value)
      .replace(/\.[a-z0-9]+$/i, '')
      .toLowerCase()
      .replace(/[^a-z0-9._-]+/g, '-')
      .replace(/-{2,}/g, '-')
      .replace(/^[-.]+|[-.]+$/g, '')
      .slice(0, 110);
  }

  /* The slug is the item's own identity, not its position in a list: a new upload never
     moves an old link. */
  function slugFor(item) {
    if (!item) return '';
    var youtubeId = String(item.youtubeId || '');
    if (YOUTUBE_ID.test(youtubeId)) return 'youtube-' + youtubeId;
    var id = String(item.id || '');
    if (id.indexOf('youtube:') === 0 && YOUTUBE_ID.test(id.slice(8))) return 'youtube-' + id.slice(8);
    if (UUID.test(id)) return id.toLowerCase();
    if (id.indexOf('release:') === 0) return slugText(id.slice(8));
    if (id.indexOf('archive:') === 0) return slugText('archive-' + id.slice(8).replace(/\//g, '-'));
    return slugText(id);
  }

  function lessonPath(item) {
    var slug = typeof item === 'string' ? item : slugFor(item);
    return SLUG.test(slug) ? '/v3/lesson/' + slug : '';
  }

  /* YouTube shelf items carry the bare video id; they become lessons on the same terms
     as a clip stored in the archive. */
  function videoItems(list, seriesList) {
    var names = {};
    (Array.isArray(seriesList) ? seriesList : []).forEach(function (series) {
      if (series && series.id) names[String(series.id)] = String(series.name || series.id);
    });
    function seriesName(video) {
      var id = String((video && video.series) || '');
      if (!id) return '';
      return names[id] || (/^[a-z0-9_-]+$/i.test(id) ? '' : id);
    }
    return (Array.isArray(list) ? list : []).filter(function (video) {
      return video && YOUTUBE_ID.test(String(video.id || '')) && String(video.title || '').trim();
    }).map(function (video) {
      return {
        id: 'youtube:' + video.id,
        youtubeId: String(video.id),
        title: String(video.title).trim(),
        group: seriesName(video),
        series: seriesName(video),
        collectionTitle: seriesName(video) || 'فيديوهات القناة',
        number: Number(video.episode) > 0 ? Number(video.episode) : 0,
        uploadedAt: video.published ? String(video.published) : '',
        kind: 'video'
      };
    });
  }

  function resolve(slug, data) {
    var wanted = String(slug || '');
    if (!SLUG.test(wanted)) return null;
    var media = (data && Array.isArray(data.media)) ? data.media : [];
    for (var i = 0; i < media.length; i++) {
      if (slugFor(media[i]) === wanted) return media[i];
    }
    var lectures = (data && Array.isArray(data.lectures)) ? data.lectures : [];
    for (var j = 0; j < lectures.length; j++) {
      if (UUID.test(String(lectures[j] && lectures[j].id)) && String(lectures[j].id).toLowerCase() === wanted.toLowerCase()) return lectures[j];
    }
    var videos = (data && Array.isArray(data.videos)) ? data.videos : [];
    for (var k = 0; k < videos.length; k++) {
      if (slugFor(videos[k]) === wanted) return videos[k];
    }
    return null;
  }

  /* بعض المجالس نُشرت على أجزاء، والجزء مكتوب في العنوان: «(جزء 2)». يُقرأ من هناك
     حتى يكون السابق والتالي داخل المجلس الواحد بترتيب أجزائه. */
  function partOf(item) {
    var explicit = Number(item && item.part);
    if (explicit > 0) return explicit;
    var match = /\(\s*جزء\s*(\d+)\s*\)/.exec(String((item && item.title) || ''));
    return match ? Number(match[1]) : 0;
  }

  function orderKey(item) {
    return (Number(item && item.number) || 0) * 1000 + partOf(item);
  }

  function when(item) {
    var raw = item && (item.uploadedAt || item.starts_at || item.startsAt || item.date || item.created_at);
    if (!raw) return '';
    var date = new Date(raw);
    return isNaN(date.getTime()) ? '' : date;
  }
  function dateLabel(item) {
    var date = when(item);
    if (!date) return '';
    try { return date.toLocaleDateString('ar-EG', { day: 'numeric', month: 'long', year: 'numeric' }); }
    catch (error) { return date.toISOString().slice(0, 10); }
  }

  function sectionOf(item) {
    return String((item && (item.collectionTitle || item.collection || item.categoryName || item.category)) || '');
  }
  function seriesOf(item) {
    return String((item && (item.group || item.series || item.sheikh || item.lecturer)) || '');
  }

  /* One line: when, which section, which series. Unknown parts are left out, never faked. */
  function metaLine(item) {
    var seen = {};
    return [dateLabel(item), sectionOf(item), seriesOf(item)]
      .map(function (part) { return String(part || '').trim(); })
      .filter(function (part) {
        if (!part || seen[part]) return false;
        seen[part] = true;
        return true;
      })
      .join(' · ');
  }

  function youtubeIdOf(item) {
    if (!item) return '';
    var direct = String(item.youtubeId || '');
    if (YOUTUBE_ID.test(direct)) return direct;
    var id = String(item.id || '');
    if (id.indexOf('youtube:') === 0 && YOUTUBE_ID.test(id.slice(8))) return id.slice(8);
    return '';
  }

  function kindOf(item) {
    if (!item) return '';
    if (youtubeIdOf(item)) return 'video';
    var kind = String(item.kind || item.content_type || '').toLowerCase();
    if (kind === 'video' || kind === 'audio') return kind;
    var url = String(item.recording_url || item.stream_url || item.url || '');
    if (/\.(mp4|m4v|webm|mov)(?:$|[?#])/i.test(url)) return 'video';
    if (/\.(mp3|m4a|aac|ogg|oga|opus|wav|flac)(?:$|[?#])/i.test(url)) return 'audio';
    return kind || '';
  }

  function audioUrlOf(item) {
    return String((item && (item.recording_url || item.stream_url || item.url)) || '');
  }

  function descriptionOf(item) {
    var text = String((item && (item.description || '')) || '').replace(/\s+/g, ' ').trim();
    if (text) return text.slice(0, 200);
    var parts = [];
    var title = String((item && item.title) || '').trim();
    if (title) parts.push(title);
    var section = sectionOf(item);
    if (section && section !== title) parts.push(section);
    var when_ = dateLabel(item);
    if (when_) parts.push(when_);
    parts.push(SITE);
    return parts.join(' · ').slice(0, 200);
  }

  /* Brothers in the same series, in the order the majalis were given. */
  function neighbors(items, item) {
    var section = String((item && (item.collection || item.group || '')) || '');
    if (!section) return { previous: null, next: null };
    var siblings = (Array.isArray(items) ? items : []).filter(function (other) {
      if (!other || other === item) return false;
      return String(other.collection || other.group || '') === section;
    }).sort(function (a, b) {
      return orderKey(a) - orderKey(b) ||
        String(a.title || '').localeCompare(String(b.title || ''), 'ar');
    });
    var current = orderKey(item);
    var before = null, after = null;
    siblings.forEach(function (other) {
      var key = orderKey(other);
      if (key > 0 && current > 0) {
        if (key < current) before = other;
        else if (key > current && !after) after = other;
      }
    });
    if (current <= 0) {
      // An unnumbered item keeps its place by title order instead of guessing a number.
      var all = siblings.concat([item]).sort(function (a, b) {
        return String(a.title || '').localeCompare(String(b.title || ''), 'ar');
      });
      var at = all.indexOf(item);
      return { previous: at > 0 ? all[at - 1] : null, next: at >= 0 && at < all.length - 1 ? all[at + 1] : null };
    }
    return { previous: before, next: after };
  }

  /* The rail: what the sheikh has published most recently, newest first. */
  function latest(items, limit, excludeSlug) {
    var seen = {};
    return (Array.isArray(items) ? items : []).filter(function (item) {
      if (!item) return false;
      var slug = slugFor(item);
      if (!slug || slug === excludeSlug || seen[slug]) return false;
      seen[slug] = true;
      return Boolean(when(item));
    }).sort(function (a, b) {
      return when(b) - when(a);
    }).slice(0, Math.max(0, Number(limit) || 0));
  }

  function shareLinks(url, title) {
    var text = String(title || '').trim();
    var share = String(url || '');
    return {
      whatsapp: 'https://wa.me/?text=' + encodeURIComponent(text ? text + '\n' + share : share),
      telegram: 'https://t.me/share/url?url=' + encodeURIComponent(share) + (text ? '&text=' + encodeURIComponent(text) : ''),
      x: 'https://twitter.com/intent/tweet?url=' + encodeURIComponent(share) + (text ? '&text=' + encodeURIComponent(text) : '')
    };
  }

  var api = {
    SITE: SITE,
    slugFor: slugFor,
    lessonPath: lessonPath,
    videoItems: videoItems,
    resolve: resolve,
    partOf: partOf,
    metaLine: metaLine,
    dateLabel: dateLabel,
    sectionOf: sectionOf,
    seriesOf: seriesOf,
    youtubeIdOf: youtubeIdOf,
    kindOf: kindOf,
    audioUrlOf: audioUrlOf,
    descriptionOf: descriptionOf,
    neighbors: neighbors,
    latest: latest,
    shareLinks: shareLinks,
    isSlug: function (value) { return SLUG.test(String(value || '')); }
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (root) root.HaressLessonModel = api;
})(typeof window !== 'undefined' ? window : globalThis);
