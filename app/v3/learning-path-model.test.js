const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('./learning-path-model.js');

const videos = [
  { id: 'youtube:idBRhJPzRPg', series: 'manahij', episode: 7, title: 'مناهج البيان 7', durationSeconds: 6314 },
  { id: 'youtube:WvkYRm0z5jI', series: 'manahij', episode: 1, title: 'مناهج البيان 1', durationSeconds: 4305 },
  { id: 'youtube:lLkbOAGrcLc', series: 'manahij', episode: 2, title: 'مناهج البيان 2', durationSeconds: 5527 },
  { id: 'youtube:dup00000000', series: 'manahij', episode: 2, title: 'نسخة مكررة من الدرس 2' },
  { id: 'youtube:noep0000000', series: 'manahij', title: 'محاضرة بلا رقم' },
  { id: 'youtube:other000000', series: 'muslim', episode: 3, title: 'مجلس مسلم 3' },
  { id: 'youtube:iIKDKy2n62E', series: 'wasitiyya', episode: 16, title: 'شرح العقيدة الواسطية 16' },
  { id: 'youtube:yKbt02xkeE4', series: 'wasitiyya', episode: 1, title: 'شرح العقيدة الواسطية 1' },
  { id: 'youtube:GMGmDeDFhP4', series: 'qawaid', episode: 2, title: 'قواعد عقائد أهل السنة والجماعة 2', durationSeconds: 10109 },
  { id: 'youtube:awj0MxrfcbU', series: 'qawaid', episode: 3, title: 'قواعد عقائد أهل السنة والجماعة 3', durationSeconds: 1170 },
  { id: 'youtube:g8l9bNHWwe8', series: 'qawaid', episode: 4, title: 'قواعد عقائد أهل السنة والجماعة 4', durationSeconds: 7810 }
];

const audio = [
  { release: true, file: 'majlis-105.mp3', title: 'مجلس صحيح البخاري رقم 1', number: 1, durationSeconds: 4526, collection: 'bukhari' },
  { release: true, file: 'majlis-106.mp3', title: 'مجلس صحيح البخاري رقم 2', number: 2, durationSeconds: 3122, collection: 'bukhari' },
  { release: true, file: 'majlis-110.mp3', title: 'مجلس صحيح البخاري رقم 6 (جزء 1)', number: 6, durationSeconds: 1590, collection: 'bukhari' },
  { release: true, file: 'majlis-112.mp3', title: 'مجلس صحيح البخاري رقم 6 (جزء 3)', number: 6, durationSeconds: 2986, collection: 'bukhari' },
  { release: true, file: 'majlis-200.mp3', title: 'مجلس صحيح البخاري رقم 12', number: 12, durationSeconds: 3000, collection: 'bukhari' },
  { release: true, file: 'muslim-001.mp3', title: 'مجلس صحيح مسلم رقم 1', number: 1, durationSeconds: 3000, collection: 'muslim' }
];

test('خطوات السلسلة مرتّبة بالرقم ومحصورة في السلسلة وبلا تكرار', () => {
  const steps = path.seriesSteps(videos, 'manahij');
  assert.deepEqual(steps.map((step) => step.episode), [1, 2, 7]);
  assert.equal(steps[0].href, '/v3/lesson/youtube-WvkYRm0z5jI');
  assert.equal(steps[1].title, 'مناهج البيان 2');
  assert.equal(steps[0].kind, 'video');
});

test('فيديو بلا رقم أو بلا معرّف يوتيوب لا يدخل المسار', () => {
  assert.equal(path.stepFromVideo({ id: 'release:majlis-1.mp3', series: 'manahij', episode: 4 }), null);
  assert.equal(path.stepFromVideo({ id: 'youtube:WvkYRm0z5jI', series: 'manahij' }), null);
});

test('المجالس الصوتية: مجلس واحد لكل رقم، والجزء الأول قبل غيره', () => {
  const steps = path.audioSteps(audio, 'bukhari', 1, 10);
  assert.deepEqual(steps.map((step) => step.episode), [1, 2, 6]);
  assert.equal(steps[2].key, 'majlis-110');
  assert.equal(steps[2].href, '/v3/lesson/majlis-110');
  assert.equal(steps[0].kind, 'audio');
});

test('المجالس تحترم حدود المسار ولا تخلط بين المجموعات', () => {
  assert.deepEqual(path.audioSteps(audio, 'bukhari', 2, 6).map((step) => step.episode), [2, 6]);
  assert.deepEqual(path.audioSteps(audio, 'muslim', 1, 10).map((step) => step.key), ['muslim-001']);
  assert.deepEqual(path.audioSteps(audio, 'bukhari', 1, 5).map((step) => step.episode), [1, 2]);
});

test('المعرّفات المختارة تُحلّ بالترتيب المعطى وتُهمل غير الموجود', () => {
  const steps = path.listedSteps(videos, ['g8l9bNHWwe8', 'missing00000', 'GMGmDeDFhP4']);
  assert.deepEqual(steps.map((step) => step.videoId), ['g8l9bNHWwe8', 'GMGmDeDFhP4']);
  assert.equal(steps[0].href, '/v3/lesson/youtube-g8l9bNHWwe8');
});

