// One shared UI. The server chooses reader mode by hostname, never by a query
// parameter, referrer, user agent, cookie, or client-side platform detection.
export const PLAY_READER_HOST = 'play.horrass96.com';

export function readerRequestMode(url, env) {
  const configured = String(env?.PLAY_READER_HOST || '').trim().toLowerCase();
  const host = url.hostname.toLowerCase();
  if (host === 'horrass96.com' || host === 'www.horrass96.com') return 'web';
  if (host === PLAY_READER_HOST && configured !== host) return 'disabled';
  return configured && /^[a-z0-9.-]+$/.test(configured) && host === configured
    ? 'reader' : 'web';
}

export function readerPathBlocked(pathname) {
  let path;
  try { path = decodeURIComponent(pathname).toLowerCase().replace(/\/{2,}/g, '/'); }
  catch { return true; }
  return /^(?:\/v3)?\/(?:subscri(?:be|ption)|terms|refund|pricing|price|plans?|checkout|pay|payments?|billing|wallet|instapay|donat(?:e|ion)|orders?|shop|store|purchase|sponsors|members|admin|dashboard)(?:[./]|$)/.test(path) ||
    /^\/api\/(?:payments?|pay|checkout|admin|orders?|purchase)(?:[./]|$)/.test(path) ||
    /^\/api\/members\/preview(?:[./]|$)/.test(path) ||
    path === '/v3/sw.js' || path === '/sw.js' ||
    /(?:^|\/)(?:pay-visa|pay-mastercard)\.svg$/.test(path);
}

export function readerUnavailable(status) {
  return new Response('غير متاح في هذه النسخة.', {status, headers: {
    'Content-Type': 'text/plain; charset=utf-8',
    'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff'
  }});
}

export function readerPage(response, requestUrl, Rewriter = globalThis.HTMLRewriter) {
  if (!/\btext\/html\b/i.test(response.headers.get('Content-Type') || '')) return response;
  const headers = new Headers(response.headers);
  headers.set('Cache-Control', 'private, no-store');
  headers.delete('ETag');
  headers.delete('Last-Modified');
  if (!response.body) return new Response(null, {status: response.status, headers});
  if (typeof Rewriter !== 'function') return readerUnavailable(503);
  const input = new Response(response.body, {status: response.status, headers});
  return new Rewriter()
    .on('html', {element(node) { node.setAttribute('data-haress-reader', 'true'); }})
    .on('[data-haress-web-only], .member-cta, [data-v3-target="sponsors"], #members, [data-v3-target="members"], [onclick*="supportDialog"]', {
      element(node) { node.remove(); }
    })
    .on('[data-haress-reader-only]', {element(node) { node.removeAttribute('hidden'); }})
    .on('a[href]', {
      element(node) {
        try {
          const dest = new URL(node.getAttribute('href'), requestUrl);
          if ((dest.protocol === 'http:' || dest.protocol === 'https:') &&
              (readerPathBlocked(dest.pathname) ||
               ['horrass96.com', 'www.horrass96.com'].includes(dest.hostname))) {
            node.remove();
          }
        } catch { node.remove(); }
      }
    })
    .transform(input);
}
