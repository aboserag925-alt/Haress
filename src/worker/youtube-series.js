// Groups the sheikh's YouTube uploads into series from their titles. Pure functions, no I/O.
// A video joins a series only when its title clearly names it; everything else stays ungrouped.
export const SERIES = [
  { id: 'muslim', name: 'قراءة وشرح صحيح مسلم', short: 'صحيح مسلم', test: /صحيح\s+(?:صحيح\s+)?(?:الإمام\s+)?مسلم/ },
  { id: 'bukhari', name: 'قراءة وشرح صحيح البخاري', short: 'صحيح البخاري', test: /صحيح\s+(?:الإمام\s+)?البخاري/ },
  { id: 'qawaid', name: 'قواعد عقائد أهل السنة والجماعة', short: 'قواعد العقائد', test: /قواعد\s+عقائد\s+أهل\s+السنة/ },
  { id: 'wasitiyya', name: 'شرح العقيدة الواسطية', short: 'الواسطية', test: /العقيدة\s+الواسطية/ },
  { id: 'greats', name: 'عظماء الإسلام', short: 'عظماء الإسلام', test: /^\s*عظماء\s+الإسلام/ },
  { id: 'manarat', name: 'منارات المحدثين في علم مصطلح الحديث', short: 'منارات المحدثين', test: /منارات\s+المحدثين|مصطلح\s+الحديث|مصلح\s+الحديث/ },
  { id: 'manahij', name: 'مناهج البيان في أصول التفسير', short: 'مناهج البيان', test: /مناهج\s+البيان/ },
  { id: 'usul', name: 'أصول الفقه (مدارج الاستنباط)', short: 'أصول الفقه', test: /مدارج\s+الاستنباط|شرح\s+أصول\s+الفقه/ },
  { id: 'aisha', name: 'موسوعة علم أم المؤمنين عائشة', short: 'موسوعة عائشة', test: /موسوعة\s+علم\s+أم\s+المؤمنين/ },
  // Refutations, debates and answers to named people and sects. Last, so a teaching series always
  // claims its own episodes first.
  {
    id: 'munazarat',
    name: 'المناظرات والحوارات',
    short: 'مناظرات',
    kind: 'debate',
    test: /مناظر|محاور[ةه]|حوار|الرد\s+على|رد\s+على|ردود|نقد|تعليق(?:ي)?\s+على|طعن|تفنيد|شبهات|يجيب|أدعو|مواجه|بيان\s+حول|كشف\s+البدع|تحذير/
  }
];

// Arabic diacritics and tatweel are removed so «مَنَاهِجُ البَيَان» matches «مناهج البيان».
export function normalizeTitle(title) {
  return String(title || '').replace(/[\u064B-\u065F\u0670\u0640]/g, '').replace(/[《》«»()（）\[\]]/g, ' ').replace(/\s+/g, ' ').trim();
}

export function seriesOf(title) {
  const t = normalizeTitle(title);
  for (const s of SERIES) if (s.test.test(t)) return s.id;
  return '';
}

// Episode number: the last standalone number of 1-3 digits that is not part of a hashtag.
export function episodeOf(title) {
  const t = normalizeTitle(title).replace(/#\S+/g, ' ');
  const m = t.match(/(\d{1,3})(?!\d)(?!.*\d)/);
  return m ? Number(m[1]) : null;
}

export function groupArchive(items) {
  const out = (Array.isArray(items) ? items : []).map((item) => {
    const series = seriesOf(item.title);
    return { ...item, series, episode: series ? episodeOf(item.title) : null };
  });
  const counts = new Map();
  for (const item of out) if (item.series) counts.set(item.series, (counts.get(item.series) || 0) + 1);
  const series = SERIES.filter((s) => counts.has(s.id)).map((s) => ({ id: s.id, name: s.name, short: s.short || s.name, kind: s.kind || 'series', count: counts.get(s.id) }));
  return { items: out, series };
}
