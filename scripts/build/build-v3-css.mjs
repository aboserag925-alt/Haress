#!/usr/bin/env node
// Builds app/v3/site.css from the v3 stylesheets (one request instead of sixteen).
// `node scripts/build-v3-css.mjs` writes it; `--check` fails if the committed file is stale.
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const v3 = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'app', 'v3');
export const SOURCES = ['fonts.css', 'identity.css', 'royal.css', 'royal-v2.css', 'royal-v3.css', 'royal-v4.css', 'live-now.css', 'royal-v5.css', 'royal-v6.css', 'royal-v7.css',
  // كانت ملفات منفصلة بتوقف عرض الصفحة؛ بنفس الترتيب عشان التتالي ما يتغيرش.
  'home.css', 'nudge-v4.css', 'members.css', 'lesson.css', 'library-unified.css', 'manuscript.css', 'assistant-chat.css', 'identity-v2.css', 'video-card.css'];

export function buildBundle() {
  return SOURCES.map(function (name) {
    return '/* ' + name + ' */\n' + readFileSync(join(v3, name), 'utf8').replace(/\r\n/g, '\n').trim() + '\n';
  }).join('\n');
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const target = join(v3, 'site.css');
  const next = buildBundle();
  if (process.argv.includes('--check')) {
    if (!existsSync(target) || readFileSync(target, 'utf8') !== next) {
      console.error('app/v3/site.css is out of date. Run: node scripts/build-v3-css.mjs');
      process.exit(1);
    }
    console.log('app/v3/site.css is up to date');
  } else {
    writeFileSync(target, next);
    console.log('wrote app/v3/site.css (' + next.length + ' bytes)');
  }
}
