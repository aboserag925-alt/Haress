(function () {
  'use strict';
  const panel = document.getElementById('ownedBooksPanel');
  if (!panel) return;
  const status = document.getElementById('ownedBooksStatus');
  const list = document.getElementById('ownedBookItems');
  const refreshButton = document.getElementById('refreshOwnedBooks');
  /* «كتبي» قسم قائمة، لا بوابة تحقق. الحالة الفاضية تُعرض كقائمة فاضية برسالة واضحة،
     والخطأ يبقى للعطل الحقيقي وحده. */
  const SIGNED_OUT = 'سجّل الدخول لعرض كتب حسابك.';
  const EMPTY = 'لا توجد كتب مفتوحة لحسابك حتى الآن.';
  const RETRY = 'تعذّر تحميل كتبك الآن. جرّب «تحديث كتبي» بعد قليل.';
  const blobs = new Set();
  let revision = 0;
  let ownerId = null;
  /* القسم كله (العنوان والحالة وزر التحديث) يختفي حين تكون خدمة الكتب مقفولة على هذا المضيف
     (503/404)، ويظهر مع أول رد حقيقي من الخدمة: 200 أو 401 أو عطل خادم. */
  let available = null;
  function reveal() { if (available !== false) panel.hidden = false; }
  function conceal() { clear(); status.textContent = ''; panel.hidden = true; }
  function clear() {
    revision++;
    for (const url of blobs) URL.revokeObjectURL(url);
    blobs.clear();
    list.replaceChildren();
  }
  async function accessToken() {
    if (!ownerId || typeof window.ahlAuth?.getAccessToken !== 'function') return null;
    return window.ahlAuth.getAccessToken();
  }
  async function pdf(book, button, link, requestRevision) {
    button.disabled = true;
    try {
      const token = await accessToken();
      if (!token || requestRevision !== revision) return;
      const response = await fetch('/api/member/books/' + encodeURIComponent(book.id) + '/content', {
        headers: { Authorization: 'Bearer ' + token }, cache:'no-store', credentials:'omit', redirect:'error'
      });
      if (!response.ok || !/^application\/pdf(?:\s*;|$)/i.test(response.headers.get('content-type') || ''))
        throw new Error('الكتاب غير متاح لهذا الحساب.');
      const content = await response.blob();
      if (requestRevision !== revision) return;
      if (content.size < 1 || content.size > 26214400) throw new Error('تعذّر فتح الملف.');
      if (link.hasAttribute('href')) {
        URL.revokeObjectURL(link.href);
        blobs.delete(link.href);
      }
      const url = URL.createObjectURL(content);
      blobs.add(url);
      link.href = url;
      link.hidden = false;
      status.textContent = 'الكتاب جاهز للقراءة.';
    } catch (error) {
      if (requestRevision === revision) status.textContent = error.message || 'تعذّر فتح الكتاب.';
    } finally {
      if (requestRevision === revision) button.disabled = false;
    }
  }
  async function refresh() {
    clear();
    const current = revision;
    if (!ownerId) { status.textContent = SIGNED_OUT; reveal(); return; }
    status.textContent = 'جارٍ التحقق من الكتب المتاحة لحسابك…';
    try {
      const token = await accessToken();
      if (current !== revision) return;
      if (!token) { status.textContent = SIGNED_OUT; reveal(); return; }
      const response = await fetch('/api/member/books', {headers:{Authorization:'Bearer ' + token},
        credentials:'omit',cache:'no-store',redirect:'error'});
      if (current !== revision) return;
      /* جلسة منتهية أو زائر: دعوة لتسجيل الدخول، لا خطأ. */
      if (response.status === 401) { available = true; status.textContent = SIGNED_OUT; reveal(); return; }
      /* الخدمة مغلقة أو غير منشورة على هذا المضيف: نخفي القسم كله بدل عرض رسالة،
         فليس فيه ما يُقرأ ولا ما يُحدَّث. */
      if (response.status === 503 || response.status === 404) { available = false; conceal(); return; }
      if (!response.ok) throw new Error(RETRY);
      const data = await response.json();
      if (current !== revision) return;
      if (!Array.isArray(data?.items)) throw new Error(RETRY);
      available = true;
      reveal();
      let shown = 0;
      for (const book of data.items) {
        if (typeof book?.id !== 'string' || !/^[a-f0-9-]{36}$/i.test(book.id) || typeof book?.title !== 'string') continue;
        const card = document.createElement('li');
        const title = document.createElement('strong');
        title.textContent = book.title;
        const button = document.createElement('button');
        button.type = 'button';
        button.textContent = 'جهّز القراءة';
        const link = document.createElement('a');
        link.target = '_blank';
        link.rel = 'noopener noreferrer';
        link.textContent = 'افتح الكتاب';
        link.hidden = true;
        button.addEventListener('click', () => pdf(book, button, link, current));
        card.append(title, document.createTextNode(' '), button, document.createTextNode(' '), link);
        list.append(card);
        shown += 1;
      }
      status.textContent = shown ? '' : EMPTY;
    } catch (error) {
      if (current !== revision) return;
      available = true;
      reveal();
      status.textContent = RETRY;
    }
  }
  refreshButton.addEventListener('click', refresh);
  window.addEventListener('pagehide', clear);
  window.HaressOwnedBooks = { onAuth(user) {
    const nextId = typeof user?.id === 'string' ? user.id : null;
    if (nextId === ownerId) return Promise.resolve();
    ownerId = nextId;
    return refresh();
  }};
})();
