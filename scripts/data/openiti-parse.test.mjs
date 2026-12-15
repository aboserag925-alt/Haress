import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parseOpenITI, chunkBlocks, buildToc } from './openiti-parse.mjs';

const sample = [
  '######OpenITI#', '', '#META# 040.EdEDITOR   :: محقق', '#META# 043.EdPUBLISHER :: دار', '#META# 090.RecMISC :: NODATA', '#META#Header#End#', '',
  '# PageV01P005', '### | باب الأول', '# حدثنا فلان عن', '~~فلان قال', 'PageV01P006', '### | 12 - ', '# نص آخر ms0001', ''
].join('\n');

describe('OpenITI parser', () => {
  it('reads metadata without the numeric prefix and drops NODATA', () => {
    const { meta } = parseOpenITI(sample);
    assert.equal(meta.EdEDITOR, 'محقق');
    assert.equal(meta.EdPUBLISHER, 'دار');
    assert.equal(meta.RecMISC, undefined);
  });
  it('joins continuation lines, keeps headings and page markers, strips milestones', () => {
    const { blocks } = parseOpenITI(sample);
    assert.deepEqual(blocks, [[0, '1:5'], [1, 'باب الأول'], [2, 'حدثنا فلان عن فلان قال'], [0, '1:6'], [1, '12 -'], [2, 'نص آخر']]);
  });
  it('chunks at block boundaries and repeats the page marker at the start of a chunk', () => {
    const blocks = [[0, '1:1'], [2, 'ا'.repeat(50)], [2, 'ب'.repeat(50)], [2, 'ج'.repeat(50)]];
    const chunks = chunkBlocks(blocks, 120);
    assert.equal(chunks.length, 2);
    assert.deepEqual(chunks[1][0], [0, '1:1']);
    assert.equal(chunks.flat().filter((b) => b[0] === 2).length, 3);
  });
  it('builds a toc that skips bare hadith numbers', () => {
    const toc = buildToc([[[1, 'باب أ'], [1, '15 -']], [[1, 'باب ب']]]);
    assert.deepEqual(toc, [{ t: 'باب أ', c: 1 }, { t: 'باب ب', c: 2 }]);
  });
});

describe('curated manifest', () => {
  const manifest = JSON.parse(readFileSync(new URL('../../content/openiti-books.json', import.meta.url), 'utf8'));
  it('pins every book to a commit and a sha256, and names the licence sources', () => {
    assert.ok(manifest.entries.length >= 30);
    for (const e of manifest.entries) {
      assert.match(e.commit, /^[0-9a-f]{40}$/, e.id);
      assert.match(e.sha256, /^[0-9a-f]{64}$/, e.id);
      assert.match(e.id, /^[a-z0-9-]+$/);
    }
    assert.match(manifest.terms, /openiti\.org/);
    assert.match(manifest.copyright_position, /Copyright_Questions/);
  });
  it('puts every book in a declared section and keeps the Shia set its own section', () => {
    const ids = manifest.sections.map((s) => s.id);
    for (const e of manifest.entries) assert.ok(ids.includes(e.section), e.id);
    assert.ok(manifest.entries.filter((e) => e.section === 'shia').length >= 6);
    assert.ok(manifest.entries.filter((e) => e.section === 'hadith').length >= 12);
    assert.equal(new Set(manifest.entries.map((e) => e.id)).size, manifest.entries.length, 'ids must be unique');
  });
});
