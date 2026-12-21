/* «منتدى الحوار»: الأقسام والمواضيع والردود.
   القراءة من /api/forum (عامة)، والكتابة تحتاج رمز جلسة الحساب نفسه الذي يستخدمه الموقع.
   كل نص يكتبه العضو يُدرج بـtextContent، فلا يُفسَّر نصّه كوسم في الصفحة.
   أيقونات الأقسام وحدها تُدرج كوسم، وهي ثابتة في هذا الملف ولا تأتي من الخادم. */
(function () {
  'use strict';

  var apiBase = String(window.AHL_API_BASE_URL || '').replace(/\/+$/, '');
  var NAME_KEY = 'haress-forum-name';
  var THEME_KEY = 'haress-forum-theme';
  var NEW_MS = 48 * 60 * 60 * 1000;
  var state = { groups: [], sections: [], section: null, topic: null, token: null, signedIn: false, me: null, busy: false };

  /* أيقونات الأقسام: خطوط بسيطة بلون الذهب داخل مربع داكن، بلا أي صور خارجية. */
  var ICONS = {
    nukraniyun: '<path d="M4 5.5h11M4 12h9M4 18.5h6"/><circle cx="18" cy="15.5" r="3.2"/>',
    rawafid: '<path d="M12 3.5 5 6.5v5.2c0 4.1 2.9 7.6 7 8.8 4.1-1.2 7-4.7 7-8.8V6.5z"/><path d="m9.5 12 1.8 1.8L15 10"/>',
    ahbash: '<circle cx="12" cy="12" r="8.2"/><path d="M12 7.6v8.8M8.4 9.8h7.2"/>',
    sufiyya: '<path d="M12 20.5c4.2-1.6 6.6-4.8 6.6-8.4A6.6 6.6 0 0 0 12 5.5a6.6 6.6 0 0 0-6.6 6.6c0 3.6 2.4 6.8 6.6 8.4Z"/><path d="M12 9.2v5.4M9.3 11.9h5.4"/>',
    ashaira: '<path d="M4.5 19.5 9 6.5l4.5 13M7 14.5h5"/><path d="M16.5 19.5V9.8M14.6 12l1.9-2.2 1.9 2.2"/>',
    ilhad: '<circle cx="12" cy="12" r="8.4"/><path d="M7.4 7.4l9.2 9.2M16.6 7.4l-9.2 9.2"/>',
    nasara: '<path d="M12 4v16M7.6 9.4h8.8"/>',
    shubuhat: '<path d="M12 3.6 3.9 19.4h16.2z"/><path d="M12 9.4v4.6M12 16.4v.1"/>',
    dawah: '<path d="M4 18.5V8.2l8-4.2 8 4.2v10.3"/><path d="M9 18.5v-5h6v5M4 18.5h16"/>'
  };

  function api(path) { return apiBase + path; }
  function el(id) { return document.getElementById(id); }
  function show(node, visible) { if (node) node.hidden = !visible; }
  function text(node, value) { if (node) node.textContent = value == null ? '' : String(value); }

  var dateFormat = null;
  try {
    dateFormat = new Intl.DateTimeFormat('ar-EG-u-nu-latn', { year: 'numeric', month: 'long', day: 'numeric' });
  } catch (error) { dateFormat = null; }

  function when(value) {
    if (!value) return '';
    var date = new Date(value);
    if (isNaN(date.getTime())) return '';
    return dateFormat ? dateFormat.format(date) : date.toISOString().slice(0, 10);
  }

  /* تاريخ نسبي: أقرب للعين من التاريخ الكامل، ويُقرأ في RTL بلا لبس. */
  function relTime(value) {
    if (!value) return '';
    var date = new Date(value);
    if (isNaN(date.getTime())) return '';
    var diff = Date.now() - date.getTime();
    if (diff < 0) return when(value);
    var minutes = Math.floor(diff / 60000);
    if (minutes < 1) return 'الآن';
    if (minutes < 60) return 'قبل ' + minutes + ' دقيقة';
    var hours = Math.floor(minutes / 60);
    if (hours < 24) return 'قبل ' + hours + ' ساعة';
    var days = Math.floor(hours / 24);
    if (days === 1) return 'أمس';
    if (days < 7) return 'قبل ' + days + ' أيام';
    return when(value);
  }

  function isNew(value) {
    if (!value) return false;
    var date = new Date(value);
    if (isNaN(date.getTime())) return false;
    return Date.now() - date.getTime() < NEW_MS;
  }

  function avatar(name, small) {
    var node = document.createElement('span');
    node.className = 'forum-avatar' + (small ? ' is-sm' : '');
    node.setAttribute('aria-hidden', 'true');
    var letter = String(name || 'ع').trim().charAt(0) || 'ع';
    node.textContent = letter;
    return node;
  }

  function status(message, isError) {
    var node = el('forumStatus');
    if (!node) return;
    node.textContent = message || '';
    node.classList.toggle('error', !!isError);
    node.hidden = !message;
  }

  function sectionBySlug(slug) {
    for (var i = 0; i < state.sections.length; i++) if (state.sections[i].slug === slug) return state.sections[i];
    return null;
  }

  function authReady() { return !!(window.ahlAuth && typeof window.ahlAuth.getAccessToken === 'function'); }

  function waitForAuth(tries) {
    if (authReady()) return Promise.resolve(true);
    if (!tries) return Promise.resolve(false);
    return new Promise(function (resolve) { setTimeout(resolve, 300); })
      .then(function () { return waitForAuth(tries - 1); });
  }

  function loadToken() {
    if (!authReady()) return Promise.resolve(null);
    try {
      return Promise.resolve(window.ahlAuth.getAccessToken()).catch(function () { return null; });
    } catch (error) { return Promise.resolve(null); }
  }

  function request(path, options) {
    var opts = options || {};
    var headers = { Accept: 'application/json' };
    if (opts.body) headers['Content-Type'] = 'application/json';
    if (state.token) headers.Authorization = 'Bearer ' + state.token;
    var init = { method: opts.method || 'GET', headers: headers, credentials: 'omit' };
    if (opts.body) init.body = JSON.stringify(opts.body);
    return fetch(api(path), init).then(function (response) {
      return response.json().catch(function () { return null; }).then(function (body) {
        return { status: response.status, body: body };
      });
    });
  }

  function savedName() {
    try { return String(window.localStorage.getItem(NAME_KEY) || ''); } catch (error) { return ''; }
  }

  function rememberName(value) {
    var name = String(value || '').trim();
    if (!name) return;
    try { window.localStorage.setItem(NAME_KEY, name); } catch (error) { /* التخزين محجوب: الاسم يبقى لهذه الصفحة فقط */ }
  }

  /* ---------- المظهر ---------- */

  function applyTheme(theme) {
    var dark = theme === 'dark';
    document.documentElement.setAttribute('data-theme', dark ? 'dark' : 'light');
    var button = el('forumTheme');
    if (button) {
      button.textContent = dark ? '☀' : '◐';
      button.setAttribute('aria-pressed', dark ? 'true' : 'false');
    }
  }

  function startTheme() {
    var saved = null;
    try { saved = window.localStorage.getItem(THEME_KEY); } catch (error) { saved = null; }
    if (!saved) {
      var prefersDark = false;
      try { prefersDark = !!(window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches); } catch (error) { prefersDark = false; }
      saved = prefersDark ? 'dark' : 'light';
    }
    applyTheme(saved);
    var button = el('forumTheme');
    if (button) button.addEventListener('click', function () {
      var next = document.documentElement.getAttribute('data-theme') === 'dark' ? 'light' : 'dark';
      applyTheme(next);
      try { window.localStorage.setItem(THEME_KEY, next); } catch (error) { /* لا شيء */ }
    });
  }

  /* ---------- الأقسام ---------- */

  function sectionCard(section) {
    var button = document.createElement('button');
    button.type = 'button';
    button.className = 'forum-section-card';
    button.setAttribute('data-section', section.slug);

    var icon = document.createElement('span');
    icon.className = 'forum-section-icon';
    icon.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + (ICONS[section.slug] || ICONS.dawah) + '</svg>';
    button.appendChild(icon);

    var body = document.createElement('span');
    body.className = 'forum-section-body';
    var title = document.createElement('b');
    title.textContent = section.label;
    if (isNew(section.lastActivityAt)) {
      var dot = document.createElement('i');
      dot.className = 'forum-new-dot';
      dot.setAttribute('aria-label', 'جديد');
      title.appendChild(dot);
    }
    body.appendChild(title);
    var summary = document.createElement('p');
    summary.textContent = section.summary || '';
    body.appendChild(summary);
    var last = document.createElement('span');
    last.className = 'forum-section-last';
    if (section.lastTopic) {
      var who = document.createElement('b');
      who.textContent = section.lastTopic.authorName || 'عضو';
      last.appendChild(document.createTextNode('آخر مشاركة: '));
      last.appendChild(who);
      last.appendChild(document.createTextNode(' — ' + (section.lastTopic.title || '') + ' · ' + relTime(section.lastTopic.at)));
    } else {
      last.textContent = 'لا مواضيع بعد — كن أول من يكتب';
    }
    body.appendChild(last);
    button.appendChild(body);

    var counters = document.createElement('span');
    counters.className = 'forum-section-counters';
    var topics = document.createElement('span');
    topics.className = 'forum-counter';
    topics.innerHTML = '<b>' + Number(section.topicCount || 0) + '</b> موضوع';
    counters.appendChild(topics);
    var replies = document.createElement('span');
    replies.className = 'forum-counter';
    replies.innerHTML = '<b>' + Number(section.replyCount || 0) + '</b> رد';
    counters.appendChild(replies);
    button.appendChild(counters);

    button.addEventListener('click', function () { location.hash = '#/s/' + section.slug; });
    return button;
  }

  function renderStats(totals) {
    var box = el('forumStats');
    if (!box) return;
    var t = totals || { topics: 0, replies: 0 };
    text(el('forumStatTopics'), t.topics);
    text(el('forumStatReplies'), t.replies);
    text(el('forumStatSections'), state.sections.length || 9);
    show(box, true);
  }

  function renderSections() {
    var host = el('forumSectionGroups');
    if (!host) return;
    host.textContent = '';
    state.groups.forEach(function (group) {
      var members = state.sections.filter(function (section) { return section.group === group.slug; });
      if (!members.length) return;
      var block = document.createElement('section');
      block.className = 'forum-group';
      var heading = document.createElement('h3');
      heading.textContent = group.label;
      block.appendChild(heading);
      var list = document.createElement('div');
      list.className = 'forum-group-list';
      members.forEach(function (section) { list.appendChild(sectionCard(section)); });
      block.appendChild(list);
      host.appendChild(block);
    });
  }

  function loadSections() {
    return request('/api/forum/sections').then(function (result) {
      if (result.status !== 200 || !result.body) {
        status((result.body && result.body.error) || 'تعذر تحميل المنتدى الآن.', true);
        return null;
      }
      state.groups = Array.isArray(result.body.groups) ? result.body.groups : [];
      state.sections = Array.isArray(result.body.sections) ? result.body.sections : [];
      renderStats(result.body.totals);
      renderSections();
      return state.sections;
    }).catch(function () {
      status('تعذر تحميل المنتدى الآن.', true);
      return null;
    });
  }

  /* ---------- المواضيع ---------- */

  function topicRow(topic) {
    var item = document.createElement('li');
    item.className = 'forum-topic';
    var button = document.createElement('button');
    button.type = 'button';

    button.appendChild(avatar(topic.authorName, false));

    var main = document.createElement('span');
    main.className = 'forum-topic-main';
    var title = document.createElement('span');
    title.className = 'forum-topic-title';
    title.textContent = topic.title;
    main.appendChild(title);
    var meta = document.createElement('span');
    meta.className = 'forum-topic-meta';
    var author = document.createElement('em');
    author.textContent = topic.authorName || 'عضو';
    meta.appendChild(author);
    var date = document.createElement('em');
    date.textContent = relTime(topic.lastActivityAt || topic.createdAt);
    meta.appendChild(date);
    main.appendChild(meta);
    button.appendChild(main);

    var side = document.createElement('span');
    side.className = 'forum-topic-side';
    if (topic.pinned) {
      var pin = document.createElement('span');
      pin.className = 'forum-badge is-pinned';
      pin.textContent = 'مثبت';
      side.appendChild(pin);
    }
    if (topic.locked) {
      var lock = document.createElement('span');
      lock.className = 'forum-badge is-locked';
      lock.textContent = 'مقفل';
      side.appendChild(lock);
    }
    if (isNew(topic.createdAt)) {
      var badge = document.createElement('span');
      badge.className = 'forum-badge is-new';
      badge.textContent = 'جديد';
      side.appendChild(badge);
    }
    var replies = document.createElement('span');
    replies.className = 'forum-counter';
    replies.innerHTML = '<b>' + Number(topic.replyCount || 0) + '</b> رد';
    side.appendChild(replies);
    button.appendChild(side);

    button.addEventListener('click', function () { location.hash = '#/t/' + topic.id; });
    item.appendChild(button);
    return item;
  }

  function fillComposeSelect(sections, current) {
    var select = el('forumNewSection');
    if (!select) return;
    select.textContent = '';
    sections.forEach(function (section) {
      var option = document.createElement('option');
      option.value = section.slug;
      option.textContent = section.label;
      if (section.slug === current) option.selected = true;
      select.appendChild(option);
    });
  }

  function renderTopicList(section, items) {
    var list = el('forumTopicItems');
    if (!list) return;
    list.textContent = '';
    items.forEach(function (topic) { list.appendChild(topicRow(topic)); });
    show(el('forumListEmpty'), items.length === 0);
  }

  function appendMore(section, nextOffset, hasMore) {
    var list = el('forumTopicItems');
    if (!list || !hasMore) return;
    var row = document.createElement('div');
    row.className = 'forum-more';
    var button = document.createElement('button');
    button.type = 'button';
    button.className = 'forum-more-btn';
    button.textContent = 'المزيد من المواضيع';
    button.addEventListener('click', function () {
      button.disabled = true;
      request('/api/forum/topics?section=' + encodeURIComponent(section.slug) + '&offset=' + nextOffset)
        .then(function (result) {
          if (result.status !== 200 || !result.body) throw new Error('failed');
          var items = Array.isArray(result.body.items) ? result.body.items : [];
          items.forEach(function (topic) { list.insertBefore(topicRow(topic), row); });
          row.remove();
          appendMore(section, nextOffset + items.length, result.body.hasMore);
        })
        .catch(function () {
          button.disabled = false;
          status('تعذر تحميل المزيد الآن.', true);
        });
    });
    row.appendChild(button);
    list.appendChild(row);
  }

  function updateCompose(section) {
    var compose = el('forumCompose');
    var hint = el('forumSignInHint');
    var note = el('forumComposeNote');
    var writable = section.writableBy !== 'admins';
    fillComposeSelect(state.sections.filter(function (entry) { return entry.writableBy !== 'admins'; }), section.slug);
    applyName();
    if (!writable) {
      show(compose, false);
      show(hint, false);
      show(note, true);
      text(note, 'الكتابة في هذا القسم للمشرفين وحدهم: تُعرض المواضيع فيه بعد مراجعتها، ويُقرأ للجميع.');
      return;
    }
    show(note, false);
    show(compose, true);
    show(el('forumNewTopicForm'), state.signedIn);
    show(hint, !state.signedIn);
  }

  function loadTopics(section) {
    state.section = section;
    el('forumSections').hidden = true;
    show(el('forumTopic'), false);
    show(el('forumTopicList'), true);
    text(el('forumListTitle'), section.label);
    text(el('forumListSummary'), section.summary || '');
    document.title = section.label + ' | منتدى الحوار';
    updateCompose(section);
    return request('/api/forum/topics?section=' + encodeURIComponent(section.slug)).then(function (result) {
      if (result.status !== 200 || !result.body) {
        status((result.body && result.body.error) || 'تعذر تحميل المواضيع الآن.', true);
        renderTopicList(section, []);
        return;
      }
      status('', false);
      var items = Array.isArray(result.body.items) ? result.body.items : [];
      renderTopicList(section, items);
      appendMore(section, items.length, result.body.hasMore);
    }).catch(function () {
      status('تعذر تحميل المواضيع الآن.', true);
      renderTopicList(section, []);
    });
  }

  /* بحث الموقع من رأس المنتدى: ينتقل إلى صفحة البحث الموحّد بنفس الكلمة. */
  (function () {
    var form = el('forumSiteSearch');
    if (!form) return;
    form.addEventListener('submit', function (event) {
      event.preventDefault();
      var input = el('forumSiteSearchInput');
      var term = input ? input.value.trim() : '';
      location.href = '/v3/search' + (term ? '?q=' + encodeURIComponent(term) : '');
    });
  })();

  /* ---------- موضوع واحد ---------- */

  /* ---------- أزرار المشاركة: تعديل، حذف، إبلاغ، وإدارة ---------- */

  function actButton(label, onClick) {
    var button = document.createElement('button');
    button.type = 'button';
    button.className = 'forum-link forum-action';
    button.textContent = label;
    button.addEventListener('click', onClick);
    return button;
  }

  function actionRow(actions) {
    var row = document.createElement('div');
    row.className = 'forum-actions-row';
    actions.forEach(function (button) { row.appendChild(button); });
    return row;
  }

  /* محرر داخل الصفحة بدل نافذة منبثقة: يحفظ التعديل أو يرجّع النص كما كان. */
  function inlineEditor(host, value, onSave) {
    var box = document.createElement('div');
    box.className = 'forum-inline';
    var area = document.createElement('textarea');
    area.rows = 5;
    area.maxLength = 5000;
    area.value = value || '';
    box.appendChild(area);
    var row = document.createElement('div');
    row.className = 'forum-actions-row';
    var save = actButton('حفظ', function () {
      var text = area.value.trim();
      if (text.length < 2) { status('النص قصير جدًا.', true); return; }
      onSave(text, function (message) { if (message) status(message, true); });
    });
    var cancel = actButton('إلغاء', function () { box.remove(); });
    row.appendChild(save);
    row.appendChild(cancel);
    box.appendChild(row);
    host.appendChild(box);
    area.focus();
  }

  function inlineReport(host, targetType, targetId) {
    var box = document.createElement('div');
    box.className = 'forum-inline';
    var area = document.createElement('textarea');
    area.rows = 3;
    area.maxLength = 500;
    area.placeholder = 'اكتب سبب الإبلاغ للمشرفين (٤ أحرف على الأقل).';
    box.appendChild(area);
    var row = document.createElement('div');
    row.className = 'forum-actions-row';
    row.appendChild(actButton('أرسل الإبلاغ', function () {
      var reason = area.value.trim();
      if (reason.length < 4) { status('اكتب سببًا للإبلاغ أولًا.', true); return; }
      request('/api/forum/reports', { method: 'POST', body: { targetType: targetType, targetId: targetId, reason: reason } })
        .then(function (result) {
          if (result.status === 201) { box.remove(); status('وصل الإبلاغ إلى المشرفين، جزاك الله خيرًا.', false); }
          else status((result.body && result.body.error) || 'تعذر إرسال الإبلاغ الآن.', true);
        })
        .catch(function () { status('تعذر إرسال الإبلاغ الآن.', true); });
    }));
    row.appendChild(actButton('إلغاء', function () { box.remove(); }));
    box.appendChild(row);
    host.appendChild(box);
    area.focus();
  }

  function removePost(path, backToSection) {
    if (!window.confirm('تأكيد الحذف؟ لا يمكن الرجوع بعد الحفظ.')) return;
    request(path, { method: 'DELETE' }).then(function (result) {
      if (result.status === 200) {
        status('تم الحذف.', false);
        if (backToSection && state.section) location.hash = '#/s/' + state.section.slug;
        else if (state.topic) loadTopic(state.topic.id);
      } else {
        status((result.body && result.body.error) || 'تعذر الحذف الآن.', true);
      }
    }).catch(function () { status('تعذر الحذف الآن.', true); });
  }

  function moderate(body) {
    if (!state.topic) return;
    request('/api/forum/topics/' + encodeURIComponent(state.topic.id) + '/moderation', { method: 'POST', body: body })
      .then(function (result) {
        if (result.status === 200) { status('تم.', false); return loadTopic(state.topic.id); }
        status((result.body && result.body.error) || 'تعذر تنفيذ العملية.', true);
        return null;
      })
      .catch(function () { status('تعذر تنفيذ العملية.', true); });
  }

  function topicActions(topic, canModerate, host) {
    var actions = [];
    if (topic.mine || canModerate) {
      actions.push(actButton('تعديل', function () {
        inlineEditor(host, topic.body, function (text, fail) {
          request('/api/forum/topics/' + encodeURIComponent(topic.id), { method: 'PATCH', body: { body: text } })
            .then(function (result) {
              if (result.status === 200) { status('تم تعديل الموضوع.', false); loadTopic(topic.id); }
              else fail((result.body && result.body.error) || 'تعذر التعديل الآن.');
            }).catch(function () { fail('تعذر التعديل الآن.'); });
        });
      }));
      actions.push(actButton('حذف', function () { removePost('/api/forum/topics/' + encodeURIComponent(topic.id), true); }));
    } else if (state.signedIn) {
      actions.push(actButton('إبلاغ', function () { inlineReport(host, 'topic', topic.id); }));
    }
    if (canModerate) {
      actions.push(actButton(topic.pinned ? 'إلغاء التثبيت' : 'تثبيت', function () { moderate({ pinned: !topic.pinned }); }));
      actions.push(actButton(topic.locked ? 'فتح الموضوع' : 'قفل الموضوع', function () { moderate({ locked: !topic.locked }); }));
      actions.push(actButton('نقل…', function () {
        var select = document.createElement('select');
        select.className = 'forum-move-select';
        state.sections.forEach(function (section) {
          var option = document.createElement('option');
          option.value = section.slug;
          option.textContent = section.label;
          if (section.slug === topic.section) option.selected = true;
          select.appendChild(option);
        });
        select.addEventListener('change', function () { moderate({ section: select.value }); });
        host.appendChild(select);
      }));
    }
    if (actions.length) host.appendChild(actionRow(actions));
  }

  function replyActions(reply, canModerate, host) {
    var actions = [];
    if (reply.mine || canModerate) {
      actions.push(actButton('تعديل', function () {
        inlineEditor(host, reply.body, function (text, fail) {
          request('/api/forum/replies/' + encodeURIComponent(reply.id), { method: 'PATCH', body: { body: text } })
            .then(function (result) {
              if (result.status === 200) { status('تم تعديل الرد.', false); loadTopic(state.topic.id); }
              else fail((result.body && result.body.error) || 'تعذر التعديل الآن.');
            }).catch(function () { fail('تعذر التعديل الآن.'); });
        });
      }));
      actions.push(actButton('حذف', function () { removePost('/api/forum/replies/' + encodeURIComponent(reply.id), false); }));
    } else if (state.signedIn) {
      actions.push(actButton('إبلاغ', function () { inlineReport(host, 'reply', reply.id); }));
    }
    if (actions.length) host.appendChild(actionRow(actions));
  }

  function renderTopic(topic, replies, canModerate) {
    state.topic = topic;
    el('forumSections').hidden = true;
    show(el('forumTopicList'), false);
    show(el('forumTopic'), true);

    text(el('forumTopicTitle'), topic.title);

    var head = el('forumTopicHead');
    if (head) {
      head.textContent = '';
      head.appendChild(avatar(topic.authorName, false));
      var who = document.createElement('span');
      who.className = 'forum-post-who';
      var name = document.createElement('b');
      name.textContent = topic.authorName || 'عضو';
      who.appendChild(name);
      var sub = document.createElement('span');
      var section = sectionBySlug(topic.section);
      var parts = [];
      if (section) parts.push(section.label);
      if (topic.createdAt) parts.push(when(topic.createdAt));
      sub.textContent = parts.join(' · ');
      who.appendChild(sub);
      head.appendChild(who);
    }
    text(el('forumTopicBody'), topic.body || '');
    var actionsHost = el('forumTopicActions');
    if (actionsHost) {
      actionsHost.textContent = '';
      topicActions(topic, Boolean(canModerate), actionsHost);
    }
    document.title = topic.title + ' | منتدى الحوار';

    var list = el('forumReplyItems');
    list.textContent = '';
    (replies || []).forEach(function (reply) {
      var item = document.createElement('li');
      item.className = 'forum-reply';
      item.appendChild(avatar(reply.authorName, true));
      var body = document.createElement('div');
      body.className = 'forum-reply-body';
      var meta = document.createElement('div');
      meta.className = 'forum-reply-who';
      var name = document.createElement('b');
      name.textContent = reply.authorName || 'عضو';
      meta.appendChild(name);
      var time = document.createElement('span');
      time.textContent = relTime(reply.createdAt);
      meta.appendChild(time);
      body.appendChild(meta);
      var p = document.createElement('p');
      p.textContent = reply.body || '';
      body.appendChild(p);
      if (reply.editedAt) {
        var edited = document.createElement('span');
        edited.className = 'forum-edited';
        edited.textContent = 'عُدّل ' + relTime(reply.editedAt);
        body.appendChild(edited);
      }
      replyActions(reply, Boolean(canModerate), body);
      item.appendChild(body);
      list.appendChild(item);
    });
    show(el('forumRepliesEmpty'), !replies || !replies.length);
    text(el('forumReplyCount'), replies && replies.length ? '(' + replies.length + ')' : '');
    var locked = Boolean(topic.locked);
    show(el('forumReplyForm'), state.signedIn && !locked);
    show(el('forumReplySignIn'), !state.signedIn && !locked);
    var lockNote = el('forumLockNote');
    if (lockNote) {
      lockNote.hidden = !locked;
      lockNote.textContent = locked ? 'هذا الموضوع مقفل، ولا يُقبل فيه رد جديد.' : '';
    }
    applyName();
  }

  function loadTopic(id) {
    return request('/api/forum/topics/' + encodeURIComponent(id)).then(function (result) {
      if (result.status !== 200 || !result.body || !result.body.topic) {
        status((result.body && result.body.error) || 'الموضوع غير موجود.', true);
        location.hash = '#/';
        return;
      }
      status('', false);
      renderTopic(result.body.topic, Array.isArray(result.body.replies) ? result.body.replies : [], Boolean(result.body.canModerate));
    }).catch(function () {
      status('تعذر تحميل الموضوع الآن.', true);
    });
  }

  /* ---------- الكتابة ---------- */

  function submitTopic(event) {
    event.preventDefault();
    if (state.busy) return;
    var section = el('forumNewSection');
    var title = el('forumNewTitle');
    var body = el('forumNewBody');
    var name = el('forumNewName');
    var button = el('forumNewSubmit');
    var payload = {
      section: section ? section.value : '',
      title: title ? title.value.trim() : '',
      body: body ? body.value.trim() : ''
    };
    if (name && name.value.trim()) payload.authorName = name.value.trim();
    if (payload.title.length < 6) { status('العنوان قصير: اكتب عنوانًا يبيّن المسألة (٦ أحرف على الأقل).', true); return; }
    if (payload.body.length < 20) { status('النص قصير: اكتب المسألة أو المقال (٢٠ حرفًا على الأقل).', true); return; }
    state.busy = true;
    if (button) button.disabled = true;
    request('/api/forum/topics', { method: 'POST', body: payload }).then(function (result) {
      if (result.status === 201 && result.body && result.body.topic) {
        rememberName(payload.authorName);
        if (title) title.value = '';
        if (body) body.value = '';
        status('', false);
        location.hash = '#/t/' + result.body.topic.id;
        return;
      }
      status((result.body && result.body.error) || 'تعذر نشر الموضوع الآن.', true);
    }).catch(function () {
      status('تعذر نشر الموضوع الآن.', true);
    }).then(function () {
      state.busy = false;
      if (button) button.disabled = false;
    });
  }

  function submitReply(event) {
    event.preventDefault();
    if (state.busy || !state.topic) return;
    var body = el('forumReplyBody');
    var name = el('forumReplyName');
    var button = el('forumReplySubmit');
    var payload = { body: body ? body.value.trim() : '' };
    if (name && name.value.trim()) payload.authorName = name.value.trim();
    if (payload.body.length < 2) { status('اكتب ردًّا أولًا.', true); return; }
    state.busy = true;
    if (button) button.disabled = true;
    request('/api/forum/topics/' + encodeURIComponent(state.topic.id) + '/replies', { method: 'POST', body: payload })
      .then(function (result) {
        if (result.status === 201) {
          rememberName(payload.authorName);
          if (body) body.value = '';
          status('', false);
          return loadTopic(state.topic.id);
        }
        status((result.body && result.body.error) || 'تعذر إرسال الرد الآن.', true);
      })
      .catch(function () { status('تعذر إرسال الرد الآن.', true); })
      .then(function () {
        state.busy = false;
        if (button) button.disabled = false;
      });
  }

  function nameInputs() {
    return [el('forumNewName'), el('forumReplyName')].filter(Boolean);
  }

  /* الاسم الدائم يظهر في الحقلين ويُقفل التعديل، فلا يُكتب اسم مختلف مع كل مشاركة. */
  function applyName() {
    var permanent = state.me && state.me.permanentName ? state.me.displayName : '';
    nameInputs().forEach(function (input) {
      if (permanent) { input.value = permanent; input.readOnly = true; }
      else if (!input.value) input.value = savedName();
    });
    var line = el('forumNameLine');
    if (line) line.hidden = !state.signedIn || Boolean(permanent);
  }

  function savePermanentName() {
    var input = el('forumNewName');
    var name = input ? input.value.trim() : '';
    if (name.length < 2) { status('اكتب اسمًا من حرفين على الأقل أولًا.', true); return; }
    request('/api/forum/me', { method: 'PUT', body: { displayName: name } }).then(function (result) {
      if (result.status !== 200) {
        status((result.body && result.body.error) || 'تعذر حفظ الاسم الآن.', true);
        return;
      }
      state.me = { displayName: result.body.displayName, permanentName: true };
      rememberName(result.body.displayName);
      applyName();
      status('حفظنا اسمك: ' + result.body.displayName + '.', false);
    }).catch(function () { status('تعذر حفظ الاسم الآن.', true); });
  }

  /* ---------- التنبيهات ---------- */

  function renderNotifications(payload) {
    var panel = el('forumNotifPanel');
    var bell = el('forumBell');
    var count = el('forumBellCount');
    if (!panel || !bell) return;
    var items = payload && Array.isArray(payload.items) ? payload.items : [];
    var unseen = payload && typeof payload.unseen === 'number' ? payload.unseen : 0;
    if (count) {
      count.textContent = unseen > 0 ? String(unseen) : '';
      count.hidden = unseen === 0;
    }
    show(bell, state.signedIn);
    panel.textContent = '';
    var head = document.createElement('div');
    head.className = 'forum-notif-head';
    var title = document.createElement('b');
    title.textContent = 'تنبيهاتك';
    head.appendChild(title);
    panel.appendChild(head);
    if (!items.length) {
      var empty = document.createElement('p');
      empty.className = 'forum-muted';
      empty.textContent = 'لا تنبيهات بعد. لما حد يرد على موضوعك هيوصلك هنا.';
      panel.appendChild(empty);
      return;
    }
    items.forEach(function (item) {
      var button = document.createElement('button');
      button.type = 'button';
      button.className = 'forum-notif' + (item.seen ? '' : ' is-unseen');
      var who = document.createElement('b');
      who.textContent = item.actorName || 'عضو';
      button.appendChild(who);
      var line = document.createElement('span');
      line.textContent = 'ردّ على موضوعك · ' + relTime(item.createdAt);
      button.appendChild(line);
      if (item.snippet) {
        var snip = document.createElement('em');
        snip.textContent = item.snippet;
        button.appendChild(snip);
      }
      button.addEventListener('click', function () {
        panel.hidden = true;
        location.hash = '#/t/' + item.topicId;
      });
      panel.appendChild(button);
    });
  }

  function loadNotifications() {
    if (!state.signedIn) { show(el('forumBell'), false); return Promise.resolve(null); }
    return request('/api/forum/notifications').then(function (result) {
      if (result.status === 200 && result.body) renderNotifications(result.body);
      return null;
    }).catch(function () { return null; });
  }

  function toggleNotifications() {
    var panel = el('forumNotifPanel');
    if (!panel) return;
    var willOpen = panel.hidden;
    panel.hidden = !willOpen;
    if (!willOpen) return;
    request('/api/forum/notifications/seen', { method: 'POST' }).then(function () {
      var count = el('forumBellCount');
      if (count) { count.textContent = ''; count.hidden = true; }
    }).catch(function () { return null; });
  }

  /* ---------- البحث ---------- */

  function renderSearchResults(payload) {
    var host = el('forumSearchResults');
    if (!host) return;
    host.textContent = '';
    var items = payload && Array.isArray(payload.items) ? payload.items : [];
    if (!items.length) {
      var none = document.createElement('p');
      none.className = 'forum-muted';
      none.textContent = 'لا نتائج في المنتدى لهذه الكلمة.';
      host.appendChild(none);
      host.hidden = false;
      return;
    }
    var list = document.createElement('ol');
    list.className = 'forum-topics';
    items.forEach(function (topic) { list.appendChild(topicRow(topic)); });
    host.appendChild(list);
    host.hidden = false;
  }

  function submitSearch(event) {
    event.preventDefault();
    var input = el('forumSearchInput');
    var term = input ? input.value.trim() : '';
    if (term.length < 2) { status('اكتب كلمتين على الأقل للبحث.', true); return; }
    request('/api/forum/search?q=' + encodeURIComponent(term)).then(function (result) {
      if (result.status !== 200 || !result.body) {
        status((result.body && result.body.error) || 'تعذر البحث الآن.', true);
        return;
      }
      status('', false);
      renderSearchResults(result.body);
    }).catch(function () { status('تعذر البحث الآن.', true); });
  }

  /* ---------- التوجيه ---------- */

  function route() {
    var parts = String(location.hash || '').replace(/^#\/?/, '').split('/').filter(Boolean);
    if (parts[0] === 't' && parts[1]) { loadTopic(parts[1]); return; }
    if (parts[0] === 's' && parts[1]) {
      var section = sectionBySlug(parts[1]);
      if (section) { loadTopics(section); return; }
    }
    show(el('forumTopicList'), false);
    show(el('forumTopic'), false);
    el('forumSections').hidden = false;
    document.title = 'منتدى الحوار | استراحة أهل الأثر';
  }

  function start() {
    startTheme();
    var newTopicForm = el('forumNewTopicForm');
    if (newTopicForm) newTopicForm.addEventListener('submit', submitTopic);
    var replyForm = el('forumReplyForm');
    if (replyForm) replyForm.addEventListener('submit', submitReply);
    var bell = el('forumBell');
    if (bell) bell.addEventListener('click', toggleNotifications);
    var searchForm = el('forumSearchForm');
    if (searchForm) searchForm.addEventListener('submit', submitSearch);
    var saveName = el('forumSaveName');
    if (saveName) saveName.addEventListener('click', savePermanentName);
    var back = el('forumBackToSections');
    if (back) back.addEventListener('click', function () { location.hash = '#/'; });
    var backToList = el('forumBackToList');
    if (backToList) backToList.addEventListener('click', function () {
      location.hash = state.section ? '#/s/' + state.section.slug : '#/';
    });
    window.addEventListener('hashchange', route);

    waitForAuth(10)
      .then(loadToken)
      .then(function (token) {
        state.token = token || null;
        state.signedIn = Boolean(token);
        if (!state.signedIn) return null;
        return request('/api/forum/me').then(function (result) {
          if (result.status === 200 && result.body) state.me = result.body;
          return null;
        }).catch(function () { return null; });
      })
      .then(loadSections)
      .then(function (sections) { loadNotifications(); return sections; })
      .then(route);
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start);
  else start();
})();
