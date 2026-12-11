'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const { readPage } = require('../page-source.js');
const list = fs.readFileSync(path.join(__dirname, 'text-books.js'), 'utf8');
const reader = fs.readFileSync(path.join(__dirname, 'text-reader.js'), 'utf8');
const html = readPage(path.join(__dirname, 'index.html'));

test('the text-books list only shows what the build produced and stays hidden otherwise', () => {
  assert.match(list, /\/v3\/texts\/index\.json/);
  assert.match(list, /if \(!books\.length\) return;/);
  assert.match(html, /id="textBooksSection"[^>]*hidden/);
});

test('the Shia collection has its own library section, apart from the text books list', () => {
  assert.match(html, /id="shiaBooksSection"[^>]*hidden/);
  assert.match(html, /id="shiaBooksHeading">المكتبة الشيعية</);
  assert.match(list, /b\.section !== 'shia'/, 'the text books list keeps the Shia books out');
  const shia = fs.readFileSync(path.join(__dirname, 'shia-library.js'), 'utf8');
  assert.match(shia, /\.section === 'shia'/);
  assert.match(shia, /if \(!books\.length\) \{ section\.hidden = true; return null; \}/);
});

test('both library sections say they are free and separate from the paid sections', () => {
  assert.match(html, /المكتبة الرقمية مجانية بالكامل،(?:<span[^>]*>)?\s*ومنفصلة عن الأقسام المدفوعة/);
  assert.match(html, /مجانية مثل بقية المكتبة(?:<span[^>]*>)?\s*، ومنفصلة عن الأقسام المدفوعة/);
  assert.match(reader, /هذه المكتبة مجانية ومنفصلة عن الأقسام المدفوعة/);
});

test('the reader renders text with textContent only and sanitises the book id', () => {
  assert.doesNotMatch(reader, /innerHTML/);
  assert.match(reader, /replace\(\/\[\^a-z0-9-\]\/g, ''\)/);
});
