import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  auditLessons,
  formatAuditReport,
  lessonNumber,
  mediaKeyOf,
  numberFromTitle,
  seriesKeyOf,
  toLatinDigits
} from './lesson-audit.js';

const lesson = (overrides) => ({
  title: 'مجلس صحيح مسلم',
  number: 0,
  date: '',
  collection: 'muslim',
  series: 'مجلس قراءة صحيح مسلم',
  section: 'صحيح مسلم',
  sheikh: 'الدكتور خالد الحارس',
  durationSeconds: 3600,
  audioUrl: '/audio/majlis-001.mp3',
  ...overrides
});

describe('أرقام الدروس', () => {
  it('يقرأ الرقم من العنوان بالعربية والأرقام الهندية', () => {
    assert.equal(numberFromTitle('مجلس قراءة وشرح صحيح مسلم 71'), 71);
    assert.equal(numberFromTitle('شرح صحيح مسلم ٧'), 7);
    assert.equal(numberFromTitle('صحيح البخاري — الحلقة رقم 52'), 52);
    assert.equal(numberFromTitle('درس بلا رقم'), 0);
    assert.equal(toLatinDigits('١٢٣٤'), '1234');
  });

  it('الرقم المعلن في الحقل أولى من العنوان', () => {
    assert.equal(lessonNumber(lesson({ number: 52, title: 'مجلس رقم 71' })), 52);
    assert.equal(lessonNumber(lesson({ number: 0, title: 'مجلس رقم 71' })), 71);
  });

  it('مفتاح السلسلة والمادة كما ينشرهما الكتالوج', () => {
    assert.equal(seriesKeyOf(lesson({})), 'muslim');
    assert.equal(mediaKeyOf(lesson({ youtubeId: 'WTSeLwu3qI8' })), 'youtube:WTSeLwu3qI8');
    assert.equal(mediaKeyOf(lesson({ audioUrl: '/audio/a.mp3' })), '/audio/a.mp3');
  });
});

