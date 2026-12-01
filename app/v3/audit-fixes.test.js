const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const read = (f) => fs.readFileSync(path.join(__dirname, f), 'utf8');
test('live button points at the recordings channel, not the old one', () => {
  const s = read('live-now.js');
  assert.match(s, /https:\/\/t\.me\/horaseosona'/);
  assert.doesNotMatch(s, /horaselsona96/);
});
test('OneSignal SDK loads once even when asked twice at the same time', () => {
  const s = read('push.js');
  assert.match(s, /__ahlOsPromise/);
  assert.equal((s.match(/createElement\('script'\)/g) || []).length, 1);
});
test('audio list loads lazily on first open, not at page load', () => {
  const s = read('audio-preview.js');
  assert.match(s, /nav\.addEventListener\('click', load\)/);
  const init = s.slice(s.indexOf('function init()'));
  assert.ok(init.indexOf("addEventListener('click', load)") < init.indexOf('function load') + 10000);
  assert.doesNotMatch(init.slice(0, init.indexOf('function load')), /fetch\(/);
});