test('المسارات الثلاثة المطلوبة تُبنى من الأرشيف، والمسار الفارغ لا يُعرض', () => {
  const paths = path.allPaths({ videos, audio });
  const ids = paths.map((entry) => entry.id);
  assert.deepEqual(ids, ['wasitiyya', 'bukhari-1-10', 'usul-sunna', 'manahij']);
  assert.deepEqual(paths[0].steps.map((step) => step.episode), [1, 16]);
  assert.deepEqual(paths[1].steps.map((step) => step.episode), [1, 2, 6]);
  assert.equal(paths[2].steps.length, 3);
  assert.deepEqual(path.allPaths({ videos: [], audio: [] }), []);
});

test('المخزن يقرأ نصًا تالفًا بأمان ويحفظ شكلًا نظيفًا', () => {
  assert.deepEqual(path.parseStore('not json').paths, {});
  assert.deepEqual(path.parseStore(null).last, null);
  const store = path.parseStore('{"version":2,"paths":{"wasitiyya":{"done":["youtube-a",5,"youtube-a"]}},"last":{"path":"wasitiyya","key":"youtube-a"}}');
  assert.deepEqual(store.paths.wasitiyya.done, ['youtube-a', '5']);
  assert.deepEqual(store.last, { path: 'wasitiyya', key: 'youtube-a' });
  assert.equal(path.serializeStore(store), '{"version":2,"paths":{"wasitiyya":{"done":["youtube-a","5"]}},"last":{"path":"wasitiyya","key":"youtube-a"}}');
});

test('تعليم درس لا يكرره، ويُقرأ التقدّم القديم بأرقامه', () => {
  const steps = path.seriesSteps(videos, 'manahij');
  let store = path.markDone(path.emptyStore(), 'manahij', steps[0]);
  store = path.markDone(store, 'manahij', steps[0]);
  assert.deepEqual(path.doneKeys(store, 'manahij'), ['youtube-WvkYRm0z5jI']);
  const legacy = path.parseStore('{"done":[1,2]}');
  const migrated = { version: 2, paths: { manahij: { done: ['1', '2'] } }, last: null };
  assert.equal(path.isDone(migrated, 'manahij', steps[0]), true, 'الرقم القديم يعني الدرس نفسه');
  assert.equal(path.isDone(migrated, 'manahij', steps[2]), false);
  assert.equal(path.doneCount(steps, migrated, 'manahij'), 2);
  assert.deepEqual(legacy.paths, {});
});

test('«كمّل من حيث وقفت» يعود لآخر درس فُتح ما لم يكن مكتملًا', () => {
  const steps = path.seriesSteps(videos, 'manahij');
  let store = path.markDone(path.emptyStore(), 'manahij', steps[0]);
  store = path.setLast(store, 'manahij', steps[2].key);
  assert.equal(path.nextStep(steps, store, 'manahij').key, steps[2].key);
  store = path.markDone(store, 'manahij', steps[2]);
  assert.equal(path.nextStep(steps, store, 'manahij').key, steps[1].key, 'بعد إتمامه يرجع لأول درس ناقص');
  assert.equal(path.stepAfter(steps, steps[1].key).key, steps[2].key);
  assert.equal(path.stepAfter(steps, steps[2].key), null);
  assert.equal(path.nextStep([], store, 'manahij'), null);
});

test('شريط الاستكمال يعرف المسار والدرس من المخزن', () => {
  const paths = path.allPaths({ videos, audio });
  let store = path.setLast(path.emptyStore(), 'bukhari-1-10', 'majlis-106');
  const resume = path.resume(paths, store);
  assert.equal(resume.path.id, 'bukhari-1-10');
  assert.equal(resume.step.episode, 2);
  assert.equal(path.resume(paths, path.setLast(path.emptyStore(), 'bukhari-1-10', 'ghost')), null);
  assert.equal(path.resume(paths, path.setLast(path.emptyStore(), 'unknown', 'majlis-106')), null);
});

test('النصوص العربية: العدّ والمدة والملصق والصورة', () => {
  assert.equal(path.toArabic(7), '٧');
  assert.equal(path.progressLabel(3, 16), 'كمّلت ٣ من ١٦');
  assert.equal(path.durationLabel(5527), 'ساعة و٣٢ دقيقة');
  assert.equal(path.durationLabel(2960), '٤٩ دقيقة');
  assert.equal(path.durationLabel(0), '');
  const video = { kind: 'video', episode: 3 };
  assert.equal(path.lessonLabel(video, 'الواسطية'), 'الدرس ٣ · الواسطية');
  assert.equal(path.lessonLabel({ kind: 'audio', episode: 5 }, 'البخاري'), 'المجلس ٥ · البخاري');
  assert.equal(path.thumbUrl('WvkYRm0z5jI'), 'https://i.ytimg.com/vi/WvkYRm0z5jI/hqdefault.jpg');
  assert.equal(path.thumbUrl('short'), '');
});
