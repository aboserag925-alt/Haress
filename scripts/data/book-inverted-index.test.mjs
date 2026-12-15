import test from 'node:test';
import assert from 'node:assert/strict';
import { tokensOf, buildTables, buildInvertedIndex, candidateBlocks, shardTokens, sizeReport } from './book-inverted-index.mjs';

const SEGMENTS = [
  { c: 1, p: '1:1', o: 0, l: 20, t: 'الحمد لله رب العالمين' },
  { c: 1, p: '1:2', o: 0, l: 24, t: 'باب فضل العلم والعلماء' },
  { c: 2, p: '2:9', o: 0, l: 22, t: 'وموضع آخر للكلمة المطلوبة' }
];

test('كلمات المقطع مطبَّعة بلا تكرار وبلا كلمات من حرف واحد', () => {
  const tokens = tokensOf('العلمُ نورٌ، والعلمُ يُرفع به العلم');
  assert.ok(tokens.includes('العلم'));
  assert.equal(tokens.filter((t) => t === 'العلم').length, 1);
  assert.ok(!tokens.includes('و'));
});

test('جدول الكتل يغطي كل المقاطع بلا فجوات', () => {
  const many = Array.from({ length: 130 }, (v, i) => ({ c: 1, p: '1:1', o: 0, l: 1, t: 'نص' + i }));
  const { blocks, table } = buildTables(many, 64);
  assert.equal(table.length, 130);
  assert.equal(blocks.length, 3);
  assert.deepEqual(blocks[0], [0, 64]);
  assert.deepEqual(blocks[2], [128, 130]);
});

test('الفهرس المعكوس يعيد الكتل التي تحتمل الكلمة، ويحسب التقاطع', () => {
  const index = buildInvertedIndex(SEGMENTS, { blockSize: 2 });
  assert.deepEqual(candidateBlocks(index, 'العلم').blocks, [0]);
  assert.deepEqual(candidateBlocks(index, 'الكلمة').blocks, [1]);
  /* كلمتان في كتلتين مختلفتين: لا تقاطع. */
  assert.deepEqual(candidateBlocks(index, 'العلم الكلمة').blocks, []);
  /* كلمتان في الكتلة نفسها. */
  assert.deepEqual(candidateBlocks(index, 'فضل العلم').blocks, [0]);
});

test('الكلمة الغائبة عن الفهرس تُبلَّغ وتُفرغ الكتل بلا استثناء', () => {
  const index = buildInvertedIndex(SEGMENTS);
  const result = candidateBlocks(index, 'العلم زززز');
  assert.deepEqual(result.blocks, []);
  assert.deepEqual(result.missing, ['زززز']);
  assert.deepEqual(candidateBlocks(index, 'العلم').missing, []);
});

test('التطبيع وقت الفهرسة والبحث واحد: «الصلاة» تُطابق «الصلاه»', () => {
  const index = buildInvertedIndex([{ c: 1, p: '1:1', o: 0, l: 10, t: 'أقيموا الصلاة' }]);
  assert.deepEqual(candidateBlocks(index, 'الصلاه').blocks, [0]);
  assert.deepEqual(candidateBlocks(index, 'إقامة').blocks, []);
});

test('الشظايا لا تتجاوز الحد المطلوب', () => {
  const index = buildInvertedIndex(SEGMENTS);
  const shards = shardTokens(index, 120);
  assert.ok(shards.length > 1);
  shards.forEach((shard) => assert.ok(Buffer.byteLength(JSON.stringify(shard.tokens), 'utf8') <= 120));
  const merged = Object.assign({}, ...shards.map((shard) => shard.tokens));
  assert.deepEqual(Object.keys(merged).sort(), Object.keys(index.tokens).sort());
});

test('تقرير الحجم يقول عدد الكتل والكلمات وأكبر شظية', () => {
  const report = sizeReport(buildInvertedIndex(SEGMENTS), 120);
  assert.equal(report.segments, 3);
  assert.ok(report.tokens > 3);
  assert.ok(report.shards > 1);
  assert.ok(report.largest_shard_bytes <= 120);
  assert.equal(report.over_limit, false);
});
