/* «منتدى الحوار»: الأقسام والمواضيع والردود.
   القراءة من /api/forum (عامة)، والكتابة تحتاج رمز جلسة الحساب نفسه الذي يستخدمه الموقع.
   كل نص يكتبه العضو يُدرج بـtextContent، فلا يُفسَّر نصّه كوسم في الصفحة. */
(function () {
  'use strict';

  var apiBase = String(window.AHL_API_BASE_URL || '').replace(/\/+$/, '');
  var NAME_KEY = 'haress-forum-name';
  var state = { groups: [], sections: [], section: null, topic: null, token: null, signedIn: false, busy: false };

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

  function status(message, isError) {
    var node = el('forumStatus');
    if (!node) return;
    node.textContent = message || '';
    node.classList.toggle('error', !!isError);
    node.hidden = !message;
  }

  function sectionBySlug(slug) {
    for (var i = 0; i < state.sections.length; i += 1) if (state.sections[i].slug === slug) return state.sections[i];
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

  /* ---------- الأقسام ---------- */

  function sectionCard(section) {
    var button = document.createElement('button');
    button.type = 'button';
    button.className = 'forum-section-card';
    button.setAttribute('data-section', section.slug);

    var title = document.createElement('b');
    title.textContent = section.label;
    button.appendChild(title);

    var summary = document.createElement('span');
    summary.textContent = section.summary || '';
    button.appendChild(summary);

    var meta = document.createElement('span');
    meta.className = 'forum-section-meta';
    var count = document.createElement('em');
    count.textContent = section.topicCount ? section.topicCount + ' موضوعًا' : 'لا مواضيع بعد';
    meta.appendChild(count);
    if (section.lastActivityAt) {
      var last = document.createElement('em');
      last.textContent = 'آخر نشاط: ' + when(section.lastActivityAt);
      meta.appendChild(last);
    }
    button.appendChild(meta);

    button.addEventListener('click', function () { location.hash = '#/s/' + section.slug; });
    return button;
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

    var title = document.createElement('b');
    title.textContent = topic.title;
    button.appendChild(title);

    var meta = document.createElement('span');
    meta.className = 'forum-topic-meta';
    var author = document.createElement('em');
    author.textContent = topic.authorName || '';
    meta.appendChild(author);
    var replies = document.createElement('em');
    replies.textContent = (topic.replyCount || 0) + ' ردًّا';
    meta.appendChild(replies);
    var date = document.createElement('em');
    date.textContent = when(topic.lastActivityAt || topic.createdAt);
    meta.appendChild(date);
    button.appendChild(meta);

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

  function updateCompose(section) {
    var compose = el('forumCompose');
    var hint = el('forumSignInHint');
    var note = el('forumComposeNote');
    var writable = section.writableBy !== 'admins';
    fillComposeSelect(state.sections.filter(function (entry) { return entry.writableBy !== 'admins'; }), section.slug);
    var nameInput = el('forumNewName');
    if (nameInput && !nameInput.value) nameInput.value = savedName();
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
      renderTopicList(section, Array.isArray(result.body.items) ? result.body.items : []);
    }).catch(function () {
      status('تعذر تحميل المواضيع الآن.', true);
      renderTopicList(section, []);
    });
  }

  /* ---------- موضوع واحد ---------- */

  function renderTopic(topic, replies) {
    state.topic = topic;
    el('forumSections').hidden = true;
    show(el('forumTopicList'), false);
    show(el('forumTopic'), true);
    text(el('forumTopicTitle'), topic.title);
    var meta = [];
    if (topic.authorName) meta.push(topic.authorName);
    if (topic.createdAt) meta.push(when(topic.createdAt));
    var section = sectionBySlug(topic.section);
    if (section) meta.push(section.label);
    text(el('forumTopicMeta'), meta.join(' · '));
    text(el('forumTopicBody'), topic.body || '');
    document.title = topic.title + ' | منتدى الحوار';

    var list = el('forumReplyItems');
    list.textContent = '';
    (replies || []).forEach(function (reply) {
      var item = document.createElement('li');
      item.className = 'forum-reply';
      var head = document.createElement('span');
      head.className = 'forum-reply-meta';
      head.textContent = (reply.authorName || '') + (reply.createdAt ? ' · ' + when(reply.createdAt) : '');
      item.appendChild(head);
      var body = document.createElement('p');
      body.textContent = reply.body || '';
      item.appendChild(body);
      list.appendChild(item);
    });
    show(el('forumRepliesEmpty'), !replies || !replies.length);
    text(el('forumReplyCount'), replies && replies.length ? '(' + replies.length + ')' : '');
    show(el('forumReplyForm'), state.signedIn);
    show(el('forumReplySignIn'), !state.signedIn);
    var nameInput = el('forumReplyName');
    if (nameInput && !nameInput.value) nameInput.value = savedName();
  }

  function loadTopic(id) {
    return request('/api/forum/topics/' + encodeURIComponent(id)).then(function (result) {
      if (result.status !== 200 || !result.body || !result.body.topic) {
        status((result.body && result.body.error) || 'الموضوع غير موجود.', true);
        location.hash = '#/';
        return;
      }
      status('', false);
      renderTopic(result.body.topic, Array.isArray(result.body.replies) ? result.body.replies : []);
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
    var newTopicForm = el('forumNewTopicForm');
    if (newTopicForm) newTopicForm.addEventListener('submit', submitTopic);
    var replyForm = el('forumReplyForm');
    if (replyForm) replyForm.addEventListener('submit', submitReply);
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
        return loadSections();
      })
      .then(route);
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start);
  else start();
})();
