'use strict';

/**
 * موقع أرشيف د/ حازم طه إسماعيل — نسخة إنتاج (نسخة واحدة لكل حلقة).
 *
 * المسارات على أي مضيف:
 *   /hazem/                     الغلاف (الأرشيف كامل + بحث فوري + تصفية)
 *   /hazem/lesson/<id>          صفحة الحلقة
 *   /hazem/series/<slug>        صفحة السلسلة
 *   /hazem/about                عن الشيخ (مكان النبذة جاهز)
 *   /hazem/sitemap.xml          خريطة الموقع لكل الحلقات
 *   /hazem/robots.txt           سماح بالفهرسة
 *
 * وعلى المضيف المخصص (HAZEM_HOSTS) تُخدم نفس الصفحات من الجذر: / و /lesson/<id> … إلخ،
 * حتى يصبح نشر الدومين خطوة واحدة بلا أي تغيير في الكود.
 *
 * لا هوية «حارس» هنا: لا شعار أخضر، ولا صورة أو اسم أي شيخ آخر.
 */

export const HAZEM_BASE = '/hazem';
const DATA_ASSET = '/hazem/archive.json';
const SITE_ASSET = '/hazem/site.json';
const PORTRAIT_ASSET = '/hazem/portrait.jpg';
const ICON_ASSET = '/hazem/icon-192.png';
const LESSON_RE = /^\/lesson\/(\d{1,9})\/?$/;
const SERIES_RE = /^\/series\/([a-z0-9-]{2,40})\/?$/;
const STATIC_ASSETS = new Set(['/styles.css', '/fonts.css', '/portrait.jpg', '/icon-192.png', '/favicon.png', '/archive.json']);

// أول قاعدة مطابقة (على العنوان المطبَّع) تحدّد سلسلة الحلقة. الترتيب مقصود:
// «صيد القلم» قبل «نقد كتب»، و«النبي في عيون الشيعة» قبل «نقد كتب» لتداخل العناوين.
const SERIES_RULES = [
  { slug: 'dardsh', name: 'دردش مباشر', match: ['دردش'] },
  { slug: 'taqiyya-wal-bunduqiyya', name: 'التقية والبندقية', match: ['التقيه والبندقيه', 'برنامج التقيه'] },
  { slug: 'tashayyu-taht-al-mijhar', name: 'التشيع تحت المجهر', match: ['التشيع تحت المجهر'] },
  { slug: 'sayd-al-qalam', name: 'صيد القلم', match: ['صيد القلم'] },
  { slug: 'nabi-fi-uyun', name: 'النبي في عيون الشيعة', match: ['النبي في عيون'] },
  { slug: 'qala-shia', name: 'قال الشيعة', match: ['قال الشيعه'] },
  { slug: 'sardab', name: 'السرداب — حوارات', match: ['السرداب', 'محمد بساط'] },
  { slug: 'naqd-kutub', name: 'نقد كتب', match: ['نقد كتاب'] }
];

const MONTHS = ['يناير', 'فبراير', 'مارس', 'أبريل', 'مايو', 'يونيو', 'يوليو', 'أغسطس', 'سبتمبر', 'أكتوبر', 'نوفمبر', 'ديسمبر'];

function esc(value) {
  return String(value == null ? '' : value)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

// تطبيع العنوان للبحث: نفس الدالة في المتصفح (مكتوبة في السكربت المضمّن بنفس الحروف).
function normAr(value) {
  return String(value || '')
    .replace(/[\u064B-\u0652\u0670\u0640]/g, '')
    .replace(/[أإآٱ]/g, 'ا').replace(/ى/g, 'ي').replace(/ؤ/g, 'و').replace(/ئ/g, 'ي').replace(/ة/g, 'ه')
    .replace(/[^\u0621-\u064Aa-zA-Z0-9 ]/g, ' ')
    .replace(/\s+/g, ' ').trim().toLowerCase();
}

function arDate(iso) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(iso || ''));
  if (!m) return String(iso || '');
  return Number(m[3]) + ' ' + (MONTHS[Number(m[2]) - 1] || '') + ' ' + m[1];
}

export function hazemBase(hostname, env) {
  const raw = env && env.HAZEM_HOSTS;
  if (!raw) return HAZEM_BASE;
  const hosts = String(raw).split(',').map((h) => h.trim().toLowerCase()).filter(Boolean);
  if (!hosts.length) return HAZEM_BASE;
  const host = String(hostname || '').toLowerCase();
  if (hosts.includes('*')) return '';
  return hosts.includes(host) ? '' : HAZEM_BASE;
}

