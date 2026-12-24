import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { snapshotFromArchive, snapshotJson, parseIsoDuration } from './youtube-archive-snapshot.mjs';

const ARCHIVE = {
  channelId: 'UCV5OsYvO1DU44VcmhYSIe7w',
  items: [
    { id: 'aaaaaaaaaaa', title: 'مجلس صحيح مسلم 51', published: '2026-11-20T10:00:00Z', durationSeconds: 3600, series: 'muslim', episode: 51, url: 'https://www.youtube.com/watch?v=aaaaaaaaaaa' },
    { id: 'aaaaaaaaaaa', title: 'مكرر', published: '2026-11-20T10:00:00Z', durationSeconds: 3600, series: 'muslim', episode: 51 },
    { id: 'short', title: 'معرّف ناقص', published: '', durationSeconds: 10 },
    { id: 'bbbbbbbbbbb', title: '  ', published: '', durationSeconds: 10 },
    { id: 'ccccccccccc', title: '  مجلس صحيح مسلم 52  ', published: '2026-11-22T10:00:00Z', durationSeconds: 0, series: '', episode: 0 }
  ],
  series: [{ id: 'muslim', name: 'قراءة وشرح صحيح مسلم', short: 'صحيح مسلم', kind: 'series', count: 42 }]
};

describe('لقطة أرشيف القناة', () => {
  it('تحفظ الفيديوهات الصحيحة فقط، بلا تكرار ولا عنوان فارغ', () => {
    const snapshot = snapshotFromArchive(ARCHIVE, '2026-12-24');
    assert.deepEqual(snapshot.items.map((item) => item.id), ['ccccccccccc', 'aaaaaaaaaaa'], 'مرتبة بالأحدث، بلا مكرر');
    assert.equal(snapshot.items[1].title, 'مجلس صحيح مسلم 51');
    assert.equal(snapshot.items[0].title, 'مجلس صحيح مسلم 52', 'العنوان يُشذّب');
    assert.equal(snapshot.count, 2);
    assert.equal(snapshot.generatedAt, '2026-12-24');
    assert.equal(snapshot.channelId, 'UCV5OsYvO1DU44VcmhYSIe7w');
  });

  it('تنقل السلاسل كما هي، وتترك المدة صفرًا حين لا يعرفها المصدر', () => {
    const snapshot = snapshotFromArchive(ARCHIVE, '2026-12-24');
    assert.deepEqual(snapshot.series, [{ id: 'muslim', name: 'قراءة وشرح صحيح مسلم', short: 'صحيح مسلم', kind: 'series', count: 42 }]);
    assert.equal(snapshot.items[0].durationSeconds, 0);
    assert.equal(snapshot.items[1].durationSeconds, 3600);
  });

  it('الملف سطر واحد ينتهي بسطر جديد، ويُقرأ كما هو', () => {
    const text = snapshotJson(snapshotFromArchive(ARCHIVE, '2026-12-24'));
    assert.equal(text.split('\n').filter(Boolean).length, 1);
    assert.equal(JSON.parse(text).items.length, 2);
  });

  it('المدة من صيغة يوتيوب تُقرأ بالثواني، وغير المعروف يبقى صفرًا', () => {
    assert.equal(parseIsoDuration('PT1H26M8S'), 5168);
    assert.equal(parseIsoDuration('PT45M'), 2700);
    assert.equal(parseIsoDuration(''), 0);
    assert.equal(parseIsoDuration('P1DT1S'), 86401);
  });

  it('مصدر فارغ لا ينتج لقطة فيها فيديوهات', () => {
    assert.equal(snapshotFromArchive({ items: [] }, '2026-12-24').count, 0);
    assert.equal(snapshotFromArchive(null, '2026-12-24').items.length, 0);
  });
});
