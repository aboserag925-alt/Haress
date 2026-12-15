const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const prep = require('./archive-audio-prepare.js');
const lib = require('../../app/v3/library-media.js');

const exportData = { messages: [
  { id: 5, date: '2026-02-02T10:00:00', media_type: 'audio_file', file: 'audio_files/b.mp3', title: 'المجلس الثاني', duration_seconds: 7000 },
  { id: 3, date: '2026-01-01T10:00:00', media_type: 'audio_file', file: 'audio_files/a.mp3', title: 'المجلس الأول', performer: 'الشيخ', duration_seconds: 7200 },
  { id: 4, media_type: 'audio_file', file: '(File exceeds maximum size. Change data exporting settings to download.)' },
  { id: 6, media_type: 'video_file', file: 'video_files/v.mp4' },
  { id: 7, text: 'hello' }
] };

test('collects audio oldest first and reports skipped files', () => {
  const r = prep.collectAudio(exportData);
  assert.deepEqual(r.found.map(x => x.id), [3, 5]);
  assert.equal(r.skipped.length, 1);
});

test('stage 1 plan: long audio defaults to yes, voice messages and short clips to no, groups get alphabetical ids', () => {
  const data = { messages: [
    { id: 1, date: '2026-01-01T10:00:00', media_type: 'audio_file', file: 'a/1.mp3', title: 'شرح صحيح مسلم - المجلس 2', duration_seconds: 7200 },
    { id: 2, date: '2026-01-02T10:00:00', media_type: 'audio_file', file: 'a/2.mp3', title: 'شرح البخاري - المجلس 1', duration_seconds: 7000 },
    { id: 3, date: '2026-01-03T10:00:00', media_type: 'voice_message', file: 'v/3.ogg', duration_seconds: 9000 },
    { id: 4, date: '2026-01-04T10:00:00', media_type: 'audio_file', file: 'a/4.mp3', title: 'مقطع قصير', duration_seconds: 120 },
    { id: 5, date: '2026-01-05T10:00:00', media_type: 'audio_file', file: 'a/5.mp3', title: 'شرح صحيح مسلم - المجلس 1', duration_seconds: 7100 }
  ] };
  const rows = prep.buildPlanRows(prep.collectAudio(data).found, { prefix: 'haress-majlis', minMinutes: 15 });
  assert.deepEqual(rows.map(r => r.include), ['yes', 'yes', 'no', 'no', 'yes']);
  assert.equal(rows[0].group, 'شرح صحيح مسلم');
  assert.equal(prep.guessGroup('محاضرة بدون رقم'), 'محاضرة بدون رقم');
  // البخاري sorts before صحيح مسلم in Arabic order
  assert.equal(rows[1].group_id, 'haress-majlis-01');
  assert.equal(rows[0].group_id, 'haress-majlis-02');
  assert.equal(rows[2].group_id, '');
});

test('stage 2: edited plan.csv (quoted Arabic, BOM) -> groups A-Z, numbered inside each group, excluded rows dropped', () => {
  const csv = '\uFEFFinclude,group,group_id,number,title,date,duration_seconds,kind,source\n' +
    '"yes","مسلم","haress-majlis-02","2","المجلس الثاني","2026-01-02","7000","audio","/e/b.mp3"\n' +
    '"yes","مسلم","haress-majlis-02","1","المجلس, الأول","2026-01-01","7200","audio","/e/a.mp3"\n' +
    '"no","مسلم","haress-majlis-02","","رسالة عضو","2026-01-03","30","voice","/e/v.ogg"\n' +
    '"yes","البخاري","haress-majlis-01","","الأول","2026-01-04","7100","audio","/e/c.m4a"\n';
  const r = prep.entriesFromPlan(prep.parseCsv(csv), {});
  assert.deepEqual(r.problems, []);
  assert.deepEqual(r.entries.map(e => [e.group, e.number, e.archiveFile, e.title]),
    [['البخاري', 1, '001.m4a', 'الأول'], ['مسلم', 1, '001.mp3', 'المجلس, الأول'], ['مسلم', 2, '002.mp3', 'المجلس الثاني']]);
  const index = prep.indexJson(r.entries, { sheikh: 'د. خالد' });
  assert.equal(index.published, false);
  const shown = lib.groupItems(lib.archiveAudioItems(Object.assign({}, index, { published: true })));
  assert.deepEqual(shown.map(g => [g.name, g.items.length]), [['البخاري', 1], ['مسلم', 2]]);
  assert.equal(shown[1].items[0].url, 'https://archive.org/download/haress-majlis-02/001.mp3');
});

