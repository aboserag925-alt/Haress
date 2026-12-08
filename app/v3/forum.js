/* منتدى الحوار: القراءة للجميع، والكتابة للمسجلين، والمراجعة قبل النشر حيث يُطلب.
   كل قراءة عامة وكل كتابة تمر من /api/forum/* في الـWorker؛ لا شيء هنا يخزّن دورًا
   ولا يستنتج صلاحية، والحالة تأتي من الخادم وحده. النصوص تُعرض كـtextContent فلا تُنفَّذ. */
(function () {
  'use strict';
  var apiBase = String(window.AHL_API_BASE_URL || '').replace(/\/+$/, '');
  var state = { viewer: null, category: null, thread: null };

  function api(path) { return apiBase + path; }
  function el(id) { return document.getElementById(id); }
  function text(node, value) { if (node) node.textContent = value == null ? '' : String(value); }
  function show(node, visible) { if (node) node.hidden = !visible; }
  function params() { return new URLSearchParams(window.location.search); }

  var dateOnly = null, timeOnly = null;
  function when(value) {
    if (!value) return '';
    var date = new Date(value);
    if (isNaN(date.getTime())) return '';
    try {
      if (!dateOnly) {
        dateOnly = new Intl.DateTimeFormat('ar-EG', { day: 'numeric', month: 'long', year: 'numeric', numberingSystem: 'latn' });
        timeOnly = new Intl.DateTimeFormat('ar-EG', { hour: '2-digit', minute: '2-digit', numberingSystem: 'latn' });
      }
      return dateOnly.format(date) + ' · ' + timeOnly.format(date);
    } catch (error) { return date.toLocaleString(); }
  }

  /* صيغة العدد العربية: صفر/واحد/اثنان/3-10/11 وأكثر */
  function arCount(value, forms) {
    var count = Number(value) || 0;
    if (count === 0) return forms.zero;
    if (count === 1) return forms.one;
    if (count === 2) return forms.two;
    if (count <= 10) return count + ' ' + forms.few;
    return count + ' ' + forms.many;
  }

  var THREAD_FORMS = { zero: 'لا مواضيع', one: 'موضوع واحد', two: 'موضوعان', few: 'مواضيع', many: 'موضوعًا' };
  var REPLY_FORMS = { zero: 'لا مشاركات', one: 'مشاركة واحدة', two: 'مشاركتان', few: 'مشاركات', many: 'مشاركة' };
  var ANSWER_FORMS = { zero: 'لا ردود', one: 'رد واحد', two: 'ردان', few: 'ردود', many: 'ردًا' };

  function h(tag, attrs, children) {
    var node = document.createElement(tag);
    var options = attrs || {};
    Object.keys(options).forEach(function (key) {
      var value = options[key];
      if (value === null || value === undefined || value === false) return;
      if (key === 'class') node.className = value;
      else if (key === 'text') node.textContent = String(value);
      else if (key === 'href') node.setAttribute('href', value);
      else node.setAttribute(key, value === true ? '' : String(value));
    });
    (children || []).forEach(function (child) {
      if (child === null || child === undefined) return;
      node.appendChild(typeof child === 'string' ? document.createTextNode(child) : child);
    });
    return node;
  }

  function clear(node) { if (node) { while (node.firstChild) node.removeChild(node.firstChild); } }

  function notice(message, kind) {
    var node = el('forumStatus');
    if (!node) return;
    node.className = 'forum-notice' + (kind ? ' ' + kind : '');
    node.textContent = message || '';
    node.hidden = !message;
  }

  function token() {
    if (!window.ahlAuth || typeof window.ahlAuth.getAccessToken !== 'function') return Promise.resolve(null);
    try { return Promise.resolve(window.ahlAuth.getAccessToken()).catch(function () { return null; }); }
    catch (error) { return Promise.resolve(null); }
  }

  function request(path, options) {
    var opts = options || {};
    return token().then(function (bearer) {
      var headers = { Accept: 'application/json' };
      if (opts.body) headers['Content-Type'] = 'application/json';
      if (bearer) headers.Authorization = 'Bearer ' + bearer;
      return fetch(api(path), {
        method: opts.method || 'GET',
        headers: headers,
        body: opts.body ? JSON.stringify(opts.body) : undefined,
        credentials: 'omit',
        cache: 'no-store'
      });
    }).then(function (response) {
      return response.text().then(function (raw) {
        var data = null;
        try { data = raw ? JSON.parse(raw) : null; } catch (error) { data = null; }
        if (!response.ok) {
          var failure = new Error((data && data.error) || 'تعذر إتمام الطلب الآن.');
          failure.status = response.status;
          failure.code = data && data.code;
          throw failure;
        }
        return data;
      });
    });
  }

  function signInCard(title) {
    return h('div', { class: 'forum-composer' }, [
      h('h2', { text: title || 'سجّل الدخول لتكتب في المنتدى' }),
      h('p', { class: 'forum-hint', text: 'القراءة للجميع، والكتابة لأصحاب الحساب. أنشئ حسابك أو ادخل من صفحة حسابي ثم ارجع إلى المنتدى.' }),
      h('div', { class: 'forum-actions' }, [
        h('a', { class: 'forum-btn forum-btn-gold', href: '/v3/account', text: 'الدخول أو إنشاء حساب' })
      ])
    ]);
  }

  function viewerBadge(viewer) {
    if (!viewer || !viewer.signed_in) return h('span', { class: 'forum-badge', text: 'زائر' });
    var badges = [h('b', { text: viewer.display_name || 'عضو' })];
    if (viewer.role === 'admin') badges.push(h('span', { class: 'forum-badge review', text: 'مدير المنتدى' }));
    else if (viewer.role === 'moderator') badges.push(h('span', { class: 'forum-badge review', text: 'مشرف' }));
    return h('span', {}, badges);
  }

  function renderViewer(viewer) {
    state.viewer = viewer;
    var host = el('forumViewer');
    if (!host) return;
    clear(host);
    host.appendChild(document.createTextNode(viewer && viewer.signed_in ? 'تكتب باسم: ' : 'أنت الآن: '));
    host.appendChild(viewerBadge(viewer));
    if (viewer && viewer.can_review) {
      host.appendChild(document.createTextNode(' · '));
      host.appendChild(h('a', { href: '/v3/forum-mod.html', text: 'لوحة المراجعة' }));
    }
    var newButton = el('forumNewButton');
    if (newButton) {
      var signedIn = Boolean(viewer && viewer.signed_in);
      newButton.textContent = signedIn ? 'اكتب موضوعًا' : 'سجّل الدخول لتكتب';
      newButton.setAttribute('href', signedIn ? '#forumGroups' : '/v3/account');
    }
    show(newButton, true);
    show(el('forumModLink'), !!(viewer && viewer.can_review));
  }

  function statusBadge(row) {
    if (row.status === 'pending') return h('span', { class: 'forum-badge pending', text: 'قيد المراجعة' });
    if (row.status === 'rejected') return h('span', { class: 'forum-badge pending', text: 'مرفوض' });
    if (row.status === 'hidden') return h('span', { class: 'forum-badge locked', text: 'مخفي' });
    return null;
  }


  /* ————— القائمة الجانبية / الدرج ————— */
  var asideData = null;
  var SCOPE_LABELS = { hadith: 'حديث وتخريج', quote: 'نقل وعزو قول', translation: 'ترجمة نص', creed: 'مسألة عقيدة', refutation: 'رد على شبهة', other: 'أخرى' };
  var VERDICT_LABELS = { verified: 'محقَّق', verified_with_notes: 'محقَّق بملاحظات', rejected: 'غير صحيح' };

  function asideCard(title, children) {
    return h('div', { class: 'forum-side-card' }, [h('h3', { text: title })].concat(children));
  }

  function renderAside(data) {
    var host = el('forumAside');
    if (!host) return;
    var viewer = (data && data.viewer) || state.viewer || {};
    clear(host);
    host.appendChild(h('div', { class: 'forum-aside-head' }, [
      h('b', { text: 'القائمة' }),
      h('button', { class: 'forum-aside-close', type: 'button', 'data-aside-close': 'true', text: 'إغلاق' })
    ]));
    var categoryLinks = [];
    (data.groups || []).forEach(function (group) {
      (group.categories || []).forEach(function (category) {
        categoryLinks.push(h('li', {}, [
          h('a', { href: '/v3/forum.html?cat=' + encodeURIComponent(category.slug) }, [
            h('span', { text: category.title }),
            h('small', { text: String(category.threads || 0) })
          ])
        ]));
      });
    });
    if (categoryLinks.length) host.appendChild(asideCard('أقسام المنتدى', [h('ul', { class: 'forum-side-list' }, categoryLinks)]));

    var latest = (data.latest || []).slice(0, 5).map(function (thread) {
      return h('li', {}, [h('a', { href: '/v3/forum-thread.html?t=' + encodeURIComponent(thread.id) }, [
        h('span', { text: thread.title }),
        h('small', { text: arCount(thread.replies, ANSWER_FORMS) })
      ])]);
    });
    if (latest.length) host.appendChild(asideCard('أحدث المواضيع', [h('ul', { class: 'forum-side-list' }, latest)]));

    var stats = (data.stats || {});
    host.appendChild(asideCard('المنتدى بالأرقام', [
      h('div', { class: 'forum-side-stats' }, [
        h('div', { class: 'forum-side-stat' }, [h('b', { text: String(stats.threads || 0) }), h('span', { text: 'موضوعًا منشورًا' })]),
        h('div', { class: 'forum-side-stat' }, [h('b', { text: String(stats.replies || 0) }), h('span', { text: 'مشاركة' })])
      ]),
      h('p', { class: 'forum-side-note', text: 'آخر نشاط: ' + when((data.latest && data.latest[0] && data.latest[0].last_activity_at) || null) })
    ]));

    var signedIn = Boolean(viewer.signed_in);
    host.appendChild(h('a', { class: 'forum-btn forum-btn-quiet', href: '/v3/forum-verification.html', text: 'المراجعة والتحقق العلمي' }));
    host.appendChild(h('a', { class: 'forum-btn forum-btn-quiet', href: '/v3/library', text: 'المكتبة الشيعية والوثائق' }));
    host.appendChild(h('a', {
      class: 'forum-btn forum-btn-gold',
      href: signedIn ? '/v3/forum.html#forumGroups' : '/v3/account',
      text: signedIn ? 'موضوع جديد' : 'سجّل الدخول لتكتب'
    }));
  }

  function loadAside() {
    if (asideData) { renderAside(asideData); return Promise.resolve(asideData); }
    return request('/api/forum/overview').then(function (data) {
      asideData = data;
      renderAside(data);
      return data;
    }).catch(function () { return null; });
  }

  function bindMenu() {
    var button = el('forumMenuButton');
    var aside = el('forumAside');
    var scrim = el('forumScrim');
    if (!button || !aside) return;
    function setOpen(open) {
      aside.classList.toggle('is-open', open);
      document.body.classList.toggle('menu-open', open);
      button.setAttribute('aria-expanded', open ? 'true' : 'false');
      if (scrim) scrim.hidden = !open;
    }
    button.addEventListener('click', function () { setOpen(!aside.classList.contains('is-open')); });
    if (scrim) scrim.addEventListener('click', function () { setOpen(false); });
    document.addEventListener('keydown', function (event) { if (event.key === 'Escape') setOpen(false); });
    aside.addEventListener('click', function (event) {
      if (event.target.closest('[data-aside-close]')) { setOpen(false); return; }
      if (event.target.closest('a')) setOpen(false);
    });
  }

  /* ————— سجل التحقق العلمي ————— */
  function verificationCard(item, withHide) {
    var verdict = VERDICT_LABELS[item.verdict] || item.verdict;
    var head = h('div', { class: 'forum-verify-head' }, [
      h('h3', { text: item.title }),
      h('span', { class: 'forum-badge ' + (item.verdict === 'rejected' ? 'pending' : 'review'), text: verdict })
    ]);
    var meta = h('p', { class: 'forum-verify-meta' }, [
      h('span', { text: SCOPE_LABELS[item.scope] || 'أخرى' }),
      h('span', { text: 'المراجع: ' + (item.reviewer || '—') }),
      h('span', { text: when(item.verified_at) })
    ]);
    var card = h('article', { class: 'forum-verify-item' }, [head, meta]);
    if (item.summary) card.appendChild(h('p', { class: 'forum-verify-summary', text: item.summary }));
    if (withHide) {
      card.appendChild(h('div', { class: 'forum-mod-card-actions' }, [
        h('button', { class: 'forum-btn', type: 'button', 'data-hide-verification': item.id, text: item.status === 'hidden' ? 'إظهار في السجل' : 'إخفاء من السجل' })
      ]));
    }
    return card;
  }

  function loadVerification() {
    var host = el('verificationList');
    return request('/api/forum/verification').then(function (data) {
      renderViewer(data.viewer);
      clear(host);
      if (!data.items.length) {
        host.appendChild(h('p', { class: 'forum-empty', text: 'لم يُسجَّل تحقق علمي بعد. يُضاف السجل من لوحة المراجعة بعد اعتماد المشاركات.' }));
        return;
      }
      data.items.forEach(function (item) { host.appendChild(verificationCard(item, false)); });
    }).catch(function (error) { clear(host); notice(error.message, 'error'); });
  }

  function renderVerifications(items) {
    var host = el('modVerificationList');
    if (!host) return;
    clear(host);
    if (!items || !items.length) {
      host.appendChild(h('p', { class: 'forum-empty', text: 'لا سجلات تحقق بعد. سجّل أول تحقق من النموذج أعلاه.' }));
      return;
    }
    items.forEach(function (item) { host.appendChild(verificationCard(item, true)); });
  }

  function bindVerifyForm() {
    var form = el('modVerifyForm');
    if (!form) return;
    form.addEventListener('submit', function (event) {
      event.preventDefault();
      request('/api/forum/mod/verification', {
        method: 'POST',
        body: {
          title: el('verifyTitle').value,
          scope: el('verifyScope').value,
          verdict: el('verifyVerdict').value,
          summary: el('verifySummary').value
        }
      }).then(function (result) {
        notice('سُجِّل التحقق: ' + result.item.title, 'ok');
        form.reset();
        loadQueue();
      }).catch(function (error) { notice(error.message, 'error'); });
    });
    document.addEventListener('click', function (event) {
      var button = event.target.closest('[data-hide-verification]');
      if (!button) return;
      var id = button.getAttribute('data-hide-verification');
      var hide = button.textContent.indexOf('إخفاء') === 0;
      request('/api/forum/mod/verification-state', { method: 'POST', body: { id: id, status: hide ? 'hidden' : 'published' } })
        .then(function () { notice('تم تحديث حالة السجل.', 'ok'); loadQueue(); })
        .catch(function (error) { notice(error.message, 'error'); });
    });
  }

  /* ————— الرئيسية: الأقسام وأحدث المواضيع ————— */
  function categoryRow(category) {
    var meta = [];
    meta.push(h('span', { text: arCount(category.threads, THREAD_FORMS) + ' · ' + arCount(category.replies, REPLY_FORMS) }));
    if (category.last_activity_at) meta.push(h('span', { text: 'آخر نشاط: ' + when(category.last_activity_at) }));
    if (category.review_required) meta.push(h('span', { class: 'forum-badge review', text: 'مراجعة قبل النشر' }));
    if (category.read_only) meta.push(h('span', { class: 'forum-badge locked', text: 'قراءة فقط' }));
    return h('a', { class: 'forum-cat', href: '/v3/forum.html?cat=' + encodeURIComponent(category.slug) }, [
      h('div', {}, [
        h('b', { text: category.title }),
        h('p', { text: category.summary || '' })
      ]),
      h('div', { class: 'forum-cat-meta' }, meta)
    ]);
  }

  function threadRow(thread) {
    var badges = [];
    if (thread.pinned) badges.push(h('span', { class: 'forum-badge pinned', text: 'مثبّت' }));
    if (thread.locked) badges.push(h('span', { class: 'forum-badge locked', text: 'مغلق' }));
    var sub = h('p', { class: 'forum-thread-sub' }, [
      document.createTextNode('بقلم ' + (thread.author || 'عضو') + ' · ' + when(thread.created_at || thread.last_activity_at))
    ]);
    badges.forEach(function (badge) { sub.appendChild(document.createTextNode(' ')); sub.appendChild(badge); });
    return h('li', { class: 'forum-thread-row' }, [
      h('div', {}, [h('a', { href: '/v3/forum-thread.html?t=' + encodeURIComponent(thread.id), text: thread.title }), sub]),
      h('span', { class: 'forum-thread-count', text: arCount(thread.replies, ANSWER_FORMS) + ' · آخر نشاط ' + when(thread.last_activity_at) })
    ]);
  }

  function renderHome(data) {
    renderViewer(data.viewer);
    var host = el('forumGroups');
    clear(host);
    (data.groups || []).forEach(function (group) {
      var list = h('div', { class: 'forum-cat-list' }, (group.categories || []).map(categoryRow));
      host.appendChild(h('section', { class: 'forum-group' }, [
        h('div', { class: 'forum-group-head' }, [h('h2', { text: group.title })]),
        h('p', { class: 'forum-group-summary', text: group.summary || '' }),
        list
      ]));
    });
    var latestHost = el('forumLatest');
    clear(latestHost);
    if (data.latest && data.latest.length) {
      latestHost.appendChild(h('h2', { class: 'forum-section-title', text: 'أحدث المواضيع' }));
      latestHost.appendChild(h('ul', { class: 'forum-thread-list' }, data.latest.map(threadRow)));
    }
  }

  function loadHome() {
    var host = el('forumGroups');
    if (host) host.appendChild(h('p', { class: 'forum-loading', text: 'جارٍ تحميل الأقسام…' }));
    return request('/api/forum/overview').then(function (data) {
      clear(host);
      renderHome(data);
    }).catch(function (error) { clear(host); notice(error.message, 'error'); });
  }

  /* ————— قسم واحد: قائمة مواضيعه + فتح موضوع جديد ————— */
  /* القسم الشيعي: الحوار هنا، والكتب الكاملة والوثائق في مكتبة الموقع. */
  function libraryEntryCard() {
    function card(title, desc, href, cta) {
      return h('a', { class: 'forum-lib-entry-card', href: href }, [
        h('b', { text: title }),
        h('span', { text: desc }),
        h('em', { text: cta })
      ]);
    }
    return h('section', { class: 'forum-lib-entry', id: 'forumLibraryEntry' }, [
      h('p', { class: 'forum-eyebrow', text: 'القسم الشيعي' }),
      h('h2', { text: 'هذا القسم للحوار والمناقشة' }),
      h('p', { class: 'forum-lib-entry-lede', text: 'أما كتبهم ورواياتهم ووثائقهم فمكانها المكتبة: كتب كاملة تُقرأ من أولها، ووثائق مصورة محفوظة كما هي، وبحث يوصل إليها بكلمة.' }),
      h('div', { class: 'forum-lib-entry-grid' }, [
        card('المكتبة الشيعية', 'كتبهم كاملة، بمصادرها وفهارسها، وبحث داخل الكتاب.', '/v3/library#shia', 'افتح المكتبة الشيعية'),
        card('الوثائق المصورة', 'مخطوطات وصور ووثائق محفوظة بصورتها.', '/v3/library#documents', 'افتح الوثائق المصورة')
      ])
    ]);
  }

  function renderCategory(data) {
    renderViewer(data.viewer);
    state.category = data.category;
    text(el('forumCatTitle'), data.category.title);
    text(el('forumCatSummary'), data.category.summary || '');
    document.title = data.category.title + ' | منتدى استراحة أهل الأثر';
    var badges = el('forumCatBadges');
    clear(badges);
    if (data.category.review_required) badges.appendChild(h('span', { class: 'forum-badge review', text: 'مراجعة قبل النشر' }));
    if (data.category.read_only) badges.appendChild(h('span', { class: 'forum-badge locked', text: 'قراءة فقط' }));
    var previousEntry = el('forumLibraryEntry');
    if (previousEntry && previousEntry.parentNode) previousEntry.parentNode.removeChild(previousEntry);
    var listHost = el('forumThreads');
    clear(listHost);
    if (!data.threads.length) {
      listHost.appendChild(h('p', { class: 'forum-empty', text: 'لا مواضيع منشورة في هذا القسم بعد. كن أول من يكتب.' }));
    } else {
      listHost.appendChild(h('ul', { class: 'forum-thread-list' }, data.threads.map(threadRow)));
    }
    if (data.category.slug === 'rawafid' && listHost && listHost.parentNode) {
      listHost.parentNode.insertBefore(libraryEntryCard(), listHost);
    }
    var pager = el('forumPager');
    clear(pager);
    if (data.page > 1 || data.has_more) {
      var slug = data.category.slug;
      if (data.page > 1) pager.appendChild(h('a', { class: 'forum-btn', href: '/v3/forum.html?cat=' + encodeURIComponent(slug) + '&page=' + (data.page - 1), text: 'الصفحة السابقة' }));
      pager.appendChild(h('span', { class: 'forum-hint', text: 'صفحة ' + data.page }));
      if (data.has_more) pager.appendChild(h('a', { class: 'forum-btn', href: '/v3/forum.html?cat=' + encodeURIComponent(slug) + '&page=' + (data.page + 1), text: 'الصفحة التالية' }));
    }
    var composer = el('forumComposer');
    clear(composer);
    if (!data.viewer.signed_in) composer.appendChild(signInCard('سجّل الدخول لفتح موضوع في ' + data.category.title));
    else if (!data.viewer.can_write) composer.appendChild(h('p', { class: 'forum-empty', text: 'حسابك موقوف عن الكتابة الآن.' }));
    else if (data.category.read_only) composer.appendChild(h('p', { class: 'forum-empty', text: 'هذا القسم للقراءة فقط.' }));
    else composer.appendChild(newThreadForm(data.category));
  }

  function newThreadForm(category) {
    var title = h('input', { type: 'text', id: 'newThreadTitle', maxlength: '180', placeholder: 'عنوان الموضوع' });
    var body = h('textarea', { id: 'newThreadBody', maxlength: '8000', placeholder: 'اكتب موضوعك هنا…' });
    var submit = h('button', { class: 'forum-btn forum-btn-gold', type: 'submit', text: 'أرسل الموضوع' });
    var form = h('form', { class: 'forum-composer' }, [
      h('h2', { text: 'موضوع جديد في ' + category.title }),
      h('label', { for: 'newThreadTitle', text: 'العنوان' }), title,
      h('label', { for: 'newThreadBody', text: 'النص' }), body,
      h('p', { class: 'forum-hint', text: category.review_required
        ? 'المراجعة إلزامية في هذا القسم: يظهر الموضوع بعد اعتماد المشرف.'
        : 'يُنشر الموضوع مباشرة، ولكل مشرف أن يخفيه أو يغلقه بعد ذلك.' }),
      h('div', { class: 'forum-composer-foot' }, [submit])
    ]);
    form.addEventListener('submit', function (event) {
      event.preventDefault();
      submit.disabled = true;
      request('/api/forum/threads', { method: 'POST', body: { category: category.slug, title: title.value, body: body.value } })
        .then(function (result) {
          if (result.status === 'published') { window.location.href = '/v3/forum-thread.html?t=' + encodeURIComponent(result.thread_id); return; }
          notice(result.message || 'موضوعك في قائمة المراجعة.', 'ok');
          form.reset();
          submit.disabled = false;
        })
        .catch(function (error) { notice(error.message, 'error'); submit.disabled = false; });
    });
    return form;
  }

  function loadCategory(slug, page) {
    var host = el('forumThreads');
    if (host) host.appendChild(h('p', { class: 'forum-loading', text: 'جارٍ تحميل المواضيع…' }));
    return request('/api/forum/category/' + encodeURIComponent(slug) + (page > 1 ? '?page=' + page : ''))
      .then(function (data) { clear(host); renderCategory(data); })
      .catch(function (error) { clear(host); notice(error.message, 'error'); });
  }

  /* ————— موضوع واحد: المشاركات والرد ————— */
  function postCard(post, options) {
    var head = [
      h('span', { class: 'forum-post-author', text: post.author }),
      h('span', { text: when(post.created_at) })
    ];
    if (post.mine) head.push(h('span', { class: 'forum-badge mine', text: 'مشاركتك' }));
    var badge = statusBadge(post);
    if (badge) head.push(badge);
    var card = h('article', { class: 'forum-post' + (post.status === 'pending' ? ' is-pending' : '') }, [
      h('div', { class: 'forum-post-head' }, head),
      h('p', { class: 'forum-post-body', text: post.body })
    ]);
    if (options && options.actions) card.appendChild(options.actions);
    return card;
  }

  function moderationActions(kind, id) {
    var box = h('div', { class: 'forum-mod-card-actions' });
    [['approve', 'اعتماد'], ['reject', 'رفض'], ['hide', 'إخفاء']].forEach(function (pair) {
      box.appendChild(h('button', {
        class: 'forum-btn' + (pair[0] === 'approve' ? ' forum-btn-gold' : ''),
        type: 'button',
        text: pair[1],
        'data-review': pair[0],
        'data-kind': kind,
        'data-id': id
      }));
    });
    return box;
  }

  function renderThread(data) {
    renderViewer(data.viewer);
    state.thread = data.thread;
    text(el('forumThreadTitle'), data.thread.title);
    document.title = data.thread.title + ' | منتدى استراحة أهل الأثر';
    var meta = el('forumThreadMeta');
    clear(meta);
    meta.appendChild(h('span', { text: 'بقلم ' + (data.thread.author || 'عضو') }));
    meta.appendChild(h('span', { text: when(data.thread.created_at) }));
    if (data.thread.pinned) meta.appendChild(h('span', { class: 'forum-badge pinned', text: 'مثبّت' }));
    if (data.thread.locked) meta.appendChild(h('span', { class: 'forum-badge locked', text: 'مغلق' }));
    var threadBadge = statusBadge(data.thread);
    if (threadBadge) meta.appendChild(threadBadge);
    var crumbs = el('forumCrumbs');
    clear(crumbs);
    crumbs.appendChild(h('a', { href: '/v3/questions', text: 'السؤال والمشاركة' }));
    crumbs.appendChild(document.createTextNode(' › '));
    crumbs.appendChild(h('a', { href: '/v3/forum.html', text: 'منتدى الحوار' }));
    if (data.category) {
      crumbs.appendChild(document.createTextNode(' › '));
      crumbs.appendChild(h('a', { href: '/v3/forum.html?cat=' + encodeURIComponent(data.category.slug), text: data.category.title }));
    }

    var postsHost = el('forumPosts');
    clear(postsHost);
    data.posts.forEach(function (post, index) {
      var actions = (data.viewer.can_review && index > 0 && post.status === 'published') ? moderationActions('post', post.id) : null;
      postsHost.appendChild(postCard(post, { actions: actions }));
    });

    var composer = el('forumReply');
    clear(composer);
    if (data.thread.locked && !data.viewer.can_review) {
      composer.appendChild(h('p', { class: 'forum-empty', text: 'الموضوع مغلق بقرار المشرف.' }));
    } else if (!data.viewer.signed_in) {
      composer.appendChild(signInCard('سجّل الدخول للرد على هذا الموضوع'));
    } else if (!data.viewer.can_write) {
      composer.appendChild(h('p', { class: 'forum-empty', text: 'حسابك موقوف عن الكتابة الآن.' }));
    } else {
      var body = h('textarea', { id: 'replyBody', maxlength: '8000', placeholder: 'اكتب ردك هنا…' });
      var submit = h('button', { class: 'forum-btn forum-btn-gold', type: 'submit', text: 'أرسل الرد' });
      var form = h('form', { class: 'forum-composer' }, [
        h('h2', { text: 'أضف ردًا' }),
        h('label', { for: 'replyBody', text: 'الرد' }),
        body,
        h('div', { class: 'forum-composer-foot' }, [submit])
      ]);
      form.addEventListener('submit', function (event) {
        event.preventDefault();
        submit.disabled = true;
        request('/api/forum/threads/' + encodeURIComponent(data.thread.id) + '/posts', { method: 'POST', body: { body: body.value } })
          .then(function (result) {
            notice(result.message || 'تم الإرسال.', 'ok');
            loadThread(data.thread.id);
          })
          .catch(function (error) { notice(error.message, 'error'); submit.disabled = false; });
      });
      composer.appendChild(form);
    }

    var modBar = el('forumThreadAdmin');
    clear(modBar);
    if (data.viewer.can_review) {
      modBar.appendChild(h('div', { class: 'forum-mod-card-actions' }, [
        h('button', { class: 'forum-btn', type: 'button', id: 'threadPinToggle', text: data.thread.pinned ? 'إلغاء التثبيت' : 'تثبيت الموضوع' }),
        h('button', { class: 'forum-btn', type: 'button', id: 'threadLockToggle', text: data.thread.locked ? 'فتح الموضوع' : 'إغلاق الموضوع' })
      ]));
    }
  }

  function loadThread(threadId) {
    var host = el('forumPosts');
    if (host) host.appendChild(h('p', { class: 'forum-loading', text: 'جارٍ تحميل الموضوع…' }));
    return request('/api/forum/thread/' + encodeURIComponent(threadId)).then(function (data) {
      clear(host);
      renderThread(data);
    }).catch(function (error) {
      clear(host);
      notice(error.message, 'error');
    });
  }

  /* ————— لوحة المراجعة ————— */
  function modCard(title, meta, body, actions) {
    return h('div', { class: 'forum-mod-card' }, [
      h('h3', { text: title }),
      h('p', { class: 'forum-hint', text: meta }),
      body ? h('p', { class: 'forum-post-body', text: body }) : null,
      actions
    ]);
  }

  function renderQueue(data) {
    renderViewer(data.viewer);
    var threadsHost = el('modThreads');
    clear(threadsHost);
    if (!data.threads.length) threadsHost.appendChild(h('p', { class: 'forum-empty', text: 'لا مواضيع تنتظر المراجعة.' }));
    data.threads.forEach(function (thread) {
      threadsHost.appendChild(modCard(thread.title, thread.author + ' · ' + thread.category + ' · ' + when(thread.created_at), '', moderationActions('thread', thread.id)));
    });
    var postsHost = el('modPosts');
    clear(postsHost);
    if (!data.posts.length) postsHost.appendChild(h('p', { class: 'forum-empty', text: 'لا ردود تنتظر المراجعة.' }));
    data.posts.forEach(function (post) {
      var actions = h('div', { class: 'forum-mod-card-actions' }, [
        h('a', { class: 'forum-btn', href: '/v3/forum-thread.html?t=' + encodeURIComponent(post.thread_id), text: 'افتح الموضوع' })
      ]);
      moderationActions('post', post.id).childNodes.forEach(function (node) { actions.appendChild(node.cloneNode(true)); });
      postsHost.appendChild(modCard(post.thread_title || 'رد', post.author + ' · ' + when(post.created_at), post.body, actions));
    });
    var settingsHost = el('modSettings');
    clear(settingsHost);
    data.categories.forEach(function (category) {
      var review = h('input', { type: 'checkbox', 'data-setting': 'review_required', 'data-slug': category.slug });
      review.checked = Boolean(category.review_required);
      review.disabled = !data.can_manage_settings;
      var readOnly = h('input', { type: 'checkbox', 'data-setting': 'read_only', 'data-slug': category.slug });
      readOnly.checked = Boolean(category.read_only);
      readOnly.disabled = !data.can_manage_settings;
      settingsHost.appendChild(h('div', { class: 'forum-settings-row' }, [
        h('div', {}, [
          h('b', { text: category.title }),
          h('small', { text: data.can_manage_settings ? 'تحويل المراجعة أو القراءة لهذا القسم يسري على المشاركات الجديدة.' : 'الإعدادات يغيّرها مدير المنتدى.' })
        ]),
        h('div', { class: 'forum-actions' }, [
          h('label', { class: 'forum-switch' }, [review, document.createTextNode('مراجعة قبل النشر')]),
          h('label', { class: 'forum-switch' }, [readOnly, document.createTextNode('قراءة فقط')])
        ])
      ]));
    });
    renderVerifications(data.verifications || []);
    show(el('modRoles'), data.viewer.role === 'admin');
  }

  function loadQueue() {
    var host = el('modThreads');
    if (host) host.appendChild(h('p', { class: 'forum-loading', text: 'جارٍ تحميل قائمة المراجعة…' }));
    return request('/api/forum/mod/queue').then(function (data) {
      clear(host);
      show(el('forumModTabs'), true);
      renderQueue(data);
    }).catch(function (error) {
      clear(host);
      show(el('forumModTabs'), false);
      notice(error.message, 'error');
      if (error.status === 403) {
        request('/api/forum/overview').then(function (data) {
          renderViewer(data.viewer);
          if (!data.viewer.signed_in) host.appendChild(signInCard('سجّل الدخول بحساب مشرف'));
          else host.appendChild(h('p', { class: 'forum-empty', text: 'هذا القسم للمشرفين ومدير المنتدى فقط. اطلب من مدير المنتدى منحك دور مشرف من تبويب إعداد الأقسام.' }));
        }).catch(function () { /* بلا بيانات: الرسالة أعلاه كافية */ });
      }
    });
  }

  /* ————— الأحداث المشتركة ————— */
  function bindReviewButtons() {
    document.addEventListener('click', function (event) {
      var button = event.target.closest('[data-review]');
      if (!button) return;
      event.preventDefault();
      var decision = button.getAttribute('data-review');
      var note = '';
      if (decision !== 'approve') {
        var asked = window.prompt('سبب القرار (يظهر في سجل المراجعة، اختياري):', '');
        if (asked === null) return;
        note = asked;
      }
      button.disabled = true;
      request('/api/forum/mod/review', {
        method: 'POST',
        body: { kind: button.getAttribute('data-kind'), id: button.getAttribute('data-id'), decision: decision, note: note }
      }).then(function () {
        notice(decision === 'approve' ? 'تم الاعتماد والنشر.' : 'تم تسجيل القرار.', 'ok');
        if (el('modThreads')) loadQueue(); else if (state.thread) loadThread(state.thread.id);
      }).catch(function (error) { notice(error.message, 'error'); button.disabled = false; });
    });

    var pin = el('threadPinToggle');
    if (pin) pin.addEventListener('click', function () { return setThreadState({ pinned: !(state.thread && state.thread.pinned) }); });
    var lock = el('threadLockToggle');
    if (lock) lock.addEventListener('click', function () { return setThreadState({ locked: !(state.thread && state.thread.locked) }); });
  }

  function setThreadState(patch) {
    if (!state.thread) return Promise.resolve();
    var payload = { id: state.thread.id };
    Object.keys(patch).forEach(function (key) { payload[key] = patch[key]; });
    return request('/api/forum/mod/thread-state', { method: 'POST', body: payload })
      .then(function () { notice('تم تحديث حالة الموضوع.', 'ok'); loadThread(state.thread.id); })
      .catch(function (error) { notice(error.message, 'error'); });
  }

  function bindSettings() {
    document.addEventListener('change', function (event) {
      var input = event.target.closest('[data-setting]');
      if (!input) return;
      var payload = { category: input.getAttribute('data-slug') };
      payload[input.getAttribute('data-setting')] = input.checked;
      input.disabled = true;
      request('/api/forum/mod/settings', { method: 'POST', body: payload })
        .then(function () { notice('تم حفظ الإعداد.', 'ok'); input.disabled = false; })
        .catch(function (error) { notice(error.message, 'error'); input.checked = !input.checked; input.disabled = false; });
    });
  }

  function bindTabs() {
    var tabs = document.querySelectorAll('[data-mod-tab]');
    Array.prototype.forEach.call(tabs, function (tab) {
      tab.addEventListener('click', function () {
        Array.prototype.forEach.call(tabs, function (other) {
          other.setAttribute('aria-selected', other === tab ? 'true' : 'false');
          var panel = el('mod-' + other.getAttribute('data-mod-tab'));
          if (panel) panel.hidden = other !== tab;
        });
      });
    });
  }

  function bindRoles() {
    var form = el('modRoleForm');
    if (!form) return;
    form.addEventListener('submit', function (event) {
      event.preventDefault();
      var email = el('modRoleEmail');
      var role = el('modRoleSelect');
      request('/api/forum/mod/roles', { method: 'POST', body: { email: email.value, role: role.value } })
        .then(function () { notice('تم تحديث الدور.', 'ok'); form.reset(); })
        .catch(function (error) { notice(error.message, 'error'); });
    });
  }

  function bindProfile() {
    var form = el('forumProfileForm');
    if (!form) return;
    form.addEventListener('submit', function (event) {
      event.preventDefault();
      var name = el('forumProfileName');
      request('/api/forum/profile', { method: 'POST', body: { display_name: name.value } })
        .then(function (result) { notice('اسم العرض الآن: ' + result.display_name, 'ok'); })
        .catch(function (error) { notice(error.message, 'error'); });
    });
  }

  function themeToggle() {
    var button = el('forumTheme');
    if (!button) return;
    button.addEventListener('click', function () {
      var next = document.documentElement.getAttribute('data-theme') === 'dark' ? 'light' : 'dark';
      document.documentElement.setAttribute('data-theme', next);
      try { window.localStorage.setItem('haress-v3-theme', next); } catch (error) { /* التخزين مغلق */ }
    });
  }

  function start() {
    var page = document.body.getAttribute('data-forum-page');
    bindReviewButtons();
    themeToggle();
    bindMenu();
    if (page !== 'mod') loadAside();
    if (page === 'verification') {
      loadVerification();
    } else if (page === 'home') {
      var slug = params().get('cat');
      if (slug) {
        show(el('forumHomeView'), false);
        show(el('forumCategoryView'), true);
        loadCategory(slug, Number(params().get('page') || 1));
      } else {
        show(el('forumHomeView'), true);
        show(el('forumCategoryView'), false);
        loadHome();
      }
      bindProfile();
    } else if (page === 'thread') {
      var threadId = params().get('t');
      if (!threadId) { notice('لم يُحدَّد موضوع. ارجع إلى المنتدى واختر موضوعًا.', 'error'); return; }
      loadThread(threadId);
    } else if (page === 'mod') {
      bindTabs();
      bindSettings();
      bindRoles();
      bindVerifyForm();
      loadQueue();
    }
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start);
  else start();

  window.HaressForum = { request: request, when: when };
})();
