(function () {
  'use strict';
  const panel = document.getElementById('ownedBooksPanel');
  if (!panel) return;
  const status = document.getElementById('ownedBooksStatus');
  const list = document.getElementById('ownedBookItems');
  const signInButton = document.getElementById('ownedBooksSignIn');
  const refreshButton = document.getElementById('refreshOwnedBooks');
  const blobs = new Set();
  let revision = 0;
  let ownerId = null;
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
    if (!ownerId) { status.textContent = 'سجّل الدخول لعرض كتب حسابك.'; return; }
    status.textContent = 'جارٍ التحقق من الكتب المتاحة لحسابك…';
    try {
      const token = await accessToken();
      if (current !== revision) return;
      if (!token) { status.textContent = 'سجّل الدخول لعرض كتب حسابك.'; return; }
      const response = await fetch('/api/member/books', {headers:{Authorization:'Bearer ' + token},
        credentials:'omit',cache:'no-store',redirect:'error'});
      if (!response.ok) throw new Error('تعذّر التحقق من كتب حسابك.');
      const data = await response.json();
      if (current !== revision) return;
      if (!Array.isArray(data.items)) throw new Error('تعذّر التحقق من كتب حسابك.');
      status.textContent = data.items.length ? '' : 'لا توجد كتب مفتوحة لهذا الحساب.';
      for (const book of data.items) {
        if (typeof book.id !== 'string' || !/^[a-f0-9-]{36}$/i.test(book.id) || typeof book.title !== 'string') continue;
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
      }
    } catch (error) {
      if (current === revision) status.textContent = error.message || 'تعذّر التحقق من كتب حسابك.';
    }
  }
  refreshButton.addEventListener('click', refresh);
  window.addEventListener('pagehide', clear);
  window.HaressOwnedBooks = { onAuth(user) {
    const nextId = typeof user?.id === 'string' ? user.id : null;
    if (nextId === ownerId) return;
    ownerId = nextId;
    signInButton.hidden = Boolean(ownerId);
    refreshButton.hidden = !ownerId;
    refresh();
  }};
})();
