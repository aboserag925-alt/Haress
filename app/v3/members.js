/* قسم المشتركين: شارة العضوية، وقسم يفتح للمشترك النشط، وترحيب عند أول تفعيل.
   حالة الاشتراك تُقرأ من الخادم وحده (/api/member/me). لا شيء هنا يخزّنها في المتصفح
   ولا يستنتجها من إعداد محلي، فالشارة لا يستطيع العضو منحها لنفسه. */
(function () {
  'use strict';
  var apiBase = String(window.AHL_API_BASE_URL || '').replace(/\/+$/, '');
  var state = { me: null, library: null, preview: null, busy: false, shown: false };

  function api(path) { return readerMode() ? path : apiBase + path; }
  function el(id) { return document.getElementById(id); }
  function text(node, value) { if (node) node.textContent = value == null ? '' : String(value); }
  function show(node, visible) { if (node) node.hidden = !visible; }

  function status(message, error) {
    var node = el('membersStatus');
    if (!node) return;
    node.textContent = message || '';
    node.hidden = !message;
    node.classList.toggle('error', !!error);
  }

  function authReady() { return !!(window.ahlAuth && typeof window.ahlAuth.getAccessToken === 'function'); }

  /* الجلسة تُحفظ في تخزين التبويب (sessionStorage) منذ ٢٤ ديسمبر ٢٠٢٦، وتبقى قراءة localStorage
     لتغطية جلسة قديمة لم تُنقل بعد. أي مكان منهما فيه مفتاح جلسة يعني أن هناك من سجّل الدخول. */
  function storedSession() {
    var stores = [];
    try { stores.push(window.sessionStorage); } catch (error) { /* محجوب */ }
    try { stores.push(window.localStorage); } catch (error) { /* محجوب */ }
    for (var s = 0; s < stores.length; s += 1) {
      try {
        var storage = stores[s];
        for (var i = 0; i < storage.length; i += 1) {
          var key = storage.key(i);
          if (key && key.indexOf('ahl-athar-auth') === 0) return true;
        }
      } catch (error) { /* تخزين محجوب: نجرّب اللي بعده */ }
    }
    return false;
  }

  function token() {
    if (!authReady()) return Promise.resolve(null);
    try { return Promise.resolve(window.ahlAuth.getAccessToken()).catch(function () { return null; }); }
    catch (error) { return Promise.resolve(null); }
  }

  /* The auth bundle loads on demand. Wait for it briefly before deciding nobody is signed in. */
  function waitForAuth(tries) {
    if (authReady()) return Promise.resolve(true);
    if (!tries) return Promise.resolve(false);
    return new Promise(function (resolve) { setTimeout(resolve, 300); })
      .then(function () { return waitForAuth(tries - 1); });
  }

  function request(path, options) {
    var opts = options || {};
    return token().then(function (value) {
      var headers = { Accept: 'application/json' };
      if (opts.body) headers['Content-Type'] = 'application/json';
      if (value) headers.Authorization = 'Bearer ' + value;
      var init = { method: opts.method || 'GET', headers: headers, credentials: 'omit' };
      if (opts.body) init.body = JSON.stringify(opts.body);
      return fetch(api(path), init).then(function (response) {
        return response.json().catch(function () { return null; }).then(function (body) {
          return { status: response.status, body: body };
        });
      });
    });
  }

  function paintBadge(active) {
    show(el('memberChip'), active);
    show(el('accountMemberBadge'), active);
  }

  function subscriptionActive(me) { return !!(me && me.subscription && me.subscription.active); }

  function refresh() {
    return request('/api/member/me').then(function (result) {
      if (result.status === 200 && result.body) {
        state.me = result.body;
        paintBadge(subscriptionActive(result.body));
        return result.body;
      }
      state.me = null;
      paintBadge(false);
      return null;
    }).catch(function () { paintBadge(false); return null; });
  }

  function itemRow(entry) {
    var li = document.createElement('li');
    li.className = 'member-item';
    var main = document.createElement('div');
    main.className = 'member-item-main';
    var name = document.createElement('b');
    name.textContent = entry.title || '';
    main.appendChild(name);
    if (entry.meta) {
      var meta = document.createElement('small');
      meta.textContent = entry.meta;
      main.appendChild(meta);
    }
    li.appendChild(main);
    if (entry.href) {
      var link = document.createElement('a');
      link.className = 'member-item-link';
      link.href = entry.href;
      link.target = '_blank';
      link.rel = 'noopener noreferrer';
      link.textContent = entry.cta || 'فتح';
      li.appendChild(link);
    }
    return li;
  }

  function fill(node, rows) {
    if (!node) return;
    node.textContent = '';
    if (!rows.length) {
      var empty = document.createElement('li');
      empty.className = 'member-empty';
      empty.textContent = 'لا يوجد شيء هنا بعد.';
      node.appendChild(empty);
      return;
    }
    rows.forEach(function (row) { node.appendChild(itemRow(row)); });
  }

  function lessonRow(item) {
    var meta = [];
    if (item.category) meta.push(item.category);
    if (item.sheikh) meta.push(item.sheikh);
    if (item.starts_at) meta.push(String(item.starts_at).slice(0, 10));
    var href = item.recording_url || item.stream_url || '';
    return {
      title: item.title || '',
      meta: meta.join(' · '),
      href: href,
      cta: item.recording_url ? 'استمع' : (item.stream_url ? 'شاهد' : '')
    };
  }

  function archiveRow(item) {
    var meta = [];
    if (item.duration) meta.push(item.duration);
    if (item.by) meta.push(item.by);
    /* كل صف يفتح صفحة الدرس التي تشغّل التسجيل داخل الموقع، فلا يخرج المشترك إلى مصدر خارجي. */
    return { title: item.title || '', meta: meta.join(' · '), href: item.url || '', cta: 'استمع' };
  }

  function earlyRow(item) {
    var meta = item.early ? 'وصول مبكر — قبل النشر العام' : 'صدر للعامة';
    if (item.summary) meta = item.summary + ' — ' + meta;
    return { title: item.title || '', meta: meta, href: item.url || '', cta: 'فتح' };
  }

  function renderWelcome(me) {
    var panel = el('membersWelcome');
    var welcome = me && me.welcome;
    var pending = !!(me && me.subscription && me.subscription.welcome_pending);
    if (!panel) return;
    panel.hidden = !(pending && welcome);
    if (panel.hidden) return;
    text(el('membersWelcomeTitle'), welcome.title);
    text(el('membersWelcomeBody'), welcome.body);
    text(el('membersWelcomeSignature'), welcome.signature);
    var early = (me.early_access || []).filter(function (item) { return item.early; });
    fill(el('membersWelcomeEarly'), early.slice(0, 5).map(earlyRow));
    show(el('membersWelcomeEarlyWrap'), early.length > 0);
  }

  function renderSignedOut() {
    show(el('membersSignedOut'), true);
    show(el('membersPreview'), false);
    show(el('membersLibrary'), false);
    show(el('membersWelcome'), false);
    status('');
  }

  function readerMode() {
    return document.documentElement &&
      document.documentElement.getAttribute('data-haress-reader') === 'true';
  }

  function renderReaderInactive() {
    state.library = null;
    show(el('membersSignedOut'), false);
    show(el('membersWelcome'), false);
    show(el('membersLibrary'), false);
    show(el('membersPreview'), false);
    status('غير مشترك.');
  }

  function renderPreview(preview) {
    show(el('membersSignedOut'), false);
    show(el('membersWelcome'), false);
    show(el('membersLibrary'), false);
    show(el('membersPreview'), true);
    var counts = (preview && preview.counts) || {};
    text(el('membersCountLessons'), counts.lessons ? String(counts.lessons) : '—');
    text(el('membersCountArchive'), counts.archive ? String(counts.archive) : '—');
    text(el('membersCountEarly'), counts.early_access ? String(counts.early_access) : '—');
    fill(el('membersPreviewLessons'), ((preview && preview.lessons) || []).map(function (item) {
      return { title: item.title, meta: [item.category, item.sheikh].filter(Boolean).join(' · ') };
    }));
    var subscribe = (preview && preview.subscribe) || {};
    var telegram = el('membersContactTelegram');
    if (telegram && subscribe.telegram) telegram.href = subscribe.telegram;
    var mail = el('membersContactEmail');
    if (mail && subscribe.email) mail.href = 'mailto:' + subscribe.email;
    status('');
  }

  function renderLibrary(payload) {
    show(el('membersSignedOut'), false);
    show(el('membersPreview'), false);
    show(el('membersLibrary'), true);
    fill(el('memberLessons'), (payload.lessons || []).map(lessonRow));
    fill(el('memberArchive'), (payload.archive || []).map(archiveRow));
    var early = (payload.early_access || []);
    fill(el('memberEarly'), early.map(earlyRow));
    show(el('memberEarlyWrap'), early.length > 0);
    var until = payload.subscription && payload.subscription.current_period_end;
    if (readerMode()) {
      status(until ? 'مشترك حتى ' + String(until).slice(0, 10) + '.' : 'مشترك.');
      return;
    }
    status(until ? 'اشتراكك سارٍ حتى ' + String(until).slice(0, 10) + '.' : 'اشتراكك سارٍ.');
  }

  function loadPreview() {
    if (readerMode()) {
      renderReaderInactive();
      return Promise.resolve();
    }
    return request('/api/members/preview').then(function (result) {
      if (result.status === 200 && result.body) { state.preview = result.body; renderPreview(result.body); return; }
      renderPreview(null);
      status('تعذر عرض محتويات القسم الآن. يمكنك طلب الاشتراك على تيليجرام.', true);
    }).catch(function () {
      renderPreview(null);
      status('تعذر عرض محتويات القسم الآن.', true);
    });
  }

  function loadLibrary() {
    return request('/api/member/library').then(function (result) {
      if (result.status === 200 && result.body) { state.library = result.body; renderLibrary(result.body); return; }
      if (result.status === 403) { loadPreview(); return; }
      if (result.status === 401) { renderSignedOut(); return; }
      status('تعذر فتح القسم الآن. حاول بعد قليل.', true);
    }).catch(function () { status('تعذر فتح القسم الآن.', true); });
  }

  function open() {
    if (!el('members')) return Promise.resolve();
    state.shown = true;
    if (state.busy) return Promise.resolve();
    state.busy = true;
    status('جارٍ التحقق من حالة الاشتراك…');
    var wait = storedSession() ? waitForAuth(12) : Promise.resolve(true);
    return wait.then(function () {
      return request('/api/member/me');
    }).then(function (result) {
      if (result.status === 200 && result.body) {
        state.me = result.body;
        paintBadge(subscriptionActive(result.body));
        if (subscriptionActive(result.body)) {
          renderWelcome(result.body);
          return loadLibrary();
        }
        return loadPreview();
      }
      if (result.status === 401) { renderSignedOut(); return; }
      if (readerMode()) renderReaderInactive(); else renderPreview(null);
      status('تعذر قراءة حالة الاشتراك الآن.', true);
    }).catch(function () {
      if (readerMode()) renderReaderInactive(); else renderPreview(null);
      status('تعذر قراءة حالة الاشتراك الآن.', true);
    }).then(function () { state.busy = false; });
  }

  function onAuth(user) {
    if (!user) { state.me = null; paintBadge(false); if (state.shown && el('members') && !el('members').hidden) renderSignedOut(); return Promise.resolve(null); }
    return refresh().then(function (me) {
      if (me && state.shown && el('members') && !el('members').hidden) {
        if (subscriptionActive(me)) { renderWelcome(me); return loadLibrary(); }
        return loadPreview();
      }
      return me;
    });
  }

  function markWelcomeSeen() {
    return request('/api/member/welcome-seen', { method: 'POST', body: {} }).then(function (result) {
      if (result.status !== 200) { status('تعذر حفظ قراءة الترحيب.', true); return; }
      show(el('membersWelcome'), false);
      if (state.me && state.me.subscription) state.me.subscription.welcome_pending = false;
    }).catch(function () { status('تعذر حفظ قراءة الترحيب.', true); });
  }

  function init() {
    var done = el('membersWelcomeDone');
    if (done) done.addEventListener('click', markWelcomeSeen);
    var signIn = el('membersSignedIn');
    if (signIn) signIn.addEventListener('click', function () {
      window.dispatchEvent(new CustomEvent('haress-v3:navigate', { detail: 'account' }));
    });
    if (storedSession()) refresh();
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init, { once: true });
  else init();

  window.HaressMembers = { open: open, onAuth: onAuth, refresh: refresh };
})();
