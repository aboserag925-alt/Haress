'use strict';

/**
 * فحص ترقيم الدروس وتكرارها — قراءة فقط، بلا أي تعديل أو حذف.
 *
 * يكشف أربعة أشياء في كتالوج الدروس كما هو منشور فعلًا:
 *   1. رقم مجلس مكرر: الرقم نفسه في نفس السلسلة أكثر من مرة (بملفين مختلفين أو بنفس الملف).
 *   2. ترقيم شاذ: حلقة برقم أقل تُنشر بعد رقم أعلى بكثير (مثل «صحيح مسلم 7» بعد الحلقة 71).
 *   3. فجوات الترقيم: أرقام ناقصة داخل مدى السلسلة.
 *   4. تكرار حقيقي: نفس ملف الوسائط (نفس معرّف يوتيوب أو نفس رابط الصوت) منشور أكثر من مرة.
 *
 * كل الدوال نقية: تأخذ دروسًا كما يعيدها lessonCatalog، وترجع تقريرًا. لا شبكة ولا كتابة.
 */

// المصادر التي تاريخها تاريخ نشر حقيقي، فيصحّ قياس ترتيب الترقيم عليه.
const ORDERED_SOURCES = new Set(['youtube']);

const ARABIC_INDIC = { '٠': '0', '١': '1', '٢': '2', '٣': '3', '٤': '4', '٥': '5', '٦': '6', '٧': '7', '٨': '8', '٩': '9' };

export function toLatinDigits(value) {
  return String(value == null ? '' : value)
    .replace(/[٠-٩]/g, (digit) => ARABIC_INDIC[digit] || digit)
    .replace(/[۰-۹]/g, (digit) => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(digit)));
}

/*
 * رقم الدرس من عنوانه حين لا يحمل حقل number: «مجلس … رقم 71» أو رقم مجرد في آخره.
 * الرقم المعلن في الحقل أولى دائمًا، ولا يُستنتج رقم من عنوان لا يحمل رقمًا.
 */
