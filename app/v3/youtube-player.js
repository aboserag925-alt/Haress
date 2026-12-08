(function () {
  'use strict';
  var VIDEO_ID = /^[A-Za-z0-9_-]{11}$/;
  var active = null;

  function node(tag, className, text) {
    var el = document.createElement(tag);
    if (className) el.className = className;
    if (text) el.textContent = text;
    return el;
  }

  function sourceLink(id, className) {
    if (!VIDEO_ID.test(id || '')) return null;
    var link = node('a', className || 'yt-source', 'فتح في يوتيوب ↗');
    link.href = 'https://www.youtube.com/watch?v=' + id;
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    return link;
  }

  function dismiss(dialog, restoreFocus) {
    if (active !== dialog) return;
    active = null;
    var opener = dialog.opener;
    // Remove the iframe itself, rather than hiding it and leaving audio running.
    dialog.remove();
    document.body.classList.remove('v3-video-open');
    if (restoreFocus && opener && opener.isConnected) opener.focus({ preventScroll: true });
  }

  function open(id, title, opener) {
    if (!VIDEO_ID.test(id || '')) return;
    if (active) dismiss(active, false);
    title = title || 'فيديو';
    var dialog = node('dialog', 'v3-video-modal');
    dialog.setAttribute('aria-label', title);
    dialog.opener = opener;
    var box = node('div', 'v3-video-box');
    var bar = node('div', 'v3-video-bar');
    var close = node('button', 'v3-video-btn v3-video-close', '×');
    close.type = 'button';
    close.setAttribute('aria-label', 'إغلاق الفيديو');
    bar.appendChild(node('span', 'v3-video-title', title));
    var link = sourceLink(id, 'v3-video-source');
    if (typeof navigator !== 'undefined' && (navigator.share || navigator.clipboard)) {
      var share = node('button', 'v3-video-btn v3-video-share', 'مشاركة');
      share.type = 'button';
      share.addEventListener('click', async function () {
        try {
          if (navigator.share) await navigator.share({ title: title, url: link.href });
          else { await navigator.clipboard.writeText(link.href); status.textContent = 'تم نسخ رابط الفيديو.'; }
        } catch (error) {
          if (error.name !== 'AbortError') status.textContent = 'تعذرت المشاركة.';
        }
      });
      bar.appendChild(share);
    }
    bar.appendChild(close);
    var status = node('span', 'v3-video-note');
    status.setAttribute('role', 'status');

    var frame = node('div', 'v3-video-frame');
    var iframe = node('iframe');
    iframe.title = title;
    iframe.setAttribute('referrerpolicy', 'strict-origin-when-cross-origin');
    iframe.setAttribute('allow', 'autoplay; encrypted-media; picture-in-picture; fullscreen');
    iframe.setAttribute('allowfullscreen', '');
    iframe.src = 'https://www.youtube-nocookie.com/embed/' + id + '?autoplay=1&playsinline=1';
    frame.appendChild(iframe);
    box.append(bar, frame, status, link);
    dialog.appendChild(box);
    close.addEventListener('click', function () { dismiss(dialog, true); });
    dialog.addEventListener('cancel', function (e) { e.preventDefault(); dismiss(dialog, true); });
    dialog.addEventListener('click', function (e) { if (e.target === dialog) dismiss(dialog, true); });
    document.body.appendChild(dialog);
    active = dialog;
    document.body.classList.add('v3-video-open');
    dialog.showModal();
    close.focus();
  }

  function thumbnail(id, title, options) {
    if (!VIDEO_ID.test(id || '')) return null;
    options = options || {};
    var button = node('button', 'live-stage yt-stage' + (options.className ? ' ' + options.className : ''));
    button.type = 'button';
    button.setAttribute('aria-label', 'تشغيل الفيديو: ' + (title || 'فيديو'));
    var img = node('img');
    img.alt = '';
    img.loading = 'lazy';
    img.decoding = 'async';
    var path = 'https://i.ytimg.com/vi/' + id + '/';
    img.src = path + (options.live ? 'hqdefault_live.jpg' : 'mqdefault.jpg');
    if (options.live) img.addEventListener('error', function () { img.src = path + 'hqdefault.jpg'; }, { once: true });
    var icon = node('span', 'live-play');
    icon.setAttribute('aria-hidden', 'true');
    button.append(img, icon);
    button.addEventListener('click', function () { open(id, title, button); });
    return button;
  }

  window.HaressYouTubePlayer = { thumbnail: thumbnail, sourceLink: sourceLink };
})();
