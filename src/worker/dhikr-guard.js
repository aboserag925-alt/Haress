import { jsonResponse } from './admin-api.js';

/**
 * عدّادات الأذكار: القرار إنها تفضل على الجهاز.
 *
 * الخادم لا يقبل كتابتها ولا يرجّعها، فأي طلب يوصل لمسار العدّاد بيرجع 410 Gone
 * من غير ما يلمس قاعدة البيانات ولا يقرأ جسم الطلب. المسارات التانية (المواقيت،
 * الإعدادات، المحاضرات، الأعضاء…) ما بتتأثرش: الدالة بترجّع null لأي مسار تاني.
 */

const PATHS = new Set(['/api/dhikr', '/api/user-data/dhikr', '/api/dhikr-counts']);

const noStore = { 'Cache-Control': 'no-store' };

const body = {
  error: 'dhikr_counters_are_device_only',
  message: 'عدّادات الأذكار محفوظة على هذا الجهاز فقط. الخادم لا يقبل كتابتها ولا يرجّعها.',
  storage: 'device'
};

export function dhikrWritePath(pathname) {
  return PATHS.has(pathname);
}

export function dhikrGuardRoute(request) {
  const pathname = new URL(request.url).pathname;
  if (!dhikrWritePath(pathname)) return null;
  return jsonResponse(410, body, noStore);
}
