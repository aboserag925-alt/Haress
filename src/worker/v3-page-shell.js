'use strict';

/**
 * أدوات بناء جسم صفحات /v3 على السيرفر.
 *
 * كل عروض /v3 تُرسل من ملف واحد (app/v3/index.html): جسمه هو جسم الرئيسية، والعرض المطلوب
 * (درس، مكتبة، تسجيلات، حساب) يُفتح في المتصفح بعد تحميل البيانات. النتيجة أن الزاحف يرى
 * نص الرئيسية في كل صفحة: نص واحد متكرر في آلاف العناوين، وH1 الرئيسية في صفحة درس.
 *
 * هنا أدوات لا تعرف شيئًا عن الدروس: تقرأ عنصرًا بوسمه، تحذف كتلة كاملة بوسومها المتداخلة،
 * تفرّغ عنصرًا، تُدخل محتوى في أوله، وتعدّل وسم الفتح. البناء نفسه (ما يُكتب في الصفحة)
 * في lesson-page.js وv3-view-head.js.
 */

/* كتل الرئيسية التي لا معنى لها في صفحة داخلية: واجهة المجلس، أقسامه، ولوحة اليوم. */
export const HOME_BLOCKS = [
  /<(section)\b[^>]*\bid="dailyHome"[^>]*>/i,
  /<(section)\b[^>]*\bclass="[^"]*\bopening\b[^"]*"[^>]*>/i,
  /<(section)\b[^>]*\bclass="[^"]*\bdiscovery\b[^"]*"[^>]*>/i
];

export function escapeHtml(value) {
  return String(value == null ? '' : value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/*
 * حدود عنصر: من وسم الفتح إلى وسم الإغلاق المقابل، مع عدّ المتداخل من نفس النوع.
 * النمط لازم يلتقط اسم الوسم في المجموعة الأولى، مثل /<(section)\b[^>]*id="x"[^>]*>/i.
 */
export function findElement(html, openPattern) {
  const source = String(html || '');
  const open = openPattern.exec(source);
  if (!open || !open[1]) return null;
  const tag = open[1];
  const start = open.index;
  const openEnd = start + open[0].length;
  const walker = new RegExp('<(/?)' + tag + '\\b[^>]*>', 'gi');
  walker.lastIndex = openEnd;
  let depth = 1;
  let match;
  while ((match = walker.exec(source))) {
    if (match[1]) {
      depth -= 1;
      if (depth === 0) {
        return {
          tag,
          start,
          openEnd,
          innerStart: openEnd,
          innerEnd: match.index,
          end: match.index + match[0].length,
          openTag: open[0]
        };
      }
    } else {
      depth += 1;
    }
  }
  return null;
}

/* حذف كتل كاملة. كل نمط يُقرأ من جديد على النص بعد الحذف السابق. */
export function removeElements(html, patterns) {
  let out = String(html || '');
  for (const pattern of Array.isArray(patterns) ? patterns : []) {
    const element = findElement(out, pattern);
    if (!element) continue;
    out = out.slice(0, element.start) + out.slice(element.end);
  }
  return out;
}

/* محتوى العنصر يُستبدل كاملًا. */
export function replaceInner(html, openPattern, inner) {
  const element = findElement(html, openPattern);
  if (!element) return String(html || '');
  return html.slice(0, element.innerStart) + inner + html.slice(element.innerEnd);
}

/* محتوى يُضاف في أول العنصر، قبله محتواه الأصلي. */
export function prependInner(html, openPattern, inner) {
  const element = findElement(html, openPattern);
  if (!element) return String(html || '');
  return html.slice(0, element.innerStart) + inner + html.slice(element.innerStart);
}

/* وسم الفتح يُعاد كتابته بدالة صغيرة (إزالة hidden مثلًا). */
export function patchOpenTag(html, openPattern, patch) {
  const element = findElement(html, openPattern);
  if (!element) return String(html || '');
  return html.slice(0, element.start) + patch(element.openTag) + html.slice(element.openEnd);
}

/* كتل الرئيسية تُحذف من صفحة داخلية، فلا يرى الزاحف نص الرئيسية في كل عنوان. */
export function stripHomeBlocks(html) {
  return removeElements(html, HOME_BLOCKS);
}

/* class على body، مع الحفاظ على ما فيه. */
export function setBodyClass(html, className) {
  const wanted = String(className || '').trim();
  const source = String(html || '');
  if (!wanted) return source;
  return source.replace(/<body(\s[^>]*)?>/i, function (whole, attributes) {
    const attrs = attributes || '';
    const existing = /\bclass="([^"]*)"/i.exec(attrs);
    if (existing) {
      const names = existing[1].split(/\s+/).filter(Boolean);
      if (names.indexOf(wanted) < 0) names.push(wanted);
      return '<body' + attrs.replace(existing[0], 'class="' + names.join(' ') + '"') + '>';
    }
    return '<body' + attrs + ' class="' + wanted + '">';
  });
}

/* وسم بلا hidden: الصفحة المولّدة تعرض قسمها من أول وصول، قبل تشغيل جافاسكربت. */
export function unhideTag(tag) {
  return String(tag || '').replace(/\shidden(?:="[^"]*")?/i, '');
}

export function hideTag(tag) {
  const source = String(tag || '');
  if (/\shidden(?:[=\s>])/i.test(source)) return source;
  return source.replace(/>$/, ' hidden>');
}
