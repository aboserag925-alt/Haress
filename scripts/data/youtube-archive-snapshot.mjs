#!/usr/bin/env node
/*
 * لقطة أرشيف القناة: ملف ثابت واحد (app/v3/youtube-archive.json) يُنشر مع الموقع.
 *
 * السبب: صفحة الدرس وخريطة الموقع كانتا تعتمدان على نداء يوتيوب في لحظة الطلب، فحين
 * يفشل النداء (مهلة أو حد استخدام) تختفي الصفحة من الخريطة وترد 404 رغم أن الفيديو
 * موجود. اللقطة تكسر هذا الاعتماد: الفيديو الموجود في اللقطة صفحته قائمة دائمًا،
 * والـAPI يبقى تحديثًا فوقها لا شرطًا لوجودها.
 *
 * الاستخدام:
 *   YOUTUBE_API_KEY=... node scripts/data/youtube-archive-snapshot.mjs
 *   node scripts/data/youtube-archive-snapshot.mjs --from archive-response.json
 *
 * --from يقرأ ردًا محفوظًا من /api/youtube-archive (نفس الشكل) ويكتب اللقطة منه،
 * فالتحديث ممكن بدون مفتاح. الملف الناتج بيانات عامة (معرّفات وعناوين فيديوهات
 * القناة) ولا يحمل أي سر.
 */
import { readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
export const SNAPSHOT_FILE = join(root, 'app', 'v3', 'youtube-archive.json');

const CHANNEL_ID = 'UCV5OsYvO1DU44VcmhYSIe7w';
const UPLOADS_PLAYLIST = 'UU' + CHANNEL_ID.slice(2);
const YOUTUBE_ID = /^[A-Za-z0-9_-]{11}$/;

/* نفس تحويل المدة الذي في العامل: ISO 8601 إلى ثوانٍ، وغير المعروف يبقى صفرًا. */
export function parseIsoDuration(value) {
  const match = /^P(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/.exec(String(value || '').trim());
  if (!match) return 0;
  const days = Number(match[1] || 0), hours = Number(match[2] || 0);
  const minutes = Number(match[3] || 0), seconds = Number(match[4] || 0);
  const total = days * 86400 + hours * 3600 + minutes * 60 + seconds;
  return Number.isFinite(total) && total > 0 ? total : 0;
}

/*
 * تحويل رد /api/youtube-archive إلى لقطة: نفس الحقول التي تحتاجها الصفحة والخريطة
 * فقط (معرّف، عنوان، تاريخ نشر، مدة، سلسلة، رقم الحلقة). لا يُنشأ عنوان ولا مدة.
 */
export function snapshotFromArchive(body, generatedAt) {
  const items = [];
  const seen = new Set();
  (Array.isArray(body && body.items) ? body.items : []).forEach(function (entry) {
    const id = String((entry && entry.id) || '');
    const title = String((entry && entry.title) || '').trim();
    if (!YOUTUBE_ID.test(id) || !title || seen.has(id)) return;
    seen.add(id);
    items.push({
      id,
      title,
      published: String(entry.published || ''),
      durationSeconds: Number(entry.durationSeconds) > 0 ? Math.floor(Number(entry.durationSeconds)) : 0,
      series: String(entry.series || ''),
      episode: Number(entry.episode) > 0 ? Math.floor(Number(entry.episode)) : 0
    });
  });
  items.sort(function (a, b) { return String(b.published).localeCompare(String(a.published)); });
  const series = (Array.isArray(body && body.series) ? body.series : [])
    .filter(function (entry) { return entry && entry.id; })
    .map(function (entry) {
      const kept = { id: String(entry.id), name: String(entry.name || '') };
      if (entry.short) kept.short = String(entry.short);
      if (entry.kind) kept.kind = String(entry.kind);
      if (Number(entry.count) > 0) kept.count = Math.floor(Number(entry.count));
      return kept;
    });
  return {
    channelId: String((body && body.channelId) || CHANNEL_ID),
    generatedAt: String(generatedAt || ''),
    source: 'youtube-archive-api',
    count: items.length,
    series,
    items
  };
}

/* ملف واحد مضغوط: بيانات تُقرأ آليًا، وتغييرها سطر واحد في المراجعة. */
export function snapshotJson(snapshot) {
  return JSON.stringify(snapshot) + '\n';
}

/* القراءة الحية: كل صفحة من قائمة الرفع (٥٠ فيديو لكل طلب، وحدة حصة واحدة). */
async function readFromApi(key, fetchImpl) {
  const all = [];
  let page = '';
  for (let i = 0; i < 40; i += 1) {
    const api = new URL('https://www.googleapis.com/youtube/v3/playlistItems');
    api.searchParams.set('part', 'snippet,contentDetails');
    api.searchParams.set('maxResults', '50');
    api.searchParams.set('playlistId', UPLOADS_PLAYLIST);
    if (page) api.searchParams.set('pageToken', page);
    api.searchParams.set('key', key);
    const response = await fetchImpl(api.href);
    if (!response.ok) throw new Error('playlistItems HTTP ' + response.status);
    const body = await response.json();
    (Array.isArray(body.items) ? body.items : []).forEach(function (row) {
      const id = String((row && row.contentDetails && row.contentDetails.videoId) || (row && row.snippet && row.snippet.resourceId && row.snippet.resourceId.videoId) || '');
      const snippet = (row && row.snippet) || {};
      if (!YOUTUBE_ID.test(id) || !String(snippet.title || '').trim()) return;
      all.push({ id, title: String(snippet.title).trim(), published: String(snippet.publishedAt || '') });
    });
    page = typeof body.nextPageToken === 'string' ? body.nextPageToken : '';
    if (!page) break;
  }
  if (!all.length) throw new Error('قائمة الرفع رجعت فاضية');
  const durations = {};
  for (let i = 0; i < all.length; i += 50) {
    const ids = all.slice(i, i + 50).map(function (v) { return v.id; });
    const api = new URL('https://www.googleapis.com/youtube/v3/videos');
    api.searchParams.set('part', 'contentDetails');
    api.searchParams.set('id', ids.join(','));
    api.searchParams.set('key', key);
    const response = await fetchImpl(api.href);
    if (!response.ok) continue;
    const body = await response.json();
    (Array.isArray(body.items) ? body.items : []).forEach(function (row) {
      const seconds = parseIsoDuration(row && row.contentDetails && row.contentDetails.duration);
      if (row && row.id && seconds) durations[row.id] = seconds;
    });
  }
  return { channelId: CHANNEL_ID, items: all.map(function (v) { return { ...v, durationSeconds: durations[v.id] || 0 }; }), series: [] };
}

async function main(argv) {
  const fromIndex = argv.indexOf('--from');
  const outIndex = argv.indexOf('--out');
  const out = outIndex >= 0 ? argv[outIndex + 1] : SNAPSHOT_FILE;
  let archive;
  if (fromIndex >= 0) {
    archive = JSON.parse(await readFile(argv[fromIndex + 1], 'utf8'));
  } else {
    const key = String(process.env.YOUTUBE_API_KEY || '').trim();
    if (!key) {
      console.error('YOUTUBE_API_KEY غير مضبوط. استعمل --from مع رد محفوظ من /api/youtube-archive.');
      process.exitCode = 1;
      return;
    }
    archive = await readFromApi(key, fetch);
  }
  const snapshot = snapshotFromArchive(archive, new Date().toISOString().slice(0, 10));
  if (!snapshot.items.length) {
    console.error('مفيش فيديوهات في المصدر؛ لم تُكتب اللقطة.');
    process.exitCode = 1;
    return;
  }
  await writeFile(out, snapshotJson(snapshot), 'utf8');
  console.log('كُتبت اللقطة: ' + out + ' — ' + snapshot.items.length + ' فيديو، ' + snapshot.series.length + ' سلسلة.');
}

if (process.argv[1] && process.argv[1].endsWith('youtube-archive-snapshot.mjs')) {
  await main(process.argv.slice(2));
}
