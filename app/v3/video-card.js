/* بطاقة الفيديو الموحّدة: مكوّن واحد يستعمله كل مكان في الموقع فيه قائمة فيديوهات —
   «عظماء الإسلام» ورفّ فيديوهات المكتبة، وأي قسم يجي بعدهم.
   البطاقة فيها: صورة الفيديو نفسه من يوتيوب مقصوصة 16:9، ومدة الفيديو الحقيقية بالثواني في زاوية
   الصورة، وعلامة تشغيل صغيرة، وعنوان قصير على سطر واحد. العنوان الكامل يُقرأ في aria-label وفي
   نافذة الفيديو، فلا يضيع منه شيء. لا واجهة برمجية ولا مفتاح هنا: الصورة من i.ytimg.com، والمدة
   تجي جاهزة في بيانات الفيديو من العامل. */
(function (root) {
  'use strict';
  var PLAY_ICON = '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M9 6.05v11.9c0 .57.62.92 1.11.63l9.35-5.95a.74.74 0 0 0 0-1.26L10.11 5.42A.74.74 0 0 0 9 6.05Z"/></svg>';

  /* صورة الغلاف: hqdefault موجودة لكل فيديو، وهي 4:3 بأشرطة سوداء، فتُقصّ داخل إطار 16:9. */
  function thumbUrl(id) { return 'https://i.ytimg.com/vi/' + encodeURIComponent(String(id || '')) + '/hqdefault.jpg'; }

  /* المدة كساعة:دقيقة:ثانية، أو دقيقة:ثانية لما تقل عن ساعة — بأرقام لاتينية كساعة مشغّل الفيديو. */
  function formatDuration(seconds) {
    var total = Math.round(Number(seconds));
    if (!isFinite(total) || total <= 0) return '';
    var h = Math.floor(total / 3600), m = Math.floor((total % 3600) / 60), s = total % 60;
    var ss = s < 10 ? '0' + s : String(s);
    if (h > 0) return h + ':' + (m < 10 ? '0' + m : String(m)) + ':' + ss;
    return m + ':' + ss;
  }

  function thumb(id, opts) {
    var box = document.createElement('span');
    box.className = 'video-card-thumb' + (opts.tight ? ' is-tight' : '');
    box.setAttribute('data-fallback', String(opts.fallbackLabel || ''));
    var img = document.createElement('img');
    img.src = thumbUrl(id);
    img.alt = '';
    img.width = 480; img.height = 360;
    img.loading = opts.eager ? 'eager' : 'lazy';
    img.decoding = 'async';
    /* لو حُجبت hqdefault (فيديو جديد مثلًا) نجرّب الصورة الأصغر، ولو حُجبت الاثنتان تبقى البطاقة خضراء بعلامة تشغيل، لا فارغة. */
    var tries = 0;
    img.addEventListener('error', function () {
      tries += 1;
      if (tries === 1) { img.src = 'https://i.ytimg.com/vi/' + encodeURIComponent(String(id || '')) + '/mqdefault.jpg'; return; }
      box.classList.add('is-fallback');
      if (img.parentNode) img.parentNode.removeChild(img);
    });
    var play = document.createElement('span');
    play.className = 'video-card-play'; play.setAttribute('aria-hidden', 'true');
    play.innerHTML = PLAY_ICON;
    box.appendChild(img); box.appendChild(play);
    var length = formatDuration(opts.durationSeconds);
    if (length) {
      var badge = document.createElement('span');
      badge.className = 'video-card-duration';
      badge.setAttribute('aria-hidden', 'true');
      badge.textContent = length;
      box.appendChild(badge);
    }
    return box;
  }

  /* create({ id, title, label, durationSeconds, href, tight, eager, lines, onPlay, fallbackLabel })
     - id: معرّف يوتيوب (11 حرفًا).
     - title: العنوان الكامل — للقراءة الصوتية ولنافذة الفيديو.
     - label: العنوان القصير الذي يظهر على البطاقة (سطر واحد)؛ لو مش موجود نستعمل العنوان الكامل.
     - durationSeconds: المدة الحقيقية بالثواني من يوتيوب؛ صفر أو غيابها يعني بلا شارة.
     - href: لو موجود، العنوان رابط لصفحة الدرس على الموقع (والتشغيل من زر الصورة).
             لو مش موجود، البطاقة كلها زر واحد مثل «عظماء الإسلام».
     - lines: ١ (افتراضي) عنوان قصير على سطر واحد، أو ٢ لعنوان طويل بلا سلسلة معروفة فيأخذ سطرين.
     - onPlay: يُنادى بالزر عند الضغط. */
  function create(opts) {
    var o = opts || {};
    var id = String(o.id || '');
    var title = String(o.title || o.label || '');
    var label = String(o.label || o.title || '');
    var length = formatDuration(o.durationSeconds);
    var aria = 'تشغيل الفيديو: ' + title + (length ? ' — المدة ' + length : '');
    /* الفيديو اللي مش تابع لسلسلة معروفة عنوانه طويل، فياخد سطرين بدل ما يتقصّر في سطر واحد. */
    var titleClass = 'video-card-title' + (Number(o.lines) > 1 ? ' is-two-lines' : '');
    var box = thumb(id, { tight: o.tight, eager: o.eager, durationSeconds: o.durationSeconds, fallbackLabel: o.fallbackLabel });
    var el, stage;
    if (o.href) {
      el = document.createElement('article');
      el.className = 'video-card';
      stage = document.createElement('button');
      stage.type = 'button';
      stage.className = 'video-card-stage';
      stage.setAttribute('aria-label', aria);
      stage.appendChild(box);
      var link = document.createElement('a');
      link.className = titleClass;
      link.href = String(o.href);
      link.textContent = label;
      link.title = title;
      el.appendChild(stage);
      el.appendChild(link);
    } else {
      el = document.createElement('button');
      el.type = 'button';
      el.className = 'video-card';
      el.setAttribute('aria-label', aria);
      stage = el;
      var name = document.createElement('span');
      name.className = titleClass;
      name.textContent = label;
      name.title = title;
      el.appendChild(box);
      el.appendChild(name);
    }
    if (typeof o.onPlay === 'function') stage.addEventListener('click', function () { o.onPlay(stage); });
    return el;
  }

  var api = { create: create, formatDuration: formatDuration, thumbUrl: thumbUrl, PLAY_ICON: PLAY_ICON };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (typeof window !== 'undefined') window.HaressVideoCard = api;
})(this);
