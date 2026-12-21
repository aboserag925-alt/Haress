'use strict';
// «سؤال اليوم» في لوحة الإدارة: بنك أسئلة يُحفظ مسودة، والنشر قرار المشرف وحده.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { readPage } = require('./page-source');

const page = readPage(path.join(__dirname, 'admin.html'));

test('the panel has a daily-question tab with its own panel and hide rule', () => {
  assert.match(page, /data-tab="daily">سؤال اليوم</);
  assert.match(page, /id="dailyPanel" data-tabpanel="daily" hidden/);
  assert.match(page, /body:not\(\[data-active-tab="daily"\]\) \[data-tabpanel="daily"\]/);
  assert.match(page, /TABS=\['home','lectures','library','add','supervisors','members','assistant','qa','daily','forum','audit','stats'\]/);
});

test('the form carries the question, the answer, the category and the source', () => {
  for (const id of ['dailyForm', 'dailyQuestionInput', 'dailyAnswerInput', 'dailyCategory', 'dailyStatus', 'dailySourceLabel', 'dailySourceUrl', 'dailySaveBtn', 'dailyResetBtn', 'dailyStatusMessage', 'dailyList']) {
    assert.ok(page.includes('id="' + id + '"'), 'missing element: ' + id);
  }
  for (const category of ['creed', 'worship', 'hadith', 'manners', 'family', 'quran']) {
    assert.ok(page.includes('<option value="' + category + '">'), 'missing category: ' + category);
  }
});

test('every new question starts as a draft, and publishing is a separate confirmation', () => {
  assert.match(page, /const dailyApi=apiBase\+'\/api\/admin\/daily-questions'/);
  assert.match(page, /\$\('dailyStatus'\)\.value='draft'/);
  assert.match(page, /نشر هذا السؤال للزوار/);
  assert.match(page, /method:'PATCH',body:JSON\.stringify\(\{status:next\}\)/);
  assert.match(page, /method:id\?'PATCH':'POST'/);
});

test('the screen says plainly that drafts are invisible and answers are not generated', () => {
  assert.match(page, /لا يراه الزائر إلا بعد أن تنشره/);
  assert.match(page, /الباقي مسودات لا يراها الزائر/);
  assert.equal(/gemini|openai|chatgpt/i.test(page), false, 'the bank never calls a text generator');
});

test('the public page loads one published question and hides the answer until asked', () => {
  const script = fs.readFileSync(path.join(__dirname, 'v3', 'daily-question.js'), 'utf8');
  assert.match(script, /fetch\('\/api\/daily-question'/);
  assert.match(script, /answer\.hidden = true/);
  assert.match(script, /answer\.hidden = !answer\.hidden/);
  assert.equal(script.includes('innerHTML'), false, 'the question text is set as text, never as markup');
  const home = readPage(path.join(__dirname, 'v3', 'index.html'));
  assert.match(home, /id="dailyQuestion" aria-labelledby="dailyQuestionHeading" hidden/);
  assert.match(home, /src="\/v3\/daily-question\.js/);
});
