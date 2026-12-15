const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('./learning-path-model.js');

const archive = [
  { id: 'youtube:idBRhJPzRPg', series: 'manahij', episode: 7, title: 'مناهج البيان 7', durationSeconds: 6314 },
  { id: 'youtube:WvkYRm0z5jI', series: 'manahij', episode: 1, title: 'مناهج البيان 1', durationSeconds: 4305 },
  { id: 'youtube:lLkbOAGrcLc', series: 'manahij', episode: 2, title: 'مناهج البيان 2', durationSeconds: 5527 },
  { id: 'youtube:dup00000000', series: 'manahij', episode: 2, title: 'نسخة مكررة من الدرس 2' },
  { id: 'youtube:noep0000000', series: 'manahij', title: 'محاضرة بلا رقم' },
  { id: 'youtube:other000000', series: 'muslim', episode: 3, title: 'مجلس مسلم 3' }
];

test('خطوات المسار مرتّبة بالرقم ومحصورة في السلسلة وبلا تكرار', () => {
  const steps = path.stepsOf(archive, 'manahij');
  assert.deepEqual(steps.map((step) => step.episode), [1, 2, 7]);
  assert.equal(steps[0].href, '/v3/lesson/youtube-WvkYRm0z5jI');
  assert.equal(steps[1].title, 'مناهج البيان 2');
});

test('عنصر بلا معرّف يوتيوب أو بلا رقم لا يدخل المسار', () => {
  assert.equal(path.stepOf({ id: 'release:majlis-1.mp3', series: 'manahij', episode: 4 }), null);
  assert.equal(path.stepOf({ id: 'youtube:WvkYRm0z5jI', series: 'manahij' }), null);
});

test('التقدّم يقرأ نصًا تالفًا بأمان', () => {
  assert.deepEqual(path.parseProgress('not json').done, []);
  assert.deepEqual(path.parseProgress(null).done, []);
  assert.deepEqual(path.parseProgress('{"done":[3,"2",3,0,-1]}').done, [2, 3]);
});

test('تعليم درس لا يكرره ويحفظ شكلًا مقروءًا', () => {
  const once = path.markDone({ done: [1] }, 2);
  assert.deepEqual(once.done, [1, 2]);
  assert.deepEqual(path.markDone(once, 2).done, [1, 2]);
  assert.equal(path.serializeProgress(once), '{"version":1,"done":[1,2]}');
  assert.deepEqual(path.parseProgress(path.serializeProgress(once)).done, [1, 2]);
});

test('الخطوة التالية أول درس غير معلَّم، وبعد آخر درس لا شيء', () => {
  const steps = path.stepsOf(archive, 'manahij');
  assert.equal(path.nextStep(steps, { done: [] }).episode, 1);
  assert.equal(path.nextStep(steps, { done: [1, 2] }).episode, 7);
  assert.equal(path.nextStep(steps, { done: [1, 2, 7] }), null);
  assert.equal(path.stepAfter(steps, 2).episode, 7);
  assert.equal(path.stepAfter(steps, 7), null);
});

test('عدد المكتمل والنص العربي', () => {
  const steps = path.stepsOf(archive, 'manahij');
  assert.equal(path.doneCount(steps, { done: [1, 7, 9] }), 2);
  assert.equal(path.progressLabel(steps, { done: [1] }), 'كمّلت ١ من ٣');
  assert.equal(path.toArabic(7), '٧');
  assert.equal(path.durationLabel(5527), 'ساعة و٣٢ دقيقة');
  assert.equal(path.durationLabel(2960), '٤٩ دقيقة');
});

test('الأرشيف العام يرسل معرّف الفيديو وحده فيُقبل', () => {
  const steps = path.stepsOf([{ id: 'WvkYRm0z5jI', series: 'manahij', episode: 1, title: 'مناهج البيان 1', durationSeconds: 4305 }], 'manahij');
  assert.equal(steps.length, 1);
  assert.equal(steps[0].href, '/v3/lesson/youtube-WvkYRm0z5jI');
  assert.equal(path.durationLabel(steps[0].durationSeconds), 'ساعة و١٢ دقيقة');
});

test('صورة الغلاف وعنوان قصير لكل درس', () => {
  assert.equal(path.thumbUrl('WvkYRm0z5jI'), 'https://i.ytimg.com/vi/WvkYRm0z5jI/hqdefault.jpg');
  assert.equal(path.thumbUrl('bad id!'), '');
  assert.equal(path.thumbUrl(''), '');
  assert.equal(path.lessonLabel({ episode: 3 }), 'الدرس ٣ · مناهج البيان');
  assert.equal(path.lessonLabel({}), '');
});
