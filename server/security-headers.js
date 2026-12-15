'use strict';

// Keep this policy identical to SECURITY_HEADERS in src/worker/index.js
// (src/worker/security-parity.test.mjs enforces it).
// Neither scripts nor styles allow 'unsafe-inline': the pages carry no inline <script>, no inline
// <style> and no onclick="" handler. Inline code lives in the page's own .js/.css file, and clicks
// go through data-csp-* attributes handled by app/csp-actions.js. A new inline script or style
// attribute will be blocked by the browser, so add it as a file instead.
const CONTENT_SECURITY_POLICY = "default-src 'self'; script-src 'self' https://challenges.cloudflare.com https://www.youtube.com https://static.cloudflareinsights.com https://cdn.onesignal.com https://api.onesignal.com; style-src 'self' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com; img-src 'self' data: https:; media-src 'self' https:; connect-src 'self' https://*.supabase.co https://challenges.cloudflare.com https://cloudflareinsights.com https://onesignal.com https://api.onesignal.com; frame-src https://challenges.cloudflare.com https://www.youtube-nocookie.com; object-src 'none'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'";
const PERMISSIONS_POLICY = 'geolocation=(self), camera=(), microphone=(), payment=()';

// Headers for static page responses. HSTS is opt-in (ENABLE_HSTS=true) because the server
// is also used over plain http on localhost; Cloudflare/the Worker normally adds it in production.
function staticSecurityHeaders(env) {
  const headers = {
    'Content-Security-Policy': CONTENT_SECURITY_POLICY,
    'Permissions-Policy': PERMISSIONS_POLICY
  };
  if (env && env.ENABLE_HSTS === 'true') {
    headers['Strict-Transport-Security'] = 'max-age=31536000; includeSubDomains';
  }
  return headers;
}

module.exports = {
  CONTENT_SECURITY_POLICY: CONTENT_SECURITY_POLICY,
  PERMISSIONS_POLICY: PERMISSIONS_POLICY,
  staticSecurityHeaders: staticSecurityHeaders
};
