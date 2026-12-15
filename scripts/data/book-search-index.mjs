// فهرس البحث داخل نصوص الكتب: يُبنى وقت البناء من أجزاء القارئ نفسها (/v3/texts/<id>/<n>.json)
// ويكتب مع كل كتاب ملف search.json مقسّمًا إلى مقاطع ثابتة الطول. كل مقطع يحمل:
//   c = رقم الجزء في القارئ، p = الصفحة (ج/ص)، o = بداية المقطع في نص الجزء، l = طوله، t = نص المقتطف.
// الغرض: بحث نصّي كامل داخل الكتاب بطلب واحد صغير بدل تنزيل أجزاء ٢٠٠ ألف حرف عند كل بحث.
// التطبيع (تشكيل/همزات/لواصق) يبقى وقت البحث في library-unified.js، فالمخزون نصّ أصلي كما هو.
import { createHash } from 'node:crypto';

/* حجم المقطع: ٧٠٠ حرف — وسط المدى المطلوب (٥٠٠–١٠٠٠): مقتطف كافٍ للسياق، وعدد مقاطع معقول. */
export const SEGMENT_CHARS = 700;

const PAGE_MARKER = /^\s*(\d+)\s*:\s*(\d+)\s*$/;

/* يقسّم نصًا طويلًا إلى مقاطع بحجم ثابت، ويقصّ عند حدّ كلمة إن أمكن. */
export function splitText(text, size = SEGMENT_CHARS) {
  const value = String(text == null ? '' : text);
  const out = [];
  let at = 0;
  while (at < value.length) {
    let end = Math.min(value.length, at + size);
    if (end < value.length) {
      const space = value.lastIndexOf(' ', end);
      if (space > at + Math.floor(size / 2)) end = space;
    }
    const body = value.slice(at, end).trim();
    if (body) out.push({ offset: at, length: end - at, text: body });
    at = end;
  }
  return out;
}

/* مقاطع كتاب واحد من أجزائه: يتتبّع علامة الصفحة ([0, "الجزء:الصفحة"]) لكل مقطع. */
export function segmentsFromChunks(chunks) {
  const segments = [];
  (chunks || []).forEach((blocks, index) => {
    const chunk = index + 1;
    let page = '';
    (blocks || []).forEach((block) => {
      if (!Array.isArray(block)) return;
      const type = Number(block[0]);
      const text = String(block[1] == null ? '' : block[1]);
      if (type === 0) {
        const match = PAGE_MARKER.exec(text);
        if (match && Number(match[2]) > 0) page = Number(match[1]) + ':' + Number(match[2]);
        return;
      }
      if (type !== 2 || !text.trim()) return;
      splitText(text).forEach((piece) => {
        segments.push({ c: chunk, p: page, o: piece.offset, l: piece.length, t: piece.text });
      });
    });
  });
  return segments;
}

/* ملف فهرس كتاب: رأس صغير + المقاطع. */
export function buildBookIndex(book, chunks) {
  const segments = segmentsFromChunks(chunks);
  return {
    id: String(book.id),
    title: String(book.title || ''),
    author: String(book.author || ''),
    segment_chars: SEGMENT_CHARS,
    chunks: (chunks || []).length,
    segments
  };
}

/* بصمة المقطع: تُستخدم لكشف التغيير في الاختبارات ولتفادي كتابة ملفات بلا تغيير. */
export function fingerprint(segments) {
  const hash = createHash('sha256');
  (segments || []).forEach((segment) => hash.update(segment.c + '|' + segment.p + '|' + segment.o + '|' + segment.t + '\n'));
  return hash.digest('hex').slice(0, 16);
}

/* إحصاء الحجم المتوقع بلا كتابة: يُستعمل في تقرير البناء وفي الاختبارات. */
export function sizeReport(bookIndexes) {
  let segments = 0;
  let bytes = 0;
  (bookIndexes || []).forEach((index) => {
    const body = Buffer.byteLength(JSON.stringify(index), 'utf8');
    segments += index.segments.length;
    bytes += body;
  });
  return { books: (bookIndexes || []).length, segments, bytes, megabytes: +(bytes / 1048576).toFixed(1) };
}