async function readAsset(env, origin, path) {
  const assets = env && env.ASSETS;
  if (!assets || typeof assets.fetch !== 'function') return null;
  try {
    const response = await assets.fetch(new Request(new URL(path, origin).href));
    return response && response.ok ? response : null;
  } catch { return null; }
}

async function loadSite(env, origin) {
  const [dataRes, siteRes] = await Promise.all([
    readAsset(env, origin, DATA_ASSET),
    readAsset(env, origin, SITE_ASSET)
  ]);
  if (!dataRes) return null;
  let data = null;
  try { data = await dataRes.json(); } catch { return null; }
  if (!data || !Array.isArray(data.videos)) return null;
  let site = {};
  if (siteRes) { try { site = (await siteRes.json()) || {}; } catch { site = {}; } }
  return { videos: data.videos, site };
}

function seriesFor(normalizedTitle) {
  for (const rule of SERIES_RULES) {
    if (rule.match.some((phrase) => normalizedTitle.includes(phrase))) return rule;
  }
  return null;
}

function buildModel(videos) {
  const items = videos.map((video) => {
    const titleNorm = normAr(video.t);
    const series = seriesFor(titleNorm);
    return {
      id: Number(video.id),
      t: String(video.t || ''),
      d: String(video.d || ''),
      year: String(video.d || '').slice(0, 4),
      img: String(video.img || video.th || ''),
      th: String(video.th || ''),
      yt: video.yt ? String(video.yt) : '',
      src: String(video.src || ''),
      views: Number(video.v || 0),
      titleNorm,
      series
    };
  });
  items.sort((a, b) => (a.d === b.d ? b.id - a.id : (a.d < b.d ? 1 : -1)));
  const byId = new Map(items.map((item) => [item.id, item]));
  const years = [...new Set(items.map((item) => item.year).filter(Boolean))].sort().reverse();
  const seriesList = SERIES_RULES.map((rule) => {
    const list = items.filter((item) => item.series && item.series.slug === rule.slug);
    return { ...rule, count: list.length, items: list };
  }).filter((entry) => entry.count > 0);
  return { items, byId, years, seriesList };
}

/* ============================ الهيكل العام ============================ */

function pageHead({ site, base, origin, title, description, canonical, image, imageAlt, type, jsonLd, extraHead, noindex }) {
  const siteName = site.siteName || 'أرشيف د/ حازم طه إسماعيل';
  const img = image || (origin + base + '/portrait.jpg');
  return '<!doctype html><html lang="ar" dir="rtl"><head>' +
    '<meta charset="utf-8">' +
    '<meta name="viewport" content="width=device-width,initial-scale=1">' +
    '<title>' + esc(title) + '</title>' +
    '<meta name="description" content="' + esc(description) + '">' +
    '<link rel="canonical" href="' + esc(canonical) + '">' +
    '<meta name="robots" content="' + (noindex ? 'noindex,follow' : 'index,follow,max-image-preview:large,max-snippet:-1') + '">' +
    '<meta name="theme-color" content="#F7F8FA">' +
    '<link rel="icon" href="' + base + '/icon-192.png" type="image/png">' +
    '<link rel="apple-touch-icon" href="' + base + '/icon-192.png">' +
    '<link rel="stylesheet" href="' + base + '/fonts.css">' +
    '<link rel="stylesheet" href="' + base + '/styles.css">' +
    '<meta property="og:type" content="' + esc(type || 'website') + '">' +
    '<meta property="og:site_name" content="' + esc(siteName) + '">' +
    '<meta property="og:locale" content="ar_AR">' +
    '<meta property="og:title" content="' + esc(title) + '">' +
    '<meta property="og:description" content="' + esc(description) + '">' +
    '<meta property="og:url" content="' + esc(canonical) + '">' +
    '<meta property="og:image" content="' + esc(img) + '">' +
    '<meta property="og:image:secure_url" content="' + esc(img) + '">' +
    '<meta property="og:image:alt" content="' + esc(imageAlt || site.name || siteName) + '">' +
    (image && /daliel\.net/.test(img) ? '<meta property="og:image:width" content="1024"><meta property="og:image:height" content="576">' : '<meta property="og:image:width" content="512"><meta property="og:image:height" content="512">') +
    '<meta name="twitter:card" content="summary_large_image">' +
    '<meta name="twitter:title" content="' + esc(title) + '">' +
    '<meta name="twitter:description" content="' + esc(description) + '">' +
    '<meta name="twitter:image" content="' + esc(img) + '">' +
    (jsonLd ? '<script type="application/ld+json">' + JSON.stringify(jsonLd) + '</script>' : '') +
    (extraHead || '') +
    '</head><body>' +
    '<a class="skip" href="#main">تجاوز إلى المحتوى</a>';
}