test('stage 2 rejects bad or conflicting group ids', () => {
  const rows = prep.parseCsv('include,group,group_id,number,title,date,duration_seconds,kind,source\n' +
    'yes,أ,BAD ID,,t,,,audio,/e/a.mp3\nyes,ب,haress-x1,,t,,,audio,/e/b.mp3\nyes,ج,haress-x1,,t,,,audio,/e/c.mp3\n');
  const r = prep.entriesFromPlan(rows, {});
  assert.ok(r.problems.length >= 2);
});

test('end to end: stage 1 writes plan.csv, stage 2 dry run writes index + upload.csv, --run needs --confirm-rights', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aap-'));
  fs.mkdirSync(path.join(dir, 'a'));
  ['1', '2'].forEach(n => fs.writeFileSync(path.join(dir, 'a', n + '.mp3'), 'x'));
  fs.writeFileSync(path.join(dir, 'result.json'), JSON.stringify({ messages: [
    { id: 1, media_type: 'audio_file', file: 'a/1.mp3', title: 'كتاب - المجلس 1', duration_seconds: 7200, date: '2026-01-01T00:00:00' },
    { id: 2, media_type: 'audio_file', file: 'a/2.mp3', title: 'كتاب - المجلس 2', duration_seconds: 7200, date: '2026-01-02T00:00:00' }
  ] }));
  const out = path.join(dir, 'out');
  const script = path.join(__dirname, 'archive-audio-prepare.js');
  const s1 = spawnSync('node', [script, '--export', dir, '--out', out], { encoding: 'utf8' });
  assert.equal(s1.status, 0, s1.stderr);
  assert.match(s1.stdout, /include=yes: 2/);
  const s2 = spawnSync('node', [script, '--plan', path.join(out, 'plan.csv'), '--sheikh', 'د. خالد', '--out', out], { encoding: 'utf8' });
  assert.equal(s2.status, 0, s2.stderr);
  assert.match(s2.stdout, /Files to upload: 2 in 1 group/);
  const idx = JSON.parse(fs.readFileSync(path.join(out, 'archive-audio.json'), 'utf8'));
  assert.equal(idx.published, false);
  assert.equal(idx.items[0].group, 'كتاب');
  assert.match(fs.readFileSync(path.join(out, 'upload.csv'), 'utf8'), /"haress-majlis-01".*"001\.mp3"/);
  const refused = spawnSync('node', [script, '--plan', path.join(out, 'plan.csv'), '--out', out, '--run'], { encoding: 'utf8' });
  assert.equal(refused.status, 2);
  assert.match(refused.stderr, /confirm-rights/);
});

test('upload spreadsheet has audio metadata and remote names', () => {
  const e = [{ identifier: 'haress-majlis-01', archiveFile: '001.mp3', sourcePath: '/x/a.mp3', group: 'كتاب' }];
  const [head, row] = prep.uploadSpreadsheet(e, { sheikh: 's' }).trim().split('\n');
  assert.equal(head, 'identifier,file,REMOTE_NAME,mediatype,collection,language,title,creator,subject');
  assert.match(row, /"haress-majlis-01","\/x\/a\.mp3","001\.mp3","audio","opensource_audio","ara"/);
});
