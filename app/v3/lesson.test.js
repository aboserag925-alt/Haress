const test = require('node:test');
const assert = require('node:assert/strict');
const lesson = require('./lesson-model.js');

const archive = [
  {
    id: 'release:majlis-111.mp3', title: 'مجلس صحيح البخاري رقم 6 (جزء 2) · استراحة أهل الأثر',
    kind: 'audio', number: 6, collection: 'bukhari', collectionTitle: 'صحيح البخاري',
    group: 'مجلس قراءة صحيح البخاري', durationSeconds: 313, uploadedAt: '2026-12-03', url: '/audio/majlis-111.mp3'
  },
  {
    id: 'release:majlis-110.mp3', title: 'مجلس صحيح البخاري رقم 6 (جزء 1) · استراحة أهل الأثر',
    kind: 'audio', number: 6, collection: 'bukhari', collectionTitle: 'صحيح البخاري',
    group: 'مجلس قراءة صحيح البخاري', durationSeconds: 1590, uploadedAt: '2026-12-03', url: '/audio/majlis-110.mp3'
  },
  {
    id: 'release:majlis-008.mp3', title: 'مجلس صحيح البخاري رقم 52 · استراحة أهل الأثر',
    kind: 'audio', number: 52, collection: 'bukhari', collectionTitle: 'صحيح البخاري',
    group: 'مجلس قراءة صحيح البخاري', durationSeconds: 5168, uploadedAt: '2026-12-01', url: '/audio/majlis-008.mp3'
  },
  {
    id: 'youtube:aAggUKw5cLI', youtubeId: 'aAggUKw5cLI', title: 'مجلس صحيح مسلم رقم 54 · استراحة أهل الأثر',
    kind: 'video', number: 54, collection: 'muslim', collectionTitle: 'صحيح مسلم',
    group: 'مجلس قراءة صحيح مسلم', uploadedAt: '2026-10-08'
  }
];

const lectures = [
  { id: '6d493a87-9fa9-4e3d-89eb-92f7bc2c7d44', title: 'شرح صحيح الإمام مسلم', starts_at: '2026-11-21T17:00:00+00:00', category: 'دورة' }
];

test('كل مادة لها عنوان من هويتها: ملف الصوت، معرّف يوتيوب، أو معرّف المكتبة', () => {
  assert.equal(lesson.slugFor(archive[0]), 'majlis-111');
  assert.equal(lesson.slugFor(archive[2]), 'majlis-008');
  assert.equal(lesson.slugFor(archive[3]), 'youtube-aAggUKw5cLI');
  assert.equal(lesson.slugFor({ id: 'archive:my-ident/lesson one.mp3' }), 'archive-my-ident-lesson-one');
  assert.equal(lesson.slugFor({ id: '6D493A87-9FA9-4E3D-89EB-92F7BC2C7D44' }), '6d493a87-9fa9-4e3d-89eb-92f7bc2c7d44');
  assert.equal(lesson.slugFor(null), '');
});

test('الرابط النهائي لصفحة الدرس', () => {
  assert.equal(lesson.lessonPath(archive[0]), '/v3/lesson/majlis-111');
  assert.equal(lesson.lessonPath('majlis-111'), '/v3/lesson/majlis-111');
  assert.equal(lesson.lessonPath(''), '');
  assert.equal(lesson.lessonPath('ملف عربي'), '');
});