function topbar(site, base, active) {
  const link = (href, label, key) =>
    '<a href="' + href + '"' + (active === key ? ' aria-current="page"' : '') + '>' + label + '</a>';
  return '<header class="topbar"><div class="wrap">' +
    '<a class="brand" href="' + base + '/">' +
    '<span class="avatar" aria-hidden="true">' +
    '<img src="' + base + '/portrait.jpg" alt="" width="44" height="44" decoding="async" onerror="this.remove()">' +
    '<span class="mono">ح</span>' +
    '</span>' +
    '<span><b>' + esc(site.name || 'د/ حازم طه إسماعيل') + '</b><small>' + esc(site.tagline || 'أرشيف الحلقات والدروس') + '</small></span>' +
    '</a>' +
    '<nav class="nav" aria-label="التنقل">' +
    link(base + '/#archive', 'الأرشيف', 'archive') +
    link(base + '/#series', 'السلاسل', 'series') +
    link(base + '/about', 'عن الشيخ', 'about') +
    '</nav>' +
    '</div></header>';
}

function pageFoot(site, base, origin) {
  const sourceUrl = (site.source && site.source.url) || '';
  const sourceName = (site.source && site.source.name) || '';
  return '<footer><div class="wrap">' +
    '<p>المصدر الأصلي للحلقات: ' + (sourceUrl ? '<a href="' + esc(sourceUrl) + '" rel="noopener nofollow" target="_blank">' + esc(sourceName) + '</a>' : esc(sourceName)) +
    (site.youtube ? ' · وقناته على <a href="' + esc(site.youtube) + '" rel="noopener" target="_blank">يوتيوب</a>' : '') + '</p>' +
    '<p class="fine">الفيديوهات تُعرض من مصادرها الأصلية ولا تُعاد استضافتها. الحقوق محفوظة لأصحابها.</p>' +
    '<p class="fine"><a href="' + base + '/about">عن الشيخ</a> · <a href="' + base + '/sitemap.xml">خريطة الموقع</a></p>' +
    '</div></footer>' +
    '</body></html>';
}

/* ============================ المكوّنات ============================ */

function card(item, base) {
  const series = item.series ? '<span class="s">' + esc(item.series.name) + '</span>' : '';
  return '<li class="card" data-t="' + esc(item.titleNorm) + '" data-y="' + esc(item.year) + '" data-s="' + esc(item.series ? item.series.slug : '') + '">' +
    '<a href="' + base + '/lesson/' + item.id + '">' +
    '<span class="thumb">' +
    '<img src="' + esc(item.img) + '" alt="" loading="lazy" decoding="async" width="1024" height="576" onerror="this.style.visibility=\'hidden\'">' +
    '<span class="play" aria-hidden="true"></span>' +
    '</span>' +
    '<span class="body"><span class="title">' + esc(item.t) + '</span>' +
    '<span class="meta"><span>' + esc(arDate(item.d)) + '</span>' + series + '</span></span>' +
    '</a></li>';
}

function grid(items, base) {
  return '<ul class="grid" id="grid">' + items.map((item) => card(item, base)).join('') + '</ul>' +
    '<p class="empty" id="empty" hidden>لا توجد حلقات مطابقة لهذا البحث.</p>';
}

const FILTER_SCRIPT = `
(function(){
  var grid = document.getElementById('grid');
  if (!grid) return;
  var cards = [].slice.call(grid.querySelectorAll('.card'));
  var input = document.getElementById('q');
  var count = document.getElementById('count');
  var empty = document.getElementById('empty');
  var state = { year: 'all', series: 'all', query: '' };
  function norm(value){
    return String(value || '')
      .replace(/[\\u064B-\\u0652\\u0670\\u0640]/g, '')
      .replace(/[\\u0623\\u0625\\u0622\\u0671]/g, '\\u0627').replace(/\\u0649/g, '\\u064A')
      .replace(/\\u0624/g, '\\u0648').replace(/\\u0626/g, '\\u064A').replace(/\\u0629/g, '\\u0647')
      .replace(/[^\\u0621-\\u064Aa-zA-Z0-9 ]/g, ' ')
      .replace(/\\s+/g, ' ').trim().toLowerCase();
  }
  function apply(){
    var terms = state.query ? state.query.split(' ').filter(Boolean) : [];
    var shown = 0;
    for (var i = 0; i < cards.length; i++) {
      var card = cards[i];
      var ok = (state.year === 'all' || card.dataset.y === state.year) &&
               (state.series === 'all' || card.dataset.s === state.series);
      if (ok && terms.length) {
        var hay = card.dataset.t || '';
        for (var j = 0; j < terms.length; j++) { if (hay.indexOf(terms[j]) === -1) { ok = false; break; } }
      }
      card.hidden = !ok;
      if (ok) shown++;
    }
    if (count) count.textContent = shown ? ('يعرض ' + shown + ' من ' + cards.length + ' حلقة') : 'لا نتائج';
    if (empty) empty.hidden = shown !== 0;
  }
  if (input) {
    input.addEventListener('input', function(){ state.query = norm(input.value); apply(); });
  }
  var chips = document.querySelectorAll('.chip[data-kind]');
  for (var k = 0; k < chips.length; k++) {
    chips[k].addEventListener('click', function(event){
      var chip = event.currentTarget;
      var kind = chip.dataset.kind;
      state[kind] = chip.dataset.value;
      var group = document.querySelectorAll('.chip[data-kind="' + kind + '"]');
      for (var g = 0; g < group.length; g++) group[g].setAttribute('aria-pressed', String(group[g] === chip));
      apply();
    });
  }
  var params = new URLSearchParams(location.search);
  var initial = params.get('q');
  if (initial && input) { input.value = initial; state.query = norm(initial); apply(); }
})();
`;

