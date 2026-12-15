const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

/*
 * فشل تشغيل التسجيل في صفحة الدرس: الزائر لازم يشوف رسالة وزر إعادة محاولة، والإعادة
 * ترجّعه لنفس الثانية اللي وقف عندها لا لأول المجلس. الكود عميل، فالتأكيد هنا على
 * الشكل الذي يُشغَّل فعلًا في المتصفح (نفس أسلوب بقية اختبارات app/v3).
 */
const lesson = fs.readFileSync(path.join(__dirname, 'lesson.js'), 'utf8');
const css = fs.readFileSync(path.join(__dirname, 'lesson.css'), 'utf8');

test('the lesson player listens for media errors instead of failing silently', () => {
  assert.match(lesson, /audio\.addEventListener\('error', showProblem\)/);
  assert.match(lesson, /function showProblem\(\)/);
});

test('a failed playback shows one message and a retry button', () => {
  assert.match(lesson, /lesson-audio-problem/);
  assert.match(lesson, /lesson-audio-retry/);
  assert.match(lesson, /'إعادة المحاولة'/);
  assert.match(lesson, /تعذر تشغيل التسجيل الآن/);
  // الرسالة لا تتكرر مع كل حدث خطأ.
  assert.match(lesson, /if \(problem\) return;/);
});

test('retry resumes from the last position, not from the start', () => {
  const retry = lesson.slice(lesson.indexOf('function retryPlayback()'));
  assert.match(retry, /resumeAndPlay\(\)/, 'retry must resume the saved position');
  const resume = lesson.slice(lesson.indexOf('function resumeAndPlay()'), lesson.indexOf('function retryPlayback()'));
  assert.match(resume, /var resume = position;/);
  assert.match(resume, /audio\.currentTime = resume/);
  assert.ok(resume.indexOf('audio.currentTime = resume') < resume.indexOf('play();'), 'seek before play');
  // الموضع يُحدَّث مع التشغيل وعند السحب على الشريط.
  assert.match(lesson, /addEventListener\('timeupdate', function \(\) \{ position = audio\.currentTime; paint\(\); \}\)/);
  assert.match(lesson, /position = audio\.currentTime; \} catch \(error\) \{\}/);
});

test('a rejected play() shows the same message, and success clears it', () => {
  assert.match(lesson, /attempt\.then\(function \(\) \{ clearProblem\(\); label\(true\); \}, function \(\) \{ showProblem\(\); \}\)/);
  assert.match(lesson, /audio\.addEventListener\('playing', clearProblem\)/);
});

test('the message is styled in the lesson stylesheet', () => {
  assert.match(css, /\.lesson-audio-problem\{/);
  assert.match(css, /\.lesson-audio-retry\{/);
});
