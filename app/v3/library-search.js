/* بحث المكتبة الموحّد: تطبيع عربي واحد لكل الأقسام، ثم ترتيب بالصلة بدل «يحتوي فقط».
   يعمل في المتصفح (window.HaressLibrarySearch) وفي اختبارات node (module.exports). */
(function (root, factory) {
  'use strict';
  var api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.HaressLibrarySearch = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  /* التشكيل والتطويل وأحرف الاتجاه تُحذف قبل أي مقارنة. */
  var DIACRITICS = /[\u0610-\u061A\u064B-\u065F\u0670\u06D6-\u06ED\u0640\u200B-\u200F\u202A-\u202E\uFEFF]/g;
  /* الحروف التي تُكتب بأكثر من صورة: الهمزات إلى ألف، والألف المقصورة إلى ياء، والتاء المربوطة إلى هاء. */
  var ALTERNATES = {
    '\u0622': '\u0627', '\u0623': '\u0627', '\u0625': '\u0627', '\u0671': '\u0627',
    '\u0649': '\u064A', '\u0626': '\u064A', '\u06CC': '\u064A',
    '\u0624': '\u0648',
    '\u0629': '\u0647',
    '\u06A9': '\u0643'
  };
  /* لكل حرف مطبَّع، صوره في النص الأصلي: تُستخدم لإبراز ما طابقه البحث. */
  var FORMS = {
    '\u0627': '\u0627\u0622\u0623\u0625\u0671',
    '\u064A': '\u064A\u0649\u0626\u06CC',
    '\u0648': '\u0648\u0624',
    '\u0647': '\u0647\u0629',
    '\u0643': '\u0643\u06A9'
  };
  var DIGIT_FORMS = '0\u0660\u06F01\u0661\u06F12\u0662\u06F23\u0663\u06F34\u0664\u06F45\u0665\u06F56\u0666\u06F67\u0667\u06F78\u0668\u06F89\u0669\u06F9';

  function normalize(value) {
    if (value === null || value === undefined) return '';
    var text = String(value).replace(DIACRITICS, '');
    var out = '';
    for (var i = 0; i < text.length; i += 1) {
      var ch = text.charAt(i);
      var code = text.charCodeAt(i);
      if (code >= 0x0660 && code <= 0x0669) out += String.fromCharCode(code - 0x0660 + 48);
      else if (code >= 0x06F0 && code <= 0x06F9) out += String.fromCharCode(code - 0x06F0 + 48);
      else if (ch === '\u0621') continue;
      else out += ALTERNATES[ch] || ch;
    }
    return out.toLowerCase().replace(/\s+/g, ' ').trim();
  }

  /* كلمات البحث بعد التطبيع، بلا تكرار وبلا علامات ترقيم. */
  function tokenize(value) {
    var text = normalize(value).replace(/[^\p{L}\p{N}\s]/gu, ' ');
    var parts = text.split(' ').filter(Boolean);
    var tokens = [];
    parts.forEach(function (part) { if (tokens.indexOf(part) < 0) tokens.push(part); });
    return tokens;
  }

  /* الحقول ووزنها: العنوان أولًا، ثم السلسلة، ثم الشيخ أو المؤلف، ثم التصنيف، ثم الوصف. */
  var FIELDS = [
    { key: 'title', weight: 12, props: ['title', 'name', 'group'] },
    { key: 'series', weight: 8, props: ['collectionTitle', 'collection', 'series', 'book', 'scope', 'part', 'sectionTitle'] },
    { key: 'person', weight: 7, props: ['sheikh', 'lecturer', 'author', 'teacher', 'speaker'] },
    { key: 'source', weight: 5, props: ['source'] },
    { key: 'category', weight: 4, props: ['category', 'categoryName', 'subject', 'section', 'kind', 'typeLabel'] },
    { key: 'description', weight: 3, props: ['description', 'summary', 'note', 'extractedText'] },
    { key: 'extra', weight: 2, props: ['number', 'pages', 'died_ah', 'episode', 'date'] }
  ];

  var cache = typeof WeakMap === 'function' ? new WeakMap() : null;

  function fieldsOf(item) {
    if (cache && cache.has(item)) return cache.get(item);
    var fields = {};
    FIELDS.forEach(function (field) {
      var parts = [];
      field.props.forEach(function (prop) {
        var value = item[prop];
        if (value === null || value === undefined) return;
        var text = normalize(value);
        if (text) parts.push(text);
      });
      fields[field.key] = parts.join(' \u00B7 ');
    });
    if (cache) cache.set(item, fields);
    return fields;
  }

  function stamp(item) {
    return Date.parse(item.uploadedAt || item.created_at || item.starts_at || item.published || item.date || '') || 0;
  }

  /* ترتيب بالصلة: كل كلمة بحث يجب أن تُطابق (AND)، ولكل مطابقة وزن الحقل،
     والمطابقة في أول الكلمة أو في الكلمة كاملة أعلى من مطابقة في وسطها. */
  function rank(items, query) {
    var list = Array.isArray(items) ? items : [];
    var tokens = tokenize(query);
    var phrase = normalize(query);
    if (!tokens.length) {
      return list.map(function (item, index) { return { item: item, score: 0, fields: [], index: index }; });
    }
    var out = [];
    for (var i = 0; i < list.length; i += 1) {
      var item = list[i];
      if (!item || typeof item !== 'object') continue;
      var fields = fieldsOf(item);
      var score = 0;
      var matched = [];
      var complete = true;
      for (var t = 0; t < tokens.length; t += 1) {
        var token = tokens[t];
        var best = 0;
        var bestField = '';
        for (var f = 0; f < FIELDS.length; f += 1) {
          var field = FIELDS[f];
          var haystack = fields[field.key];
          if (!haystack) continue;
          var at = haystack.indexOf(token);
          if (at < 0) continue;
          var quality = haystack === token ? 1.6 : (at === 0 || haystack.charAt(at - 1) === ' ' ? 1.3 : 1);
          var value = field.weight * quality;
          if (value > best) { best = value; bestField = field.key; }
        }
        if (!best) { complete = false; break; }
        score += best;
        if (matched.indexOf(bestField) < 0) matched.push(bestField);
      }
      if (!complete) continue;
      if (phrase) {
        if (fields.title.indexOf(phrase) >= 0) score += 10;
        else if (tokens.length > 1 && (fields.series.indexOf(phrase) >= 0 || fields.person.indexOf(phrase) >= 0)) score += 4;
      }
      out.push({ item: item, score: score, fields: matched, index: i });
    }
    out.sort(function (a, b) {
      if (b.score !== a.score) return b.score - a.score;
      var byDate = stamp(b.item) - stamp(a.item);
      if (byDate) return byDate;
      return a.index - b.index;
    });
    return out;
  }

  /* النتائج كعناصر مرتّبة، وهو ما تحتاجه بقية أقسام المكتبة. */
  function search(items, query) {
    return rank(items, query).map(function (hit) { return hit.item; });
  }

  /* هل يطابق نصٌّ واحد كلمات البحث؟ (لبطاقة واحدة تُختبر وحدها) */
  function matches(text, query) {
    if (!tokenize(query).length) return true;
    return rank([{ title: text }], query).length > 0;
  }

  /* تقسيم النص إلى مقاطع، والمقطع المطابق يُعلَّم ليُبرز في الصفحة.
     النمط يقبل التشكيل بين الحروف وصور الحرف المختلفة (أ/ا، ى/ي، ة/ه). */
  function patternSource(token) {
    var source = '';
    for (var i = 0; i < token.length; i += 1) {
      var ch = token.charAt(i);
      var forms = FORMS[ch];
      var digits = ch >= '0' && ch <= '9' ? DIGIT_FORMS.substr(DIGIT_FORMS.indexOf(ch), 3) : '';
      var part = forms ? '[' + forms + ']' : (digits ? '[' + digits + ']' : ch.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
      source += (i ? '[\u0610-\u061A\u064B-\u065F\u0670\u0640]*' : '') + part;
    }
    return source;
  }

  function segments(text, query) {
    var value = String(text === null || text === undefined ? '' : text);
    var tokens = tokenize(query);
    if (!value || !tokens.length) return [{ text: value, hit: false }];
    var sources = tokens.map(patternSource).filter(Boolean);
    if (!sources.length) return [{ text: value, hit: false }];
    var matcher;
    try { matcher = new RegExp('(?:' + sources.join('|') + ')', 'g'); } catch (error) { return [{ text: value, hit: false }]; }
    var out = [];
    var last = 0;
    var match = matcher.exec(value);
    while (match) {
      if (!match[0].length) { matcher.lastIndex += 1; match = matcher.exec(value); continue; }
      if (match.index > last) out.push({ text: value.slice(last, match.index), hit: false });
      out.push({ text: match[0], hit: true });
      last = match.index + match[0].length;
      match = matcher.exec(value);
    }
    if (!out.length) return [{ text: value, hit: false }];
    if (last < value.length) out.push({ text: value.slice(last), hit: false });
    return out;
  }

  return {
    normalize: normalize,
    tokenize: tokenize,
    rank: rank,
    search: search,
    matches: matches,
    segments: segments
  };
});