function chipsRow(kind, label, entries, activeValue) {
  return '<div class="row"><span class="label">' + esc(label) + '</span>' +
    entries.map((entry) =>
      '<button type="button" class="chip" data-kind="' + kind + '" data-value="' + esc(entry.value) + '" aria-pressed="' +
      (entry.value === activeValue ? 'true' : 'false') + '">' + esc(entry.label) + '</button>').join('') +
    '</div>';
}

function bioBlock(site, base) {
  const bio = site.bio || {};
  const paragraphs = Array.isArray(bio.intro) ? bio.intro.filter(Boolean) : [];
  if (paragraphs.length) {
    return '<section class="bio" aria-labelledby="bio-title"><h2 id="bio-title">نبذة عنه</h2>' +
      paragraphs.map((p) => '<p>' + esc(p) + '</p>').join('') +
      '<p><a href="' + base + '/about">المزيد عنه</a></p></section>';
  }
  // لا نُظهر صندوقًا فارغًا على الصفحة المنشورة؛ المكان الجاهز للنص يظهر في «عن الشيخ».
  return '';
}

/* ============================ الصفحات ============================ */

function homePage({ site, model, base, origin }) {
  const name = site.name || 'د/ حازم طه إسماعيل';
  const siteName = site.siteName || 'أرشيف د/ حازم طه إسماعيل';
  const description = (site.lede || '').slice(0, 300) ||
    ('أرشيف حلقات ' + name + ': ' + model.items.length + ' حلقة مع بحث فوري وتصفية بالسنة وسلاسل مرتبة.');
  const canonical = origin + base + '/';
  const years = model.years.map((year) => ({
    value: year,
    label: year,
    count: model.items.filter((item) => item.year === year).length
  }));
  const seriesChips = model.seriesList.map((entry) => ({ value: entry.slug, label: entry.name + ' (' + entry.count + ')', count: entry.count }));
  const jsonLd = {
    '@context': 'https://schema.org',
    '@graph': [
      {
        '@type': 'WebSite',
        '@id': canonical + '#website',
        url: canonical,
        name: siteName,
        inLanguage: 'ar',
        publisher: { '@id': canonical + '#person' },
        potentialAction: {
          '@type': 'SearchAction',
          target: { '@type': 'EntryPoint', urlTemplate: canonical + '?q={search_term_string}' },
          'query-input': 'required name=search_term_string'
        }
      },
      {
        '@type': 'Person',
        '@id': canonical + '#person',
        name,
        url: canonical,
        image: origin + base + '/portrait.jpg',
        sameAs: site.youtube ? [site.youtube] : undefined
      },
      {
        '@type': 'CollectionPage',
        '@id': canonical + '#archive',
        name: siteName,
        description,
        isPartOf: { '@id': canonical + '#website' },
        about: { '@id': canonical + '#person' },
        numberOfItems: model.items.length
      }
    ]
  };
  const seriesSection = model.seriesList.length
    ? '<section id="series" aria-labelledby="series-title">' +
      '<h2 id="series-title" style="font-family:\'Noto Naskh Arabic\',serif;color:#00296B;font-size:clamp(20px,3vw,26px);margin:34px 0 0">السلاسل</h2>' +
      '<ul class="series-grid">' +
      model.seriesList.map((entry) =>
        '<li><a class="series-card" href="' + base + '/series/' + entry.slug + '"><b>' + esc(entry.name) + '</b>' +
        '<span>' + entry.count + ' حلقة</span></a></li>').join('') +
      '</ul></section>'
    : '';
  const body =
    topbar(site, base, 'archive') +
    '<main id="main"><div class="wrap">' +
    '<section class="hero">' +
    '<p class="eyebrow">' + esc(site.tagline || 'أرشيف الحلقات والدروس') + '</p>' +
    '<h1>' + esc(name) + '</h1>' +
    '<p class="lede">' + esc(site.lede || '') + '</p>' +
    '<ul class="stats">' +
    '<li><b>' + model.items.length + '</b><span>حلقة في الأرشيف</span></li>' +
    '<li><b>' + model.years.length + '</b><span>سنوات</span></li>' +
    '<li><b>' + model.seriesList.length + '</b><span>سلسلة مرتبة</span></li>' +
    '</ul>' +
    bioBlock(site, base) +
    '</section>' +
    seriesSection +
    '<section id="archive" aria-labelledby="archive-title">' +
    '<h2 id="archive-title" style="font-family:\'Noto Naskh Arabic\',serif;color:#00296B;font-size:clamp(20px,3vw,26px);margin:34px 0 0">الأرشيف الكامل</h2>' +
    '<div class="toolbar">' +
    '<div class="search">' +
    '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="11" cy="11" r="7" fill="none" stroke="currentColor" stroke-width="2"/><path d="M16.5 16.5 21 21" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>' +
    '<input id="q" type="search" inputmode="search" placeholder="ابحث في عناوين الحلقات…" autocomplete="off" aria-label="بحث في عناوين الحلقات">' +
    '</div>' +
    '<div class="filters">' +
    chipsRow('year', 'السنة', [{ value: 'all', label: 'الكل' }, ...years], 'all') +
    (seriesChips.length ? chipsRow('series', 'السلسلة', [{ value: 'all', label: 'الكل' }, ...seriesChips], 'all') : '') +
    '</div></div>' +
    '<p class="count" id="count" role="status" aria-live="polite">' + model.items.length + ' حلقة</p>' +
    grid(model.items, base) +
    '</section>' +
    '</div></main>' +
    '<script>' + FILTER_SCRIPT + '</script>' +
    pageFoot(site, base, origin);
  return pageHead({
    site, base, origin, noindex: base !== '',
    title: siteName + ' — ' + (site.tagline || 'أرشيف الحلقات'),
    description,
    canonical,
    image: origin + base + '/portrait.jpg',
    imageAlt: name,
    type: 'website',
    jsonLd
  }) + body;
}

