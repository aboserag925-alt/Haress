import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

const origin = 'https://horrass96.com';
const oneSignalUrl = 'https://api.onesignal.com/notifications?c=push';

function idempotencyKey(slug, tag) {
  const bytes = createHash('sha256').update('haress-series:' + tag + ':' + slug).digest().subarray(0, 16);
  bytes[6] = (bytes[6] & 15) | 64;
  bytes[8] = (bytes[8] & 63) | 128;
  const hex = bytes.toString('hex');
  return [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20)].join('-');
}

export async function notifySeriesEpisode({ slug, appId, send = false, apiKey, fetchImpl = fetch }) {
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,119}$/.test(slug || '')) throw new Error('Invalid lesson slug.');
  if (!/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(appId || '')) throw new Error('OneSignal app ID is missing.');
  if (send && !apiKey) throw new Error('ONESIGNAL_REST_API_KEY is required to send.');
  const response = await fetchImpl(origin + '/api/lesson/' + slug, { signal: AbortSignal.timeout(15000) });
  if (!response.ok) throw new Error('Published lesson lookup failed (HTTP ' + response.status + ').');
  const { lesson } = await response.json();
  const url = origin + '/v3/lesson/' + slug;
  if (!lesson || lesson.slug !== slug || lesson.url !== url || !lesson.title ||
      !['audio', 'video'].includes(lesson.kind) || !lesson.mediaUrl ||
      !/^haress_series_[a-z0-9_-]{1,64}$/.test(lesson.seriesTag || '')) {
    throw new Error('The published lesson has no verified series and playable media.');
  }
  const published = Date.parse(lesson.publishedAt);
  if (!Number.isFinite(published) || published > Date.now()) throw new Error('The episode does not have a past publication date.');
  const payload = {
    app_id: appId,
    target_channel: 'push',
    filters: [{ field: 'tag', key: lesson.seriesTag, relation: '=', value: '1' }],
    headings: { en: 'حلقة جديدة', ar: 'حلقة جديدة' },
    contents: { en: lesson.title, ar: lesson.title },
    url,
    idempotency_key: idempotencyKey(slug, lesson.seriesTag)
  };
  if (!send) return { dryRun: true, payload };
  const result = await fetchImpl(oneSignalUrl, {
    method: 'POST',
    headers: { Authorization: 'Key ' + apiKey, 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(15000)
  });
  if (!result.ok) throw new Error('OneSignal send failed (HTTP ' + result.status + ').');
  const data = await result.json();
  if (!data.id) throw new Error('OneSignal returned no notification ID. Check for subscribed followers.');
  return { dryRun: false, id: data.id };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  try {
    const config = await readFile(new URL('../../app/onesignal-config.js', import.meta.url), 'utf8');
    const appId = config.match(/AHL_ONESIGNAL_APP_ID\s*=\s*['"]([a-f0-9-]+)['"]/i)?.[1];
    const result = await notifySeriesEpisode({
      slug: process.env.HARESS_EPISODE_SLUG,
      appId,
      send: process.env.HARESS_SEND_NOTIFICATION === 'true',
      apiKey: process.env.ONESIGNAL_REST_API_KEY
    });
    console.log(JSON.stringify(result, null, 2));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
