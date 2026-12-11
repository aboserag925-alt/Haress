#!/usr/bin/env node
'use strict';
// Two stages, run on the owner's PC. Nothing is uploaded unless --run AND --confirm-rights are given.
//  1) --export <Telegram Desktop export dir>  -> writes plan.csv to edit (include yes/no, group, number).
//  2) --plan plan.csv                         -> writes archive-audio.json (published=false) + upload.csv,
//                                                and with --run --confirm-rights uploads with `ia`.
// The archive.org login stays in the owner's own `ia configure`.
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const COLUMNS = ['include', 'group', 'group_id', 'number', 'title', 'date', 'duration_seconds', 'kind', 'source'];
const UNGROUPED = 'غير مصنف';

function parseArgs(argv) {
  const args = { prefix: 'haress-majlis', out: 'archive-audio-out', minMinutes: 15, run: false, confirmRights: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const next = function () { return argv[++i]; };
    if (a === '--export') args.export = next();
    else if (a === '--plan') args.plan = next();
    else if (a === '--prefix') args.prefix = next();
    else if (a === '--sheikh') args.sheikh = next();
    else if (a === '--out') args.out = next();
    else if (a === '--min-minutes') args.minMinutes = Number(next());
    else if (a === '--run') args.run = true;
    else if (a === '--confirm-rights') args.confirmRights = true;
    else if (a === '--help' || a === '-h') args.help = true;
    else throw new Error('Unknown option: ' + a);
  }
  return args;
}