function lessonDescription(site, item) {
  const name = site.name || 'د/ حازم طه إسماعيل';
  const date = arDate(item.d);
  const series = item.series ? ' من سلسلة «' + item.series.name + '»' : '';
  return 'حلقة «' + item.t + '»' + series + ' — من أرشيف ' + name + (date ? '، نُشرت في ' + date : '') + '.';
}

function lessonPage({ site, model, item, base, origin }) {
  const name = site.name || 'د/ حازم طه إسماعيل';
  const canonical = origin + base + '/lesson/' + item.id;
  const description = lessonDescription(site, item);
  const player = item.yt
    ? '<iframe class="player" src="https://www.youtube-nocookie.com/embed/' + esc(item.yt) + '?rel=0" title="' + esc(item.t) +
      '" loading="lazy" allow="accelerometer; encrypted-media; gyroscope; picture-in-picture; fullscreen" allowfullscreen></iframe>'
    : '<video class="player" controls preload="metadata" poster="' + esc(item.img) + '" src="' + esc(item.src) + '"></video>';
  const siblings = item.series
    ? model.items.filter((other) => other.series && other.series.slug === item.series.slug && other.id !== item.id).slice(0, 4)
    : [];
  const taken = new Set([item.id, ...siblings.map((other) => other.id)]);
  const recent = model.items.filter((other) => !taken.has(other.id)).slice(0, 4);
  // سلسلة قصيرة لا تملأ صفًا، فنجمعها مع أحدث الحلقات تحت عنوان واحد
  const relatedHtml = siblings.length >= 3
    ? '<section class="related"><h2>من نفس السلسلة</h2>' + grid(siblings, base) + '</section>' +
      (recent.length ? '<section class="related"><h2>أحدث الحلقات</h2>' + grid(recent, base) + '</section>' : '')
    : (() => {
        const list = siblings.concat(recent).slice(0, 8);
        return list.length ? '<section class="related"><h2>حلقات أخرى</h2>' + grid(list, base) + '</section>' : '';
      })();
  const jsonLd = {
    '@context': 'https://schema.org',
    '@graph': [
      {
        '@type': 'VideoObject',
        name: item.t,
        description,
        thumbnailUrl: [item.img],
        uploadDate: item.d,
        url: canonical,
        inLanguage: 'ar',
        ...(item.yt ? { embedUrl: 'https://www.youtube-nocookie.com/embed/' + item.yt } : {}),
        ...(item.src ? { contentUrl: item.src } : {}),
        publisher: { '@type': 'Person', name, url: origin + base + '/' },
        ...(item.series ? { isPartOf: { '@type': 'CreativeWorkSeries', name: item.series.name, url: origin + base + '/series/' + item.series.slug } } : {})
      },
      {
        '@type': 'BreadcrumbList',
        itemListElement: [
          { '@type': 'ListItem', position: 1, name: 'الأرشيف', item: origin + base + '/' },
          ...(item.series ? [{ '@type': 'ListItem', position: 2, name: item.series.name, item: origin + base + '/series/' + item.series.slug }] : []),
          { '@type': 'ListItem', position: item.series ? 3 : 2, name: item.t, item: canonical }
        ]
      }
    ]
  };
  const body =
    topbar(site, base, 'archive') +
    '<main id="main"><div class="wrap">' +
    '<nav class="crumb" aria-label="مسار التصفح"><a href="' + base + '/">الأرشيف</a><span>/</span>' +
    (item.series ? '<a href="' + base + '/series/' + item.series.slug + '">' + esc(item.series.name) + '</a><span>/</span>' : '') +
    '<span>الحلقة</span></nav>' +
    '<article class="lesson">' +
    player +
    '<h1>' + esc(item.t) + '</h1>' +
    '<p class="meta"><span>' + esc(arDate(item.d)) + '</span>' +
    (item.series ? '<a class="tag" href="' + base + '/series/' + item.series.slug + '">' + esc(item.series.name) + '</a>' : '') +
    '</p>' +
    '<p class="desc">' + esc(description) + '</p>' +
    '<div class="actions">' +
    (item.src ? '<a class="btn" href="' + esc(item.src) + '" target="_blank" rel="noopener nofollow">المصدر الأصلي</a>' : '') +
    '<a class="btn ghost" href="' + base + '/">كل الحلقات</a>' +
    '</div>' +
    '<p class="note">الفيديو يُعرض من مصدره الأصلي، والحقوق محفوظة لصاحبه. هذه الصفحة جزء من أرشيف ' + esc(name) + '.</p>' +
    (relatedHtml) +
    '</article></div></main>' +
    pageFoot(site, base, origin);
  return pageHead({
    site, base, origin, noindex: base !== '',
    title: item.t + ' — ' + name,
    description,
    canonical,
    image: item.img,
    imageAlt: item.t,
    type: 'video.other',
    jsonLd
  }) + body;
}

