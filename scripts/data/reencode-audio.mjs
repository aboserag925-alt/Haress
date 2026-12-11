#!/usr/bin/env node
// Re-encodes only the release files that are heavier than 56 kbps mono, and nothing else.
//
// The release holds 207 mp3s. Most are already 56 kbps mono, where re-encoding costs quality and
// saves nothing; the few that are 128 or 192 kbps are worth halving. This script reads the probe
// (file, size, kbps), downloads the heavy ones, encodes them at 56 kbps mono, and refuses to keep
// an encode whose duration does not match the source. Uploads are left to the operator.
//
// Usage:
//   node scripts/reencode-audio.mjs --probe /tmp/bitrate.jsonl --out /tmp/reencoded [--limit 2]
import { execFile } from 'node:child_process';
import { mkdir, readFile, stat, writeFile } from 'node:fs/promises';
import { promisify } from 'node:util';
import { join } from 'node:path';

const run = promisify(execFile);
const args = process.argv.slice(2);
const arg = (name, fallback) => {
  const i = args.indexOf(name);
  return i >= 0 && args[i + 1] ? args[i + 1] : fallback;
};
const probePath = arg('--probe', '/tmp/bitrate.jsonl');
const outDir = arg('--out', '/tmp/reencoded');
const limit = Number(arg('--limit', '0')) || Infinity;
const base = 'https://github.com/aboserag925-alt/haress-audio/releases/download/majalis/';

async function duration(file) {
  const { stdout } = await run('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'default=nw=1:nk=1', file]);
  return Number(stdout.trim());
}

const rows = (await readFile(probePath, 'utf8')).split('\n').filter(Boolean).map((l) => JSON.parse(l));
const heavy = rows.filter((r) => Number(r.kbps) > 64).sort((a, b) => a.size - b.size).slice(0, limit === Infinity ? undefined : limit);
await mkdir(outDir, { recursive: true });
const report = [];
for (const row of heavy) {
  const src = join(outDir, row.file);
  const dst = join(outDir, row.file.replace(/\.mp3$/, '.56k.mp3'));
  const res = await fetch(base + row.file, { redirect: 'follow' });
  if (!res.ok) { report.push({ file: row.file, error: 'download ' + res.status }); continue; }
  await writeFile(src, Buffer.from(await res.arrayBuffer()));
  await run('ffmpeg', ['-v', 'error', '-y', '-i', src, '-ac', '1', '-ar', '44100', '-c:a', 'libmp3lame', '-b:a', '56k', '-write_xing', '1', dst]);
  const before = (await stat(src)).size;
  const after = (await stat(dst)).size;
  const d1 = await duration(src);
  const d2 = await duration(dst);
  const ok = Math.abs(d1 - d2) < 1;
  report.push({ file: row.file, kbps: row.kbps, before, after, saved: before - after, durationMatch: ok, kept: ok ? dst : null });
  console.log(row.file, row.kbps + 'k', before, '->', after, ok ? 'ok' : 'DURATION MISMATCH, encode discarded');
}
const totalBefore = report.reduce((n, r) => n + (r.before || 0), 0);
const totalAfter = report.reduce((n, r) => n + (r.after || 0), 0);
console.log('files', report.length, 'before', totalBefore, 'after', totalAfter, 'saved', totalBefore - totalAfter);
await writeFile(join(outDir, 'report.json'), JSON.stringify(report, null, 1));