function slug(value) {
  return String(value || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
}

function csvCell(value) { return '"' + String(value == null ? '' : value).replace(/"/g, '""') + '"'; }

function parseCsv(text) {
  text = String(text || '').replace(/^\uFEFF/, '');
  const rows = []; let row = [], cell = '', quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') { cell += '"'; i++; }
      else if (c === '"') quoted = false;
      else cell += c;
    } else if (c === '"') quoted = true;
    else if (c === ',') { row.push(cell); cell = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(cell); cell = '';
      if (row.some(function (x) { return x !== ''; })) rows.push(row);
      row = [];
    } else cell += c;
  }
  row.push(cell);
  if (row.some(function (x) { return x !== ''; })) rows.push(row);
  if (!rows.length) return [];
  const head = rows[0].map(function (h) { return h.trim(); });
  return rows.slice(1).map(function (r) {
    const o = {}; head.forEach(function (h, i) { o[h] = (r[i] || '').trim(); }); return o;
  });
}

// Audio messages from a Telegram Desktop result.json, oldest first. Files Telegram skipped
// (the export puts a "(File ...)" note instead of a path) are reported, not dropped silently.
function collectAudio(exportData) {
  const messages = Array.isArray(exportData && exportData.messages) ? exportData.messages : [];
  const found = [], skipped = [];
  messages.forEach(function (m) {
    if (!m || !m.file) return;
    const isAudio = m.media_type === 'audio_file' || m.media_type === 'voice_message' ||
      /^audio\//.test(String(m.mime_type || ''));
    if (!isAudio) return;
    if (String(m.file).startsWith('(')) { skipped.push({ id: m.id, reason: String(m.file) }); return; }
    found.push({
      id: m.id, date: String(m.date || '').slice(0, 10), file: String(m.file),
      title: String(m.title || m.file_name || '').replace(/\.[A-Za-z0-9]{2,5}$/, '').trim(),
      kind: m.media_type === 'voice_message' ? 'voice' : 'audio',
      durationSeconds: Number(m.duration_seconds) || 0
    });
  });
  found.sort(function (a, b) { return a.id - b.id; });
  return { found: found, skipped: skipped };
}

// A starting guess only: the title without its trailing "number" part. The owner edits it in plan.csv.
function guessGroup(title) {
  const g = String(title || '')
    .replace(/[\s\-–:،|_]*(المجلس|الدرس|الحلقة|المحاضرة|الجزء|رقم)?[\s\-–:_]*[0-9\u0660-\u0669]+\s*$/, '').trim();
  return g || UNGROUPED;
}

function arSort(a, b) { return String(a).localeCompare(String(b), 'ar'); }

// Stage 1: rows for plan.csv. Long audio files default to include=yes; voice messages and short
// clips default to no, so ordinary member messages are left out unless the owner opts them in.
function buildPlanRows(tracks, opts) {
  const minSeconds = (Number.isFinite(opts.minMinutes) ? opts.minMinutes : 15) * 60;
  const rows = tracks.map(function (t) {
    return {
      include: t.kind === 'audio' && t.durationSeconds >= minSeconds ? 'yes' : 'no',
      group: guessGroup(t.title), group_id: '', number: '', title: t.title,
      date: t.date, duration_seconds: t.durationSeconds || '', kind: t.kind, source: t.file
    };
  });
  const groups = Array.from(new Set(rows.filter(function (r) { return r.include === 'yes'; })
    .map(function (r) { return r.group; }))).sort(arSort);
  const pad = Math.max(2, String(groups.length).length);
  const prefix = slug(opts.prefix) || 'haress-majlis';
  rows.forEach(function (r) {
    const i = groups.indexOf(r.group);
    if (i >= 0) r.group_id = prefix + '-' + String(i + 1).padStart(pad, '0');
  });
  return rows;
}

function planCsv(rows) {
  return '\uFEFF' + [COLUMNS.join(',')].concat(rows.map(function (r) {
    return COLUMNS.map(function (c) { return csvCell(r[c]); }).join(',');
  })).join('\n') + '\n';
}

// Stage 2: from the edited plan rows. Returns { entries, problems }.
function entriesFromPlan(rows, opts) {
  const problems = [], entries = [];
  const chosen = rows.filter(function (r) { return /^(yes|y|1|true|نعم)$/i.test(r.include || ''); });
  const idToGroup = new Map(), groupToId = new Map();
  chosen.forEach(function (r, i) {
    const line = 'row ' + (rows.indexOf(r) + 2);
    const group = r.group || UNGROUPED;
    if (!/^[a-z0-9][a-z0-9._-]{2,99}$/.test(r.group_id || '')) { problems.push(line + ': group_id must be lowercase letters, digits, - . _ (3+ chars)'); return; }
    if (idToGroup.has(r.group_id) && idToGroup.get(r.group_id) !== group) problems.push(line + ': group_id ' + r.group_id + ' used by two different groups');
    if (groupToId.has(group) && groupToId.get(group) !== r.group_id) problems.push(line + ': group "' + group + '" has two group_id values');
    idToGroup.set(r.group_id, group); groupToId.set(group, r.group_id);
    entries.push({ row: r, group: group, order: i });
  });
  const byGroup = new Map();
  entries.forEach(function (e) { if (!byGroup.has(e.group)) byGroup.set(e.group, []); byGroup.get(e.group).push(e); });
  const out = [];
  Array.from(byGroup.keys()).sort(arSort).forEach(function (group) {
    const list = byGroup.get(group);
    list.sort(function (a, b) {
      const na = Number(a.row.number), nb = Number(b.row.number);
      if (Number.isFinite(na) && Number.isFinite(nb) && a.row.number && b.row.number && na !== nb) return na - nb;
      return a.order - b.order;
    });
    const seen = new Set(); const pad = Math.max(3, String(list.length).length);
    list.forEach(function (e, i) {
      const n = i + 1;
      const ext = (path.extname(e.row.source || '') || '.mp3').toLowerCase();
      const archiveFile = String(n).padStart(pad, '0') + ext;
      if (seen.has(archiveFile)) problems.push('duplicate file name ' + archiveFile);
      seen.add(archiveFile);
      out.push({
        group: group, identifier: e.row.group_id, number: n, archiveFile: archiveFile, source: e.row.source,
        title: e.row.title || ('المجلس ' + n), date: e.row.date, durationSeconds: Number(e.row.duration_seconds) || 0
      });
    });
  });
  return { entries: out, problems: problems };
}

function indexJson(entries, opts) {
  return {
    published: false,
    items: entries.map(function (e) {
      const item = { identifier: e.identifier, file: e.archiveFile, title: e.title, group: e.group, number: e.number };
      if (opts && opts.sheikh) item.sheikh = opts.sheikh;
      if (e.durationSeconds) item.durationSeconds = e.durationSeconds;
      if (e.date) item.date = e.date;
      return item;
    })
  };
}

// Spreadsheet for `ia upload --spreadsheet` (https://archive.org/developers/internetarchive/cli.html):
// REMOTE_NAME sets the file name inside the item. One archive.org item per group.
function uploadSpreadsheet(entries, opts) {
  const head = ['identifier', 'file', 'REMOTE_NAME', 'mediatype', 'collection', 'language', 'title', 'creator', 'subject'];
  const rows = entries.map(function (e) {
    return [e.identifier, e.sourcePath, e.archiveFile, 'audio', 'opensource_audio', 'ara',
      e.group + (opts.sheikh ? ' - ' + opts.sheikh : ''), opts.sheikh || '', 'majalis;' + e.group].map(csvCell).join(',');
  });
  return [head.join(',')].concat(rows).join('\n') + '\n';
}

function main(argv) {
  const opts = parseArgs(argv);
  if (opts.help || (!opts.export && !opts.plan)) {
    console.log('Stage 1: node scripts/archive-audio-prepare.js --export <TelegramExportDir> [--min-minutes 15] [--out dir]\n' +
      '  writes plan.csv. Edit it: include (yes/no), group (book/series name), number. Voice messages and short clips default to no.\n' +
      'Stage 2: node scripts/archive-audio-prepare.js --plan <plan.csv> [--sheikh NAME] [--out dir] [--run --confirm-rights]\n' +
      '  dry run by default: writes archive-audio.json (published=false) and upload.csv, uploads nothing.\n' +
      '  One archive.org item per group, files 001, 002... in order. Groups are listed alphabetically.');
    return 0;
  }
  fs.mkdirSync(opts.out, { recursive: true });
  if (opts.export) {
    const data = JSON.parse(fs.readFileSync(path.join(opts.export, 'result.json'), 'utf8'));
    const result = collectAudio(data);
    const rows = buildPlanRows(result.found, opts);
    rows.forEach(function (r) { r.source = path.resolve(opts.export, r.source); });
    fs.writeFileSync(path.join(opts.out, 'plan.csv'), planCsv(rows));
    const yes = rows.filter(function (r) { return r.include === 'yes'; }).length;
    console.log('Audio files in export: ' + rows.length + ' | include=yes: ' + yes + ' | include=no (voice/short): ' + (rows.length - yes) +
      ' | skipped by Telegram export: ' + result.skipped.length);
    result.skipped.slice(0, 5).forEach(function (s) { console.log('  skipped message ' + s.id + ': ' + s.reason); });
    console.log('Wrote ' + path.join(opts.out, 'plan.csv') + '. Edit it, then run stage 2 with --plan. Nothing uploaded.');
    return 0;
  }
  const rows = parseCsv(fs.readFileSync(opts.plan, 'utf8'));
  const planned = entriesFromPlan(rows, opts);
  if (planned.problems.length) { planned.problems.slice(0, 20).forEach(function (p) { console.error('Plan problem: ' + p); }); return 2; }
  const entries = planned.entries;
  entries.forEach(function (e) { e.sourcePath = path.resolve(path.dirname(opts.plan), e.source); });
  entries.forEach(function (e) { if (!fs.existsSync(e.sourcePath)) e.sourcePath = path.resolve(e.source); });
  const missing = entries.filter(function (e) { return !fs.existsSync(e.sourcePath); });
  fs.writeFileSync(path.join(opts.out, 'archive-audio.json'), JSON.stringify(indexJson(entries, opts), null, 2) + '\n');
  const sheet = path.join(opts.out, 'upload.csv');
  fs.writeFileSync(sheet, uploadSpreadsheet(entries, opts));
  const groups = new Set(entries.map(function (e) { return e.identifier; }));
  console.log('Files to upload: ' + entries.length + ' in ' + groups.size + ' group(s)/item(s) | missing on disk: ' + missing.length);
  if (!opts.run) { console.log('Dry run only. Wrote archive-audio.json and upload.csv in ' + opts.out + '. Nothing uploaded.'); return 0; }
  if (!opts.confirmRights) { console.error('Refusing to upload: add --confirm-rights only after the sheikh has approved publishing.'); return 2; }
  if (missing.length) { console.error('Refusing to upload: files listed in the plan are missing on disk.'); return 2; }
  const run = spawnSync('ia', ['upload', '--spreadsheet=' + sheet, '--checksum', '--retries', '10'], { stdio: 'inherit' });
  if (run.error || run.status !== 0) { console.error('Upload did not finish. Re-run the same command to resume (finished files are skipped).'); return 1; }
  return 0;
}

if (require.main === module) {
  try { process.exitCode = main(process.argv.slice(2)); } catch (error) { console.error(error.message); process.exitCode = 1; }
}
module.exports = { parseArgs, parseCsv, collectAudio, guessGroup, buildPlanRows, planCsv, entriesFromPlan, indexJson, uploadSpreadsheet, slug };