function seriesPage({ site, model, entry, base, origin }) {
  const name = site.name || 'د/ حازم طه إسماعيل';
  const canonical = origin + base + '/series/' + entry.slug;
  const years = [...new Set(entry.items.map((item) => item.year).filter(Boolean))].sort();
  const span = years.length > 1 ? ' بين ' + years[0] + ' و' + years[years.length - 1] : (years.length === 1 ? ' في ' + years[0] : '');
  const description = 'سلسلة «' + entry.name + '» من أرشيف ' + name + ': ' + entry.count + ' حلقة' + span + '.';
  const jsonLd = {
    '@context': 'https://schema.org',
    '@type': 'CollectionPage',
    name: 'سلسلة ' + entry.name,
    description,
    url: canonical,
    inLanguage: 'ar',
    isPartOf: { '@type': 'WebSite', name: site.siteName || name, url: origin + base + '/' },
    mainEntity: {
      '@type': 'ItemList',
      numberOfItems: entry.count,
      itemListElement: entry.items.slice(0, 100).map((item, index) => ({
        '@type': 'ListItem', position: index + 1, url: origin + base + '/lesson/' + item.id, name: item.t
      }))
    }
  };
  const body =
    topbar(site, base, 'series') +
    '<main id="main"><div class="wrap">' +
    '<nav class="crumb" aria-label="مسار التصفح"><a href="' + base + '/">الأرشيف</a><span>/</span><span>السلاسل</span></nav>' +
    '<section class="hero" style="padding-top:18px">' +
    '<p class="eyebrow">سلسلة</p>' +
    '<h1>' + esc(entry.name) + '</h1>' +
    '<p class="lede">' + esc(description) + '</p>' +
    '</section>' +
    grid(entry.items, base) +
    '</div></main>' +
    pageFoot(site, base, origin);
  return pageHead({
    site, base, origin, noindex: base !== '',
    title: 'سلسلة ' + entry.name + ' — ' + name,
    description,
    canonical,
    image: entry.items[0] ? entry.items[0].img : '',
    imageAlt: entry.name,
    type: 'website',
    jsonLd
  }) + body;
}

