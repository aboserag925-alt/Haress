import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { buildCloudflare } from './build-cloudflare.mjs';
import { mkdir, stat, rm, readFile, readdir } from 'node:fs/promises';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const root = join(__dirname, '..', '..');
const appIndex = join(root, 'app', 'index.html');
const workerEntry = join(root, 'src', 'worker', 'index.js');
const runtimeConfig = join(root, 'app', 'runtime-config.js');
const wranglerConfig = join(root, 'wrangler.jsonc');

describe('scripts/build-cloudflare.mjs', () => {
  before(async () => {
    await rm(join(root, 'dist'), { recursive: true, force: true });
  });

  after(async () => {
    await rm(join(root, 'dist'), { recursive: true, force: true });
  });

  it('ينشئ dist/ من app/ والعامل دون حذف ملفات المصدر', async () => {
    await buildCloudflare({ cleanDist: true });

    const appStill = await stat(appIndex);
    assert.ok(appStill.isFile(), 'app/index.html يجب أن يبقى');

    const workerStill = await stat(workerEntry);
    assert.ok(workerStill.isFile(), 'src/worker/index.js يجب أن يبقى');

    const distStat = await stat(join(root, 'dist'));
    assert.ok(distStat.isDirectory(), 'dist/ يجب أن يُنشأ');

    const workerModules = (await readdir(join(root, 'dist', 'src', 'worker'))).sort();
    assert.ok(workerModules.includes('index.js'), 'مدخل العامل يجب أن يُنسخ إلى dist/');
    assert.ok(workerModules.includes('public-api.js'), 'وحدات العامل المستوردة يجب أن تُنسخ إلى dist/');
    assert.equal(workerModules.some((name) => name.endsWith('.test.mjs')), false, 'ملفات الاختبار لا تُنسخ إلى dist/');

    const assets = (await readdir(join(root, 'dist'), { recursive: true })).map((p) => String(p));
    assert.equal(assets.some((p) => p.endsWith('.test.js')), false, 'ملفات اختبار الواجهة لا تُنسخ إلى dist/');
    assert.equal(assets.some((p) => p.endsWith('.test.mjs')), false, 'ملفات اختبار Worker لا تُنسخ إلى dist/');
    assert.equal(assets.some((p) => p.endsWith('.md')), false, 'ملفات الماركداون لا تُنسخ إلى dist/');
    assert.ok(assets.includes('v3/index.html'), 'واجهة v3 لازم تكون في dist/');
    assert.ok(assets.includes('index.html'), 'الصفحة الرئيسية لازم تكون في dist/');
  });

  it('لا يعدل ملفات الإعداد المحمية وقت التشغيل', async () => {
    const before = await readFile(runtimeConfig, 'utf8');
    await buildCloudflare({ cleanDist: true });
    const after = await readFile(runtimeConfig, 'utf8');
    assert.equal(before, after, 'runtime-config.js يجب ألا يتغير أثناء البناء');
  });

  it('يضبط Cloudflare Assets binding ومسار API في موضعهما الصحيح', async () => {
    const config = JSON.parse(await readFile(wranglerConfig, 'utf8'));
    assert.equal(config.main, 'src/worker/index.js');
    assert.equal(config.vars?.API_BACKEND_URL, undefined, 'لا يوجد خادم خلفي بديل: العامل يخدم /api/* بنفسه');
    assert.equal(config.vars?.LIBRARY_BACKEND_URL, undefined, 'لا يوجد وكيل مكتبة خارجي بعد إيقاف Railway');
    assert.equal(config.assets?.directory, './dist');
    assert.equal(config.assets?.binding, 'ASSETS');
    assert.equal(config.assets?.run_worker_first, true, 'يجب تمرير كل الطلبات عبر Worker لتطبيق ترويسات الحماية على الأصول الثابتة وترك /api/* تحت توجيه العامل');
    assert.equal(config.rules, undefined, 'توجيه الأصول ليس من قواعد bundling');
  });

});
