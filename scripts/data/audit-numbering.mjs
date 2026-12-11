#!/usr/bin/env node
'use strict';

/**
 * فحص ترقيم الدروس والتكرار — قراءة فقط.
 *
 * يقرأ ما ينشره الموقع فعلًا (الأرشيف الصوتي، أرشيف يوتيوب، المكتبة)، يمرّره على
 * auditLessons، ويطبع تقريرًا عربيًا. لا يحذف ولا يعدّل أي محتوى، ولا يكتب في الموقع.
 *
 *   node scripts/audit-numbering.mjs
 *   node scripts/audit-numbering.mjs --base https://horrass96.com --out /tmp/audit.json
 *   node scripts/audit-numbering.mjs --lectures /path/lectures.json   # صفوف /api/lectures المصدَّرة
 */

import { readFile, writeFile } from 'node:fs/promises';
import { archiveLessons } from '../src/worker/lesson-page.js';
import { youtubeLessons, fromLectureRows, fromLibraryItems } from '../src/worker/lessons-api.js';
import { auditLessons, formatAuditReport } from '../src/worker/lesson-audit.js';

function parseArgs(argv) {
  const options = { base: 'https://horrass96.com', out: '', json: false, lectures: '', minDrop: 5, timeoutMs: 20000 };
  for (let index = 0; index < argv.length; index += 1) {
    const flag = argv[index];
    const next = argv[index + 1];
    if (flag === '--base' && next) { options.base = next; index += 1; }
    else if (flag === '--out' && next) { options.out = next; index += 1; }
    else if (flag === '--lectures' && next) { options.lectures = next; index += 1; }
    else if (flag === '--min-drop' && next) { options.minDrop = Number(next) || options.minDrop; index += 1; }
    else if (flag === '--json') options.json = true;
  }
  return options;
}

async function readJsonUrl(url, timeoutMs) {
  const response = await fetch(url, {
    headers: { Accept: 'application/json' },
    signal: AbortSignal.timeout(timeoutMs)
  });
  if (!response.ok) throw new Error('HTTP ' + response.status);
  return response.json();
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  const base = String(options.base).replace(/\/+$/, '');
  const sources = {};
  const lessons = [];

  const collect = async (name, loader) => {
    try {
      const items = await loader();
      sources[name] = { state: items.length ? 'ok' : 'empty', count: items.length };
      lessons.push(...items);
    } catch (error) {
      sources[name] = { state: 'error', detail: String((error && error.message) || error).slice(0, 160), count: 0 };
    }
  };

  await collect('archive', async () => archiveLessons(await readJsonUrl(base + '/v3/archive-audio.json', options.timeoutMs)));
  await collect('youtube', async () => {
    const body = await readJsonUrl(base + '/api/youtube-archive', options.timeoutMs);
    return youtubeLessons(body && body.items, body && body.series);
  });
  await collect('library', async () => {
    const body = await readJsonUrl(base + '/api/library', options.timeoutMs);
    return fromLibraryItems(body && body.items);
  });
  if (options.lectures) {
    await collect('lectures', async () => fromLectureRows(JSON.parse(await readFile(options.lectures, 'utf8'))));
  }

  const report = auditLessons(lessons, { minNumberDrop: options.minDrop });
  const checkedAt = new Date().toISOString();
  const payload = { base, checkedAt, sources, report };

  if (options.json) {
    process.stdout.write(JSON.stringify(payload, null, 2) + '\n');
  } else {
    const stateLine = Object.entries(sources)
      .map(([name, state]) => name + ': ' + state.state + (state.detail ? ' (' + state.detail + ')' : '') + ' — ' + state.count)
      .join(' | ');
    process.stdout.write('المصادر — ' + stateLine + '\n\n');
    process.stdout.write(formatAuditReport(report, { checkedAt }) + '\n');
  }
  if (options.out) {
    await writeFile(options.out, JSON.stringify(payload, null, 2) + '\n', 'utf8');
    process.stdout.write('\nحُفظ التقرير في ' + options.out + '\n');
  }
}

main().catch((error) => {
  console.error('تعذر إتمام الفحص: ' + String((error && error.message) || error));
  process.exit(1);
});