describe('فحص الترقيم والتكرار', () => {
  it('يكشف الرقم المكرر ويفرّق بين نفس الملف وملفين مختلفين', () => {
    const report = auditLessons([
      lesson({ number: 52, audioUrl: '/audio/majlis-052.mp3', title: 'مجلس صحيح مسلم رقم 52' }),
      lesson({ number: 52, audioUrl: '/audio/majlis-052-b.mp3', title: 'مجلس صحيح مسلم رقم 52 (جزء 2)' })
    ]);
    assert.equal(report.duplicateNumbersCount, 1);
    assert.equal(report.duplicateNumbers[0].number, 52);
    assert.equal(report.duplicateNumbers[0].sameMedia, false);
    assert.equal(report.duplicateNumbers[0].count, 2);
  });

  it('أجزاء المجلس الواحد ليست تكرارًا', () => {
    const report = auditLessons([
      lesson({ number: 6, audioUrl: '/audio/majlis-006-1.mp3', title: 'مجلس صحيح البخاري رقم 6 (جزء 1)' }),
      lesson({ number: 6, audioUrl: '/audio/majlis-006-2.mp3', title: 'مجلس صحيح البخاري رقم 6 (جزء 2)' })
    ]);
    assert.equal(report.duplicateNumbersCount, 0);
    assert.equal(report.partsCount, 1);
    assert.equal(report.parts[0].kind, 'parts');
  });

  it('جزء مكرر بنفس الرقم يبقى تكرارًا', () => {
    const report = auditLessons([
      lesson({ number: 6, audioUrl: '/audio/a.mp3', title: 'مجلس رقم 6 (جزء 1)' }),
      lesson({ number: 6, audioUrl: '/audio/b.mp3', title: 'مجلس رقم 6 (جزء 1)' })
    ]);
    assert.equal(report.duplicateNumbersCount, 1);
    assert.equal(report.partsCount, 0);
  });

  it('نفس ملف الوسائط مرتين تكرار حقيقي', () => {
    const report = auditLessons([
      lesson({ number: 52, audioUrl: '/audio/majlis-052.mp3' }),
      lesson({ number: 52, audioUrl: '/audio/majlis-052.mp3', title: 'مجلس آخر' }),
      lesson({ number: 9, youtubeId: 'WTSeLwu3qI8', audioUrl: '', title: 'مقطع' }),
      lesson({ number: 10, youtubeId: 'WTSeLwu3qI8', audioUrl: '', title: 'نفس المقطع' })
    ]);
    assert.equal(report.repeatedMediaCount, 2);
    assert.equal(report.duplicateNumbers[0].sameMedia, true);
    assert.ok(report.repeatedMedia.some((entry) => entry.media === 'youtube:WTSeLwu3qI8' && entry.count === 2));
  });

  it('حلقة برقم أقل نُشرت بعد رقم أعلى بكثير تُعلَّم كترقيم شاذ', () => {
    const report = auditLessons([
      lesson({ id: 'youtube:AAAAAAAAAAA', youtubeId: 'AAAAAAAAAAA', audioUrl: '', number: 71, date: '2026-10-01', title: 'صحيح مسلم 71' }),
      lesson({ id: 'youtube:BBBBBBBBBBB', youtubeId: 'BBBBBBBBBBB', audioUrl: '', number: 7, date: '2026-11-20', title: 'صحيح مسلم 7' }),
      lesson({ id: 'youtube:CCCCCCCCCCC', youtubeId: 'CCCCCCCCCCC', audioUrl: '', number: 72, date: '2026-10-08', title: 'صحيح مسلم 72' })
    ]);
    assert.equal(report.outOfOrderCount, 1);
    assert.equal(report.outOfOrder[0].number, 7);
    assert.equal(report.outOfOrder[0].afterNumber, 72);
  });

  it('الترتيب الطبيعي لا يُعلَّم', () => {
    const report = auditLessons([
      lesson({ id: 'youtube:AAAAAAAAAAA', youtubeId: 'AAAAAAAAAAA', audioUrl: '', number: 5, date: '2026-10-01' }),
      lesson({ id: 'youtube:BBBBBBBBBBB', youtubeId: 'BBBBBBBBBBB', audioUrl: '', number: 6, date: '2026-10-02' }),
      lesson({ id: 'youtube:CCCCCCCCCCC', youtubeId: 'CCCCCCCCCCC', audioUrl: '', number: 7, date: '2026-10-03' })
    ]);
    assert.equal(report.outOfOrderCount, 0);
    assert.equal(report.duplicateNumbersCount, 0);
    assert.equal(report.gapsCount, 0);
  });

  it('تاريخ الاستيراد في الأرشيف لا يقارن بتاريخ النشر في يوتيوب', () => {
    const report = auditLessons([
      lesson({ id: 'youtube:WTSeLwu3qI8', youtubeId: 'WTSeLwu3qI8', audioUrl: '', number: 147, date: '2026-02-05' }),
      lesson({ id: 'release:majlis-001.mp3', audioUrl: '/audio/majlis-001.mp3', number: 1, date: '2026-12-03' }),
      lesson({ id: 'release:majlis-002.mp3', audioUrl: '/audio/majlis-002.mp3', number: 2, date: '2026-12-03' })
    ]);
    assert.equal(report.outOfOrderCount, 0);
  });

  it('فجوة رقم واحد لا تُعتبر اضطرابًا', () => {
    const report = auditLessons([
      lesson({ id: 'youtube:AAAAAAAAAAA', youtubeId: 'AAAAAAAAAAA', audioUrl: '', number: 71, date: '2026-10-01' }),
      lesson({ id: 'youtube:BBBBBBBBBBB', youtubeId: 'BBBBBBBBBBB', audioUrl: '', number: 70, date: '2026-10-02' })
    ]);
    assert.equal(report.outOfOrderCount, 0);
  });

  it('الفجوات داخل مدى السلسلة', () => {
    const report = auditLessons([
      lesson({ number: 1, date: '2026-10-01' }),
      lesson({ number: 4, date: '2026-10-02' })
    ]);
    assert.equal(report.gapsCount, 1);
    assert.deepEqual(report.gaps[0].missing, [2, 3]);
  });

  it('الفجوات لا تختلط بين سلاسل مختلفة', () => {
    const report = auditLessons([
      lesson({ number: 50, collection: 'bukhari', date: '2026-10-01' }),
      lesson({ number: 2, collection: 'muslim', date: '2026-10-02' })
    ]);
    assert.equal(report.gapsCount, 0);
  });

  it('البيانات الناقصة تُعدّ ولا تُخمَّن', () => {
    const report = auditLessons([
      lesson({ number: 1, sheikh: '', durationSeconds: 0, audioUrl: '', youtubeId: '' }),
      lesson({ number: 2 })
    ]);
    assert.equal(report.missing.sheikh, 1);
    assert.equal(report.missing.duration, 1);
    assert.equal(report.missing.media, 1);
    assert.equal(report.total, 2);
    assert.equal(report.numbered, 2);
  });

  it('الدروس بلا رقم تُحصى وتُعرض بلا كسر الفحص', () => {
    const report = auditLessons([
      lesson({ number: 0, title: 'درس بلا رقم' }),
      lesson({ number: 3, title: 'درس برقم' })
    ]);
    assert.equal(report.unnumbered, 1);
    assert.equal(report.unnumberedItems[0].title, 'درس بلا رقم');
    assert.equal(report.numbered, 1);
  });
});

describe('تقرير الفحص', () => {
  it('يحمل الأقسام الأربعة وينص على أنه قراءة فقط', () => {
    const report = auditLessons([
      lesson({ number: 52, audioUrl: '/audio/a.mp3' }),
      lesson({ number: 52, audioUrl: '/audio/b.mp3' }),
      lesson({ number: 71, date: '2026-10-01' }),
      lesson({ number: 7, date: '2026-11-20' })
    ]);
    const text = formatAuditReport(report, { checkedAt: '2026-12-06T00:00:00.000Z' });
    assert.match(text, /أرقام مكررة \(محتوى مختلف بنفس الرقم\): 1/);
    assert.match(text, /ترقيم شاذ/);
    assert.match(text, /فجوات الترقيم/);
    assert.match(text, /نفس ملف الوسائط/);
    assert.match(text, /قراءة فقط/);
    assert.match(text, /2026-12-06T00:00:00\.000Z/);
  });
});
