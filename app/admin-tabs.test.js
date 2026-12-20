'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const { readPage } = require('./page-source');

const page = readPage(path.join(__dirname, 'admin.html'));

test('the admin page splits its sections into tabs, one visible at a time', () => {
  assert.match(page, /id="adminTabs"/);
  for (const name of ['lectures', 'library', 'add', 'supervisors', 'qa', 'audit', 'stats']) {
    assert.match(page, new RegExp('data-tab="' + name + '"'), name + ' tab button');
    assert.match(page, new RegExp('data-tabpanel="' + name + '"'), name + ' panel');
    assert.match(page, new RegExp('body:not\\(\\[data-active-tab="' + name + '"\\]\\) \\[data-tabpanel="' + name + '"\\]'), name + ' hide rule');
  }
  for (const label of ['المحاضرات', 'المكتبة', 'المشرفون', 'الأسئلة والأجوبة', 'سجل الإجراءات']) assert.ok(page.includes('>' + label + '<'), label);
});

test('each section keeps its original panel, ids and handlers', () => {
  const panels = { adminPanel: 'add', listPanel: 'lectures', supervisorPanel: 'supervisors', auditPanel: 'audit', statsPanel: 'stats' };
  for (const [id, tab] of Object.entries(panels)) {
    assert.match(page, new RegExp('id="' + id + '" data-tabpanel="' + tab + '" hidden'));
  }
  for (const id of ['lectureForm', 'lectureList', 'supervisorForm', 'supervisorList', 'usernamesPanel', 'auditList', 'statsToday'.replace('statsToday', 'statToday'), 'loginForm']) {
    assert.match(page, new RegExp('id="' + id + '"'), id);
  }
  assert.match(page, /href="\/dashboard"/);
  assert.equal((page.match(/href="\/dashboard"/g) || []).length, 1);
  assert.match(page, /id="usernameName"/);
});

test('tabs are thumb sized, wrap instead of scrolling, and the tab survives a refresh', () => {
  assert.match(page, /\.admin-tabs\{display:grid;grid-template-columns:repeat\(auto-fit,minmax\(104px,1fr\)\)/);
  assert.match(page, /\.admin-tabs button\{min-height:48px/);
  assert.doesNotMatch(page, /\.admin-tabs\{[^}]*overflow-x/);
  assert.match(page, /localStorage\.setItem\(KEY,name\)/);
  assert.match(page, /localStorage\.getItem\(KEY\)/);
});

test('tabs stay hidden until the admin panel is shown, and editing opens the form tab', () => {
  assert.match(page, /id="adminTabs"[^>]* hidden>/);
  assert.match(page, /MutationObserver/);
  assert.match(page, /fillForm=function\(item\)\{original\(item\);setTab\('add',true\)\}/);
});

test('the password reset block stays hidden until a recovery link is active', () => {
  assert.match(page, /\.recovery-panel\{display:grid/);
  assert.match(page, /\.recovery-panel\[hidden\]\{display:none!important\}/);
  assert.match(page, /id="adminResetPanel" class="notice recovery-panel" hidden>/);
  assert.match(page, /function adminRecoveryFromUrl\(\)\{return \/\(\?:\^\|\[#&\?\]\)type=recovery/);
  assert.match(page, /if\(adminRecoveryFromUrl\(\)\)showAdminRecovery\(''\)/);
  assert.match(page, /var panel=\$\('adminResetPanel'\);if\(panel\)panel\.hidden=false/);
});