export function numberFromTitle(title) {
  const text = toLatinDigits(title).replace(/#\S+/g, ' ').replace(/\s+/g, ' ').trim();
  if (!text) return 0;
  const declared = /(?:رقم|المجلس|مجلس|الحلقة|حلقة|الجزء|جزء)\s*[:\-–]?\s*(\d{1,4})/.exec(text);
  if (declared) {
    const value = Number(declared[1]);
    if (Number.isInteger(value) && value > 0) return value;
  }
  const last = /(?:^|\s)(\d{1,3})(?!\d)\s*$/.exec(text);
  if (last) {
    const value = Number(last[1]);
    if (Number.isInteger(value) && value > 0) return value;
  }
  return 0;
}

export function lessonNumber(item) {
  const declared = Number(item && item.number);
  if (Number.isInteger(declared) && declared > 0) return declared;
  return numberFromTitle(item && item.title);
}

export function seriesKeyOf(item) {
  return String((item && (item.collection || item.series || item.section)) || '').trim();
}

export function mediaKeyOf(item) {
  if (!item) return '';
  const youtubeId = String(item.youtubeId || '').trim();
  if (youtubeId) return 'youtube:' + youtubeId;
  return String(item.audioUrl || item.mediaUrl || '').trim();
}

/*
 * مصدر الدرس: تاريخ الأرشيف الصوتي هو تاريخ الاستيراد لا تاريخ التسجيل، فمقارنة الترتيب
 * بين مصدرين مختلفين تُنتج ضجيجًا. الترتيب يُقاس داخل المصدر نفسه.
 */
export function sourceOf(item) {
  const id = String((item && item.id) || '');
  if ((item && item.youtubeId) || id.indexOf('youtube:') === 0) return 'youtube';
  if (id.indexOf('release:') === 0 || id.indexOf('archive:') === 0) return 'archive';
  const audio = String((item && item.audioUrl) || '');
  if (audio.indexOf('/api/library/files/') === 0) return 'library';
  if (/^[0-9a-f]{8}-[0-9a-f]{4}-/i.test(id)) return 'lectures';
  return 'other';
}

export function hasMedia(item) {
  return Boolean(mediaKeyOf(item));
}

function entryOf(item) {
  return {
    title: String((item && item.title) || '').trim(),
    number: lessonNumber(item),
    date: String((item && item.date) || '').trim(),
    media: mediaKeyOf(item),
    part: partOf(item && item.title),
    source: sourceOf(item)
  };
}

/* «(جزء 2)» في العنوان: أجزاء المجلس الواحد ليست تكرارًا. */
export function partOf(title) {
  const match = /(?:ال)?جزء\s*[:(\-–]?\s*(\d{1,2})/.exec(toLatinDigits(title));
  return match ? Number(match[1]) : 0;
}

function dateValue(value) {
  const parsed = Date.parse(String(value || ''));
  return Number.isFinite(parsed) ? parsed : Number.POSITIVE_INFINITY;
}

/**
 * auditLessons(lessons, options)
 *   lessons: مصفوفة دروس بالشكل الموحّد (title, number, date, collection/series/section, youtubeId, audioUrl).
 *   options.minNumberDrop: أقل فرق يُعتبر ترقيمًا شاذًا (الافتراضي 5)، حتى لا يُزعجنا ترتيب يوم واحد.
 *   options.maxList: أقصى عدد عناصر في كل قسم من التقرير (الافتراضي 25).
 */
export function auditLessons(lessons, options) {
  const items = (Array.isArray(lessons) ? lessons : []).filter(function (item) {
    return item && String(item.title || '').trim();
  });
  const minNumberDrop = Math.max(1, Number((options && options.minNumberDrop) || 5));
  const maxList = Math.max(1, Number((options && options.maxList) || 25));

  const groups = new Map();
  const missing = { sheikh: 0, duration: 0, media: 0, date: 0 };
  const mediaIndex = new Map();
  let numbered = 0;

  items.forEach(function (item) {
    const key = seriesKeyOf(item);
    const entry = entryOf(item);
    entry.series = key;
    if (!entry.number) {
      // درس بلا رقم لا يدخل فحص الترقيم، لكنه يظهر في التقرير.
    } else {
      numbered += 1;
    }
    if (!String(item.sheikh || '').trim()) missing.sheikh += 1;
    if (!(Number(item.durationSeconds) > 0)) missing.duration += 1;
    if (!entry.media) missing.media += 1;
    if (!entry.date) missing.date += 1;
    if (entry.media) {
      if (!mediaIndex.has(entry.media)) mediaIndex.set(entry.media, []);
      mediaIndex.get(entry.media).push(entry);
    }
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(entry);
  });

  const duplicateNumbers = [];
  const partsNumbers = [];
  const outOfOrder = [];
  const gaps = [];
  const unnumbered = [];

  groups.forEach(function (entries, series) {
    const byNumber = new Map();
    entries.forEach(function (entry) {
      if (!entry.number) { unnumbered.push(entry); return; }
      if (!byNumber.has(entry.number)) byNumber.set(entry.number, []);
      byNumber.get(entry.number).push(entry);
    });

    byNumber.forEach(function (same, number) {
      if (same.length < 2) return;
      const medias = new Set(same.map(function (entry) { return entry.media; }).filter(Boolean));
      const parts = same.map(function (entry) { return entry.part; });
      // أجزاء المجلس: كل نسخة تحمل رقم جزء مختلفًا، فلا هي تكرار ولا خطأ ترقيم.
      const asParts = parts.every(function (part) { return part > 0; }) && new Set(parts).size === parts.length;
      const entry = {
        series,
        number,
        count: same.length,
        sameMedia: medias.size <= 1,
        kind: asParts ? 'parts' : 'duplicate',
        items: same.slice(0, maxList)
      };
      if (asParts) partsNumbers.push(entry);
      else duplicateNumbers.push(entry);
    });

    const numbers = [...byNumber.keys()].sort(function (a, b) { return a - b; });
    if (numbers.length > 1) {
      const present = new Set(numbers);
      const missingNumbers = [];
      for (let value = numbers[0]; value < numbers[numbers.length - 1]; value += 1) {
        if (!present.has(value) && missingNumbers.length < maxList) missingNumbers.push(value);
      }
      if (missingNumbers.length) {
        gaps.push({ series, from: numbers[0], to: numbers[numbers.length - 1], missing: missingNumbers, truncated: missingNumbers.length >= maxList });
      }
    }

    const bySource = new Map();
    entries.filter(function (entry) { return entry.number; }).forEach(function (entry) {
      if (!bySource.has(entry.source)) bySource.set(entry.source, []);
      bySource.get(entry.source).push(entry);
    });
    bySource.forEach(function (sourceEntries, source) {
      // تاريخ الأرشيف الصوتي والمكتبة تاريخ استيراد، لا تاريخ نشر؛ فلا يُقاس عليه ترتيب.
      if (!ORDERED_SOURCES.has(source)) return;
      const ordered = sourceEntries.slice()
        .sort(function (a, b) { return dateValue(a.date) - dateValue(b.date) || a.number - b.number; });
      let highest = null;
      ordered.forEach(function (entry) {
        if (highest && entry.number < highest.number && (highest.number - entry.number) >= minNumberDrop) {
          outOfOrder.push({
            series,
            source,
            number: entry.number,
            title: entry.title,
            date: entry.date,
            afterNumber: highest.number,
            afterDate: highest.date,
            drop: highest.number - entry.number
          });
        }
        if (!highest || entry.number > highest.number) highest = entry;
      });
    });
  });

  const repeatedMedia = [];
  mediaIndex.forEach(function (entries, media) {
    if (entries.length < 2) return;
    repeatedMedia.push({ media, count: entries.length, items: entries.slice(0, maxList) });
  });

  duplicateNumbers.sort(function (a, b) { return b.count - a.count || String(a.series).localeCompare(String(b.series)) || a.number - b.number; });
  outOfOrder.sort(function (a, b) { return b.drop - a.drop; });
  repeatedMedia.sort(function (a, b) { return b.count - a.count; });

  return {
    total: items.length,
    numbered,
    unnumbered: unnumbered.length,
    seriesCount: groups.size,
    duplicateNumbers: duplicateNumbers.slice(0, maxList),
    duplicateNumbersCount: duplicateNumbers.length,
    parts: partsNumbers.slice(0, maxList),
    partsCount: partsNumbers.length,
    outOfOrder: outOfOrder.slice(0, maxList),
    outOfOrderCount: outOfOrder.length,
    gaps: gaps.slice(0, maxList),
    gapsCount: gaps.length,
    repeatedMedia: repeatedMedia.slice(0, maxList),
    repeatedMediaCount: repeatedMedia.length,
    missing,
    unnumberedItems: unnumbered.slice(0, maxList),
    issues: duplicateNumbers.length + outOfOrder.length + repeatedMedia.length
  };
}

export function formatAuditReport(report, meta) {
  const lines = [];
  const header = meta && meta.checkedAt ? 'فحص ترقيم الدروس والتكرار — ' + meta.checkedAt : 'فحص ترقيم الدروس والتكرار';
  lines.push(header);
  lines.push('الدروس: ' + report.total + ' — منها ' + report.numbered + ' برقم و' + report.unnumbered + ' بلا رقم — السلاسل: ' + report.seriesCount);
  lines.push('');
  lines.push('١) أرقام مكررة (محتوى مختلف بنفس الرقم): ' + report.duplicateNumbersCount);
  report.duplicateNumbers.forEach(function (duplicate) {
    lines.push('   • ' + duplicate.series + ' رقم ' + duplicate.number + ' — ' + duplicate.count + ' نسخة' + (duplicate.sameMedia ? ' (نفس الملف)' : ' (ملفات مختلفة)'));
    duplicate.items.forEach(function (item) {
      lines.push('     - ' + item.title + (item.date ? ' — ' + item.date : ''));
    });
  });
  lines.push('   أجزاء لنفس المجلس (متوقعة، ليست خطأً): ' + report.partsCount);
  lines.push('');
  lines.push('٢) ترقيم شاذ (رقم أقل نُشر بعد رقم أعلى): ' + report.outOfOrderCount);
  lines.push('   يقاس على يوتيوب فقط؛ تاريخ الأرشيف الصوتي والمكتبة تاريخ استيراد لا نشر.');
  report.outOfOrder.forEach(function (item) {
    lines.push('   • [' + item.source + '] ' + item.title + ' (رقم ' + item.number + (item.date ? ' — ' + item.date : '') + ') بعد رقم ' + item.afterNumber + (item.afterDate ? ' — ' + item.afterDate : ''));
  });
  lines.push('');
  lines.push('٣) فجوات الترقيم: ' + report.gapsCount);
  report.gaps.forEach(function (gap) {
    lines.push('   • ' + gap.series + ' (' + gap.from + '–' + gap.to + '): ناقص ' + gap.missing.join('، ') + (gap.truncated ? ' …' : ''));
  });
  lines.push('');
  lines.push('٤) نفس ملف الوسائط منشور أكثر من مرة: ' + report.repeatedMediaCount);
  report.repeatedMedia.forEach(function (item) {
    lines.push('   • ' + item.media + ' — ' + item.count + ' مرة');
    item.items.forEach(function (entry) {
      lines.push('     - ' + entry.title);
    });
  });
  lines.push('');
  lines.push('بيانات ناقصة: بلا اسم شيخ ' + report.missing.sheikh + ' — بلا مدة ' + report.missing.duration +
    ' — بلا وسائط ' + report.missing.media + ' — بلا تاريخ ' + report.missing.date);
  lines.push('ملاحظة: هذا تقرير قراءة فقط. لا يُحذف ولا يُعدَّل أي محتوى.');
  return lines.join('\n');
}