function aboutPage({ site, model, base, origin }) {
  const name = site.name || 'د/ حازم طه إسماعيل';
  const bio = site.bio || {};
  const sections = [
    ['نبذة عنه', 'intro'],
    ['مشايخه', 'teachers'],
    ['مؤلفاته', 'works'],
    ['أنشطته الدعوية', 'activities']
  ];
  const canonical = origin + base + '/about';
  const description = 'صفحة التعريف بـ' + name + ': نبذة عنه ومشايخه ومؤلفاته وأنشطته، ضمن أرشيف حلقاته.';
  const jsonLd = {
    '@context': 'https://schema.org',
    '@type': 'ProfilePage',
    url: canonical,
    inLanguage: 'ar',
    mainEntity: {
      '@type': 'Person',
      name,
      image: origin + base + '/portrait.jpg',
      url: canonical,
      ...(site.youtube ? { sameAs: [site.youtube] } : {})
    }
  };
  const body =
    topbar(site, base, 'about') +
    '<main id="main"><div class="wrap about">' +
    '<div class="about-head">' +
    '<span class="avatar" aria-hidden="true"><img src="' + base + '/portrait.jpg" alt="" width="96" height="96" onerror="this.remove()"></span>' +
    '<div><h1>' + esc(name) + '</h1><p>' + esc(site.tagline || '') + '</p>' +
    '<p class="about-cta"><a class="btn ghost" href="' + base + '/">تصفح الأرشيف (' + model.items.length + ' حلقة)</a></p></div>' +
    '</div>' +
    (() => {
      const filled = sections
        .map(([title, key]) => [title, (Array.isArray(bio[key]) ? bio[key] : []).filter(Boolean)])
        .filter(([, list]) => list.length);
      if (!filled.length) {
        return '<section><h2>سيرة الشيخ</h2>' +
          '<p>مكان مخصص لسيرة الشيخ بقلمه: نبذة عنه، ومشايخه، ومؤلفاته، وأنشطته الدعوية، تُضاف كما تصل من فضيلته.</p></section>';
      }
      return filled.map(([title, list]) =>
        '<section><h2>' + esc(title) + '</h2>' + list.map((p) => '<p>' + esc(p) + '</p>').join('') + '</section>').join('');
    })() +
    (site.youtube ? '<section><h2>حسابه على يوتيوب</h2><p><a href="' + esc(site.youtube) + '" rel="noopener" target="_blank">' + esc(site.youtube) + '</a></p></section>' : '') +
    '</div></main>' +
    pageFoot(site, base, origin);
  return pageHead({
    site, base, origin, noindex: base !== '',
    title: 'عن الشيخ ' + name,
    description,
    canonical,
    image: origin + base + '/portrait.jpg',
    imageAlt: name,
    type: 'profile',
    jsonLd
  }) + body;
}

function notFoundPage({ site, base, origin }) {
  const name = site.name || 'د/ حازم طه إسماعيل';
  const body =
    topbar(site, base, 'archive') +
    '<main id="main"><div class="wrap">' +
    '<section class="hero"><p class="eyebrow">404</p><h1>الصفحة غير موجودة</h1>' +
    '<p class="lede">هذا الرابط لا يطابق حلقة في أرشيف ' + esc(name) + '.</p>' +
    '<div class="actions" style="margin-top:20px"><a class="btn" href="' + base + '/">الأرشيف الكامل</a></div></section>' +
    '</div></main>' +
    pageFoot(site, base, origin);
  return pageHead({
    site, base, origin, noindex: true,
    title: 'الصفحة غير موجودة — ' + name,
    description: 'الصفحة غير موجودة.',
    canonical: origin + base + '/',
    type: 'website'
  }) + body;
}

function sitemapXml({ model, base, origin }) {
  const url = (path, lastmod, priority) =>
    '<url><loc>' + esc(origin + base + path) + '</loc>' +
    (lastmod ? '<lastmod>' + esc(lastmod) + '</lastmod>' : '') +
    (priority ? '<priority>' + priority + '</priority>' : '') + '</url>';
  const newest = model.items.reduce((max, item) => (item.d > max ? item.d : max), '');
  return '<?xml version="1.0" encoding="UTF-8"?>' +
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">' +
    url('/', newest, '1.0') +
    url('/about', '', '0.5') +
    model.seriesList.map((entry) => url('/series/' + entry.slug, '', '0.6')).join('') +
    model.items.map((item) => url('/lesson/' + item.id, item.d, '0.7')).join('') +
    '</urlset>';
}

function robotsTxt({ base, origin }) {
  return 'User-agent: *\nAllow: /\n\n' +
    'User-agent: GPTBot\nAllow: /\n\n' +
    'Sitemap: ' + origin + base + '/sitemap.xml\n';
}

