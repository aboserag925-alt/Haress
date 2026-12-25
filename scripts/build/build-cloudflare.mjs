import { mkdir, copyFile, readdir, stat, rm } from 'node:fs/promises';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const root = join(__dirname, '..', '..');
const appDir = join(root, 'app');
const workerEntry = join(root, 'src', 'worker', 'index.js');
const distDir = join(root, 'dist');

// ملفات الإعداد وقت التشغيل التي لا يُسمح لسكريبت البناء بتعديلها.
const PROTECTED_APP_FILES = new Set(['runtime-config.js', 'supabase-config.js']);

// ملفات المصدر اللي مبتنشرش: اختبارات وماركداون. dist/ هو اللي بيوصل للمتصفح،
// فمن غير الفلتر ده بتتنشر ملفات الاختبار على الموقع الحي (كان بيحصل فعلًا).
// استثناء واحد بالاسم: ملفا الماركداون المعلنان في رؤوس Link وفي
// /.well-known/api-catalog (/index.md و/docs/api.md) — يُنشران وحدهما.
const PUBLISHABLE_MARKDOWN = new Set(['index.md', 'docs/api.md']);

export function isPublishable(name, relPath) {
  if (name.endsWith('.test.js') || name.endsWith('.test.mjs')) return false;
  if (name.endsWith('.md')) return PUBLISHABLE_MARKDOWN.has(String(relPath || name).replaceAll('\\', '/'));
  return true;
}

const skipped = [];

async function copyRecursive(src, dest, rel) {
  const entries = await readdir(src, { withFileTypes: true });
  await mkdir(dest, { recursive: true });
  for (const entry of entries) {
    const srcPath = join(src, entry.name);
    const destPath = join(dest, entry.name);
    const relPath = rel ? rel + '/' + entry.name : entry.name;
    if (entry.isDirectory()) {
      await copyRecursive(srcPath, destPath, relPath);
    } else if (isPublishable(entry.name, relPath)) {
      await copyFile(srcPath, destPath);
    } else {
      skipped.push(srcPath);
    }
  }
}

/**
 * تجهيز dist/ كمخرج بناء لـ Cloudflare Worker.
 * - ينسخ محتويات app/ إلى dist/ دون تعديل أي ملف مصدر، ويستبعد ملفات الاختبار
 *   والماركداون عدا الملفين المعلَنين (index.md وdocs/api.md).
 * - لا ينسخ src/worker إلى dist/: مدخل العامل في wrangler.jsonc يُحزم من جذر
 *   المستودع مباشرة، وdist/ أصول علنية — نسخ مصدر العامل إليه كان يجعله
 *   قابلًا للتنزيل من الموقع الحي.
 * - لا يمس أي ملف في app/ أو src/ أو الجذر، ولا يُحذف تعديل محلي.
 * - لا يكتب runtime-config.js أو supabase-config.js بقيم جديدة.
 */
export async function buildCloudflare(options = {}) {
  const { cleanDist = true } = options;

  const appStat = await stat(appDir).catch(() => null);
  if (!appStat || !appStat.isDirectory()) {
    throw new Error('مجلد الأصول app/ غير موجود؛ لا يمكن البناء.');
  }
  const workerStat = await stat(workerEntry).catch(() => null);
  if (!workerStat || !workerStat.isFile()) {
    throw new Error('مدخل Worker src/worker/index.js غير موجود؛ لا يمكن البناء.');
  }

  // إعادة إنشاء dist/ كمخرج بناء فقط. الملفات المصدر في app/ و src/ remain intact.
  skipped.length = 0;
  if (cleanDist) {
    await rm(distDir, { recursive: true, force: true });
  }
  await mkdir(distDir, { recursive: true });

  // نسخ أصول التطبيق إلى dist/ دون تعديل أي ملف محلي.
  await copyRecursive(appDir, distDir);

  // التحقق من أن ملفات الإعداد المحمية ما زالت موجودة وغير فارغة بعد البناء.
  for (const name of PROTECTED_APP_FILES) {
    const p = join(distDir, name);
    const s = await stat(p).catch(() => null);
    if (!s || !s.isFile() || s.size === 0) {
      throw new Error(`ملف الإعداد المحمي مفقود أو فارغ بعد البناء: ${name}`);
    }
  }

  return {
    distDir,
    skipped,
    message: 'تم تجهيز dist/ للبناء Cloudflare Worker دون فقدان أي ملف مصدر.'
  };
}

const isMain = process.argv[1] === fileURLToPath(import.meta.url);
if (isMain) {
  buildCloudflare().then((result) => {
    console.log(result.message);
    console.log('dist at:', result.distDir);
  }).catch((error) => {
    console.error('BUILD FAILED:', error.message);
    process.exit(1);
  });
}
