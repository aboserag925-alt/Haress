'use strict';

/**
 * لقطة أرشيف القناة (/v3/youtube-archive.json) كما تُقرأ داخل العامل.
 *
 * اللقطة ملف ثابت منشور مع الموقع، وملفها المصدر app/v3/youtube-archive.json، ويُحدَّث
 * بسكربت scripts/data/youtube-archive-snapshot.mjs. القراءة هنا محفوظة في الذاكرة عشر
 * دقائق لكل أصل، فصفحة الدرس لا تقرأ الملف من جديد مع كل زيارة، وفشل القراءة لا يُحفظ.
 */

export const YOUTUBE_SNAPSHOT_PATH = '/v3/youtube-archive.json';

const YOUTUBE_ID = /^[A-Za-z0-9_-]{11}$/;
const MEMO_MS = 10 * 60 * 1000;
const memo = new Map();

/* للاختبارات: تفريغ الذاكرة بين حالة وأخرى. */
export function resetYoutubeSnapshotCache() {
  memo.clear();
}

export function snapshotItems(body) {
  const list = Array.isArray(body && body.items) ? body.items : [];
  return list.filter(function (item) {
    return item && YOUTUBE_ID.test(String(item.id || '')) && String(item.title || '').trim();
  }).map(function (item) {
    return {
      id: String(item.id),
      title: String(item.title).trim(),
      published: String(item.published || ''),
      durationSeconds: Number(item.durationSeconds) > 0 ? Math.floor(Number(item.durationSeconds)) : 0,
      series: String(item.series || ''),
      episode: Number(item.episode) > 0 ? Math.floor(Number(item.episode)) : 0
    };
  });
}

export function snapshotSeriesName(body, seriesId) {
  const wanted = String(seriesId || '');
  if (!wanted) return '';
  const found = (Array.isArray(body && body.series) ? body.series : [])
    .find(function (entry) { return entry && String(entry.id) === wanted; });
  return found ? String(found.name || found.short || '') : '';
}

/*
 * قراءة اللقطة: ok حين فيها فيديوهات، وmissing/unconfigured حين لا يوجد أصل أصلًا.
 * الفشل لا يُحفظ في الذاكرة، فأول قراءة ناجحة بعد انقطاع عابر تُخدم فورًا.
 */
export async function readYoutubeSnapshot(env, origin) {
  const assets = env && env.ASSETS;
  if (!assets || typeof assets.fetch !== 'function') {
    return { state: 'unconfigured', items: [], body: null };
  }
  const base = String(origin || 'https://horrass96.com');
  const hit = memo.get(base);
  if (hit && Date.now() - hit.at < MEMO_MS) return hit.value;
  const value = await loadSnapshot(assets, base);
  if (value.state === 'ok') memo.set(base, { at: Date.now(), value });
  return value;
}

async function loadSnapshot(assets, origin) {
  try {
    const response = await assets.fetch(new Request(new URL(YOUTUBE_SNAPSHOT_PATH, origin).href, {
      headers: { Accept: 'application/json' }
    }));
    if (!response || !response.ok) return { state: 'missing', items: [], body: null };
    const body = await response.json();
    const items = snapshotItems(body);
    if (!items.length) return { state: 'empty', items: [], body };
    return { state: 'ok', items, body };
  } catch {
    return { state: 'error', items: [], body: null };
  }
}

/* فيديو واحد من اللقطة، بشكله كما يتوقعه حلّال صفحة الدرس. */
export function snapshotVideo(body, videoId) {
  const wanted = String(videoId || '');
  if (!YOUTUBE_ID.test(wanted)) return null;
  const item = snapshotItems(body).find(function (entry) { return entry.id === wanted; });
  if (!item) return null;
  return {
    id: item.id,
    title: item.title,
    description: '',
    published: item.published,
    series: snapshotSeriesName(body, item.series),
    durationSeconds: item.durationSeconds
  };
}