/* ============================ التوجيه ============================ */

export async function hazemRoute(request, env, securityHeaders) {
  if (!['GET', 'HEAD'].includes(request.method)) return null;
  const url = new URL(request.url);
  const base = hazemBase(url.hostname, env);
  let path = url.pathname;

  if (base === '') {
    // المضيف المخصص: الجذر والمسارات العامة تخص الأرشيف، وما عداها يكمل للموقع الأساسي.
    const known = path === '/' || path === '/index.html' || path === '/about' || path === '/about/' ||
      path === '/sitemap.xml' || path === '/robots.txt' || LESSON_RE.test(path) || SERIES_RE.test(path) ||
      STATIC_ASSETS.has(path) || path === '/favicon.ico' || path.startsWith('/fonts/');
    if (!known) return null;
    if (path === '/index.html') path = '/';
  } else {
    if (path === base) { path = '/'; }
    else if (path.startsWith(base + '/')) { path = path.slice(base.length); }
    else return null;
  }

  const headers = {
    ...(securityHeaders || {}),
    'Cache-Control': 'public, max-age=300, stale-while-revalidate=86400'
  };
  const html = {
    ...headers,
    'Content-Type': 'text/html; charset=utf-8',
    'X-Robots-Tag': base === '' ? 'index, follow, max-image-preview:large' : 'noindex, follow'
  };

  // أصول ثابتة تُخدم من مجلد الأرشيف نفسه (تعمل على الجذر أيضًا).
  if (STATIC_ASSETS.has(path) || path === '/favicon.ico' || path.startsWith('/fonts/')) {
    const assetPath = path === '/favicon.ico' ? '/hazem/favicon.png' : '/hazem' + path;
    const asset = await readAsset(env, url.origin, assetPath);
    if (!asset) return new Response('Not found', { status: 404, headers: { ...headers, 'Content-Type': 'text/plain; charset=utf-8' } });
    const responseHeaders = new Headers(asset.headers);
    for (const [key, value] of Object.entries(securityHeaders || {})) responseHeaders.set(key, value);
    responseHeaders.set('Cache-Control', 'public, max-age=2592000, stale-while-revalidate=86400');
    return new Response(request.method === 'HEAD' ? null : asset.body, { status: 200, headers: responseHeaders });
  }

  const loaded = await loadSite(env, url.origin);
  if (!loaded) {
    return new Response('Archive unavailable', {
      status: 503,
      headers: { ...headers, 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' }
    });
  }
  const model = buildModel(loaded.videos);
  const site = loaded.site || {};
  const ctx = { site, model, base, origin: url.origin };

  if (path === '/sitemap.xml') {
    return new Response(request.method === 'HEAD' ? null : sitemapXml(ctx), {
      status: 200,
      headers: { ...headers, 'Content-Type': 'application/xml; charset=utf-8', 'Cache-Control': 'public, max-age=3600' }
    });
  }
  if (path === '/robots.txt') {
    return new Response(request.method === 'HEAD' ? null : robotsTxt(ctx), {
      status: 200,
      headers: { ...headers, 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'public, max-age=3600' }
    });
  }
  if (path === '/' || path === '') {
    return new Response(request.method === 'HEAD' ? null : homePage(ctx), { status: 200, headers: html });
  }
  if (path === '/about' || path === '/about/') {
    return new Response(request.method === 'HEAD' ? null : aboutPage(ctx), { status: 200, headers: html });
  }
  const lessonMatch = LESSON_RE.exec(path);
  if (lessonMatch) {
    const item = model.byId.get(Number(lessonMatch[1]));
    if (!item) {
      return new Response(request.method === 'HEAD' ? null : notFoundPage(ctx), { status: 404, headers: { ...html, 'Cache-Control': 'no-store' } });
    }
    return new Response(request.method === 'HEAD' ? null : lessonPage({ ...ctx, item }), { status: 200, headers: html });
  }
  const seriesMatch = SERIES_RE.exec(path);
  if (seriesMatch) {
    const entry = model.seriesList.find((candidate) => candidate.slug === seriesMatch[1]);
    if (!entry) {
      return new Response(request.method === 'HEAD' ? null : notFoundPage(ctx), { status: 404, headers: { ...html, 'Cache-Control': 'no-store' } });
    }
    return new Response(request.method === 'HEAD' ? null : seriesPage({ ...ctx, entry }), { status: 200, headers: html });
  }
  return new Response(request.method === 'HEAD' ? null : notFoundPage(ctx), { status: 404, headers: { ...html, 'Cache-Control': 'no-store' } });
}
