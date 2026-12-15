'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const source = fs.readFileSync(path.join(__dirname, 'app-mode.js'), 'utf8');

function run({ url, referrer = '', session = {}, links = [] }) {
  const u = new URL(url);
  const store = Object.assign({}, session);
  const attrs = {};
  const styles = [];
  const anchors = links.map((href) => ({ tagName: 'A', nodeType: 1, href, getAttribute() { return this.href; }, setAttribute(_, v) { this.href = v; } }));
  const doc = {
    referrer, readyState: 'complete', title: 'x',
    documentElement: { setAttribute(k, v) { attrs[k] = v; } },
    head: { appendChild(el) { styles.push(el); } },
    createElement() { return { setAttribute() {}, set textContent(v) { this._t = v; }, get textContent() { return this._t; }, appendChild() {} }; },
    querySelectorAll(sel) { return sel === 'a[href]' ? anchors : []; },
    querySelector() { return null; },
    addEventListener() {}
  };
  const ctx = {
    document: doc, location: { search: u.search, pathname: u.pathname, hostname: u.hostname, href: url },
    sessionStorage: { getItem: (k) => (k in store ? store[k] : null), setItem: (k, v) => { store[k] = String(v); } },
    URL, URLSearchParams, localStorage: { setItem() { throw new Error('localStorage must not be used'); } }
  };
  vm.runInNewContext(source, ctx);
  return { store, attrs, styles, anchors };
}

test('a normal visit sets nothing and changes nothing', () => {
  const r = run({ url: 'https://horrass96.com/v3/', referrer: 'https://www.google.com/', links: ['/v3/subscription.html'] });
  assert.deepEqual(r.store, {});
  assert.equal(r.attrs['data-haress-app'], undefined);
  assert.equal(r.styles.length, 0);
  assert.equal(r.anchors[0].href, '/v3/subscription.html');
});

test('the Android app referrer sets the flag in sessionStorage and hides subscription surfaces', () => {
  const r = run({ url: 'https://play.horrass96.com/v3/', referrer: 'android-app://com.horass96.haress/' });
  assert.equal(r.store['haress-app-mode'], '1');
  assert.equal(r.attrs['data-haress-app'], 'true');
  assert.match(r.styles[0].textContent, /a\[href\*="subscription"\]/);
});

test('another app package is not accepted', () => {
  const r = run({ url: 'https://horrass96.com/v3/', referrer: 'android-app://com.evil.app/' });
  assert.deepEqual(r.store, {});
});

test('?app=1 sets the flag on the target domain', () => {
  const r = run({ url: 'https://horrass96.com/v3/privacy?app=1' });
  assert.equal(r.store['haress-app-mode'], '1');
});

test('a stored flag survives later navigations without a referrer', () => {
  const r = run({ url: 'https://horrass96.com/v3/privacy', session: { 'haress-app-mode': '1' } });
  assert.equal(r.attrs['data-haress-app'], 'true');
});

test('links crossing between the two domains carry app=1, same-domain links do not', () => {
  const r = run({ url: 'https://play.horrass96.com/v3/', session: { 'haress-app-mode': '1' },
    links: ['https://horrass96.com/v3/privacy', '/v3/contact.html', 'https://example.org/'] });
  assert.equal(r.anchors[0].href, 'https://horrass96.com/v3/privacy?app=1');
  assert.equal(r.anchors[1].href, '/v3/contact.html');
  assert.equal(r.anchors[2].href, 'https://example.org/');
});

test('the script never touches localStorage or cookies, and every v3 html page loads it first', () => {
  assert.doesNotMatch(source, /localStorage|document\.cookie/);
  for (const f of fs.readdirSync(__dirname).filter((n) => n.endsWith('.html'))) {
    assert.match(fs.readFileSync(path.join(__dirname, f), 'utf8'), /<head><script src="\/v3\/app-mode\.js"><\/script>/, f);
  }
});