test('البحث عن الدرس بالرابط: من الأرشيف والمحاضرات وفيديوهات القناة', () => {
  assert.equal(lesson.resolve('majlis-111', { media: archive }).id, 'release:majlis-111.mp3');
  assert.equal(lesson.resolve('youtube-aAggUKw5cLI', { media: archive }).youtubeId, 'aAggUKw5cLI');
  assert.equal(lesson.resolve('6d493a87-9fa9-4e3d-89eb-92f7bc2c7d44', { lectures }).title, 'شرح صحيح الإمام مسلم');
  const videos = lesson.videoItems([{ id: 'LzZ4qIDRWJY', title: 'مجلس قراءة صحيح البخاري 147', published: '2026-02-05', series: 'صحيح البخاري' }]);
  assert.equal(lesson.resolve('youtube-LzZ4qIDRWJY', { videos }).title, 'مجلس قراءة صحيح البخاري 147');
  assert.equal(lesson.resolve('لا-يوجد', { media: archive }), null);
  assert.equal(lesson.resolve('../etc/passwd', { media: archive }), null);
});

test('سطر البيانات: التاريخ والقسم والسلسلة، وما لا نعرفه لا يُكتب', () => {
  const line = lesson.metaLine(archive[2]);
  assert.match(line, /صحيح البخاري/);
  assert.match(line, /مجلس قراءة صحيح البخاري/);
  assert.equal(lesson.metaLine({ title: 'بلا بيانات' }), '');
  assert.equal(lesson.dateLabel({ uploadedAt: 'ليس تاريخًا' }), '');
});

test('السابق والتالي داخل السلسلة وحدها، بترتيب أرقام المجالس', () => {
  const pair = lesson.neighbors(archive, archive[0]);
  assert.equal(pair.next.id, 'release:majlis-008.mp3');
  assert.equal(pair.previous.id, 'release:majlis-110.mp3');
  const first = lesson.neighbors(archive, archive[1]);
  assert.equal(first.previous, null);
  const lone = lesson.neighbors(archive, { id: 'x', title: 'درس بلا سلسلة', number: 1 });
  assert.deepEqual(lone, { previous: null, next: null });
});

test('أحدث الدروس: الأجدد أولًا، بلا تكرار، ومن غير الدرس المفتوح', () => {
  const list = lesson.latest(archive, 3, 'majlis-111');
  assert.deepEqual(list.map(lesson.slugFor), ['majlis-110', 'majlis-008', 'youtube-aAggUKw5cLI']);
  assert.equal(lesson.latest(archive, 10, '').length, 4);
});

test('روابط المشاركة تحمل العنوان والرابط مُرمّزين', () => {
  const links = lesson.shareLinks('https://horrass96.com/v3/lesson/majlis-111', 'مجلس صحيح البخاري رقم 52');
  assert.match(links.whatsapp, /^https:\/\/wa\.me\/\?text=/);
  assert.match(links.telegram, /^https:\/\/t\.me\/share\/url\?url=https%3A%2F%2Fhorrass96\.com%2Fv3%2Flesson%2Fmajlis-111/);
  assert.match(links.x, /^https:\/\/twitter\.com\/intent\/tweet\?url=/);
  assert.ok(decodeURIComponent(links.telegram).includes('مجلس صحيح البخاري رقم 52'));
});

test('نوع المادة ومعرّف يوتيوب يُقرآن من الحقول أو من المعرّف', () => {
  assert.equal(lesson.kindOf(archive[3]), 'video');
  assert.equal(lesson.kindOf(archive[0]), 'audio');
  assert.equal(lesson.kindOf({ id: 'youtube:abcdefghijk' }), 'video');
  assert.equal(lesson.youtubeIdOf(archive[3]), 'aAggUKw5cLI');
  assert.equal(lesson.youtubeIdOf(archive[0]), '');
  assert.equal(lesson.audioUrlOf(archive[0]), '/audio/majlis-111.mp3');
});

test('وصف البطاقة لا يخرج فارغًا ولا يتجاوز حدًّا معقولًا', () => {
  const described = lesson.descriptionOf({ title: 'مجلس', description: 'شرح باب الإيمان' });
  assert.equal(described, 'شرح باب الإيمان');
  const built = lesson.descriptionOf(archive[2]);
  assert.ok(built.includes('مجلس صحيح البخاري رقم 52'));
  assert.ok(built.length <= 200);
});
