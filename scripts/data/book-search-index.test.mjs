import test from 'node:test';
import assert from 'node:assert/strict';
import { SEGMENT_CHARS, splitText, segmentsFromChunks, buildBookIndex, fingerprint, sizeReport } from './book-search-index.mjs';

test('تقسيم النص إلى مقاطع بحجم ثابت يقصّ عند حدّ كلمة', () => {
  const text = ('كلمة '.repeat(400)).trim();
  const pieces = splitText(text, 700);
  assert.ok(pieces.length > 1);
  pieces.forEach((piece) => {
    assert.ok(piece.length <= 700, 'المقطع لا يتجاوز الحجم المطلوب');
    assert.ok(piece.text.length > 0);
    assert.ok(!piece.text.startsWith(' '));
  });
  /* المواضع متتابعة ولا تتقاطع. */
  for (let i = 1; i < pieces.length; i += 1) assert.ok(pieces[i].offset >= pieces[i - 1].offset + pieces[i - 1].length);
});

test('المقاطع تحمل رقم الجزء والصفحة من علامة الصفحة', () => {
  const chunks = [
    [[1, 'باب بدء الوحي'], [0, '1:1'], [2, 'أول نص في الصفحة الأولى'], [0, '1:2'], [2, 'نص الصفحة الثانية']],
    [[1, 'باب فضل العلم'], [0, '2:14'], [2, 'نص الجزء الثاني']]
  ];
  const segments = segmentsFromChunks(chunks);
  assert.equal(segments.length, 3);
  assert.deepEqual(segments.map((s) => s.c), [1, 1, 2]);
  assert.deepEqual(segments.map((s) => s.p), ['1:1', '1:2', '2:14']);
  assert.equal(segments[2].t, 'نص الجزء الثاني');
  assert.equal(segments[0].o, 0);
});

test('العناوين وعلامات الصفحة لا تصبح مقاطع بحث', () => {
  const segments = segmentsFromChunks([[[1, 'باب'], [0, '1:5'], [2, ''], [2, '   ']]]);
  assert.deepEqual(segments, []);
});

test('فهرس الكتاب يحمل رأسه وحجم المقطع وعدد أجزائه', () => {
  const index = buildBookIndex({ id: 'bukhari', title: 'صحيح البخاري', author: 'البخاري' }, [[[0, '1:1'], [2, 'نص']], [[2, 'نص آخر']]]);
  assert.equal(index.id, 'bukhari');
  assert.equal(index.segment_chars, SEGMENT_CHARS);
  assert.equal(index.chunks, 2);
  assert.equal(index.segments.length, 2);
});

test('البصمة ثابتة ما دام النص ثابتًا وتتغيّر بتغيّر مقطع', () => {
  const chunks = [[[0, '1:1'], [2, 'نص ثابت']]];
  const a = fingerprint(buildBookIndex({ id: 'x', title: 'x' }, chunks).segments);
  const b = fingerprint(buildBookIndex({ id: 'x', title: 'x' }, chunks).segments);
  const c = fingerprint(buildBookIndex({ id: 'x', title: 'x' }, [[[0, '1:1'], [2, 'نص مختلف']]]).segments);
  assert.equal(a, b);
  assert.notEqual(a, c);
});

test('تقرير الحجم يجمع المقاطع والبايتات', () => {
  const report = sizeReport([
    { segments: [{ t: 'أ' }, { t: 'ب' }] },
    { segments: [{ t: 'ج' }] }
  ]);
  assert.equal(report.books, 2);
  assert.equal(report.segments, 3);
  assert.ok(report.bytes > 0);
  assert.ok(report.megabytes >= 0);
});
