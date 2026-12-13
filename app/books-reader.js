import * as pdfjs from '/vendor/pdfjs/pdf.mjs';
const WORKER_URL='/vendor/pdfjs/pdf.worker.mjs';
pdfjs.GlobalWorkerOptions.workerSrc=WORKER_URL;
let pdfWorker=null;
function freshWorker(){if(pdfWorker){try{pdfWorker.destroy()}catch{}}pdfWorker=new pdfjs.PDFWorker({port:new Worker(WORKER_URL,{type:'module'})});return pdfWorker}
let pdf=null;
// Wait for the document, but only give up when the download stalls (no progress for STALL_MS),
// not after a fixed time: a 10 MB part on a slow phone connection is slow, not broken.
const STALL_MS=30000;
function watch(task,onProgress){return new Promise((res,rej)=>{let t;const arm=()=>{clearTimeout(t);t=setTimeout(()=>{try{task.destroy()}catch{}rej(Error('stalled'))},STALL_MS)};arm();task.onProgress=p=>{arm();onProgress(p)};task.promise.then(d=>{clearTimeout(t);res(d)},e=>{clearTimeout(t);rej(e)})})}
function showProgress(p){const el=document.getElementById('status');if(pdf||!el||!p||!p.total)return;el.textContent='جارٍ تحميل جزء PDF… '+Math.min(99,Math.floor(p.loaded/p.total*100))+'%'}
// Fetch one byte range, aborting only when the connection stalls. Returns null when the server
// does not answer with a 206, so the caller can fall back to a plain download.
async function fetchRange(url,begin,end){for(let i=0;i<3;i++){const ac=new AbortController();let t;const arm=()=>{clearTimeout(t);t=setTimeout(()=>ac.abort(),STALL_MS)};arm();try{const r=await fetch(url,{headers:{Range:'bytes='+begin+'-'+end},signal:ac.signal});if(r.status!==206){try{await r.body.cancel()}catch{}return null}const parts=[];const rd=r.body.getReader();for(;;){const{done,value}=await rd.read();if(done)break;parts.push(value);arm()}clearTimeout(t);const out=new Uint8Array(parts.reduce((n,c)=>n+c.length,0));let o=0;for(const c of parts){out.set(c,o);o+=c.length}out.total=Number((r.headers.get('content-range')||'').split('/')[1])||0;return out}catch(e){clearTimeout(t);if(i===2)throw e}}}
// Ask for the first 128 KB ourselves and hand pdf.js a range transport, so only the bytes of the
// pages being shown are downloaded (a part is ~10 MB). The size comes from Content-Range, not from
// books.json, whose byte counts can lag behind a rebuilt file. Without range support, download it whole.
async function openPdf(part){let last;for(let i=0;i<3;i++){let src={url:part.file};try{const head=await fetchRange(part.file,0,131071);if(head&&head.total>head.length){const tr=new pdfjs.PDFDataRangeTransport(head.total,head);tr.requestDataRange=(begin,end)=>{fetchRange(part.file,begin,end-1).then(c=>{if(c)tr.onDataRange(begin,c)},()=>{})};src={range:tr}}}catch(e){last=e;continue}const task=pdfjs.getDocument(Object.assign({isEvalSupported:false,worker:freshWorker(),disableAutoFetch:true},src));try{return await watch(task,showProgress)}catch(e){last=e}}throw last}
const $ = id => document.getElementById(id);
const params = new URLSearchParams(location.search);
const zoomLevels = [1, 1.25, 1.5, 2];
let book, partIndex = 0, page = 1, busy = false, ready = false;
let zoom = 0, rendered = null, retry = null, marks = [];

function read(key) {
  try { return JSON.parse(localStorage.getItem(key)); } catch { return null; }
}
function save(key, value) {
  try { localStorage.setItem(key, JSON.stringify(value)); return true; } catch { return false; }
}
const bookKey = (kind) => 'haress-pdf-' + kind + ':' + book.id;
const pageLabel = (position) => (book.parts[position.part].start + position.page - 1).toLocaleString('ar');
const validPosition = (position) => position && Number.isInteger(position.part) &&
  position.part >= 0 && position.part < book.parts.length && Number.isInteger(position.page) && position.page > 0;
const samePage = (a, b) => a && b && a.part === b.part && a.page === b.page;

function syncControls() {
  $('part').disabled = busy;
  $('page').disabled = busy || !ready;
  $('prev').disabled = busy || !ready || page <= 1;
  $('next').disabled = busy || !ready || page >= pdf.numPages;
  $('zoomOut').disabled = busy || !ready || zoom === 0;
  $('zoomIn').disabled = busy || !ready || zoom === zoomLevels.length - 1;
  $('bookmarkPage').disabled = busy || !ready;
  $('savedPages').disabled = busy || marks.length === 0;
  $('retryPage').hidden = !retry || busy;
  $('sheet').setAttribute('aria-busy', String(busy));
  const marked = marks.some(mark => samePage(mark, rendered));
  $('bookmarkPage').textContent = marked ? 'إزالة العلامة' : 'حفظ الصفحة';
  $('bookmarkPage').setAttribute('aria-pressed', String(marked));
}
function showMarks() {
  const select = $('savedPages');
  select.replaceChildren(new Option(marks.length ? 'اختر صفحة' : 'لا توجد علامات', ''));
  marks.forEach((mark, index) => {
    select.add(new Option('الصفحة ' + pageLabel(mark), String(index)));
  });
}
function toggleMark() {
  if (busy || !ready || !rendered) return;
  const existing = marks.findIndex(mark => samePage(mark, rendered));
  const updated = existing < 0 ? [...marks, rendered] : marks.filter((_, index) => index !== existing);
  updated.sort((a, b) => a.part - b.part || a.page - b.page);
  if (!save(bookKey('marks'), updated)) {
    $('status').textContent = 'تعذّر حفظ العلامة في هذا المتصفح.';
    return;
  }
  marks = updated;
  showMarks();
  syncControls();
  $('status').textContent = existing < 0 ? 'حُفظت علامة الصفحة ' + pageLabel(rendered) : 'أُزيلت العلامة.';
}

async function paintPage() {
  const pdfPage = await pdf.getPage(page);
  const width = Math.min(960, $('sheet').clientWidth);
  const scale = width * zoomLevels[zoom] / pdfPage.getViewport({scale: 1}).width;
  const viewport = pdfPage.getViewport({scale});
  const nextCanvas = document.createElement('canvas');
  nextCanvas.id = 'canvas';
  nextCanvas.width = Math.ceil(viewport.width);
  nextCanvas.height = Math.ceil(viewport.height);
  nextCanvas.setAttribute('role', 'img');
  const position = {part: partIndex, page};
  nextCanvas.setAttribute('aria-label', 'صفحة ' + pageLabel(position));
  await pdfPage.render({canvasContext: nextCanvas.getContext('2d'), viewport}).promise;
  $('canvas').replaceWith(nextCanvas);
  rendered = position;
  $('page').value = page;
  $('page').max = pdf.numPages;
  $('total').textContent = 'من ' + pdf.numPages + ' في هذا الجزء';
  $('zoomValue').textContent = Math.round(zoomLevels[zoom] * 100).toLocaleString('ar') + '٪';
  $('status').textContent = 'الصفحة ' + pageLabel(rendered) + ' من ملف المصدر';
  save(bookKey('position'), rendered);
  ready = true;
}

async function navigate(position) {
  if (busy || !validPosition(position)) return;
  busy = true;
  ready = false;
  retry = null;
  syncControls();
  try {
    if (!pdf || position.part !== partIndex) {
      $('status').textContent = 'جارٍ تحميل جزء PDF…';
      const previous = pdf;
      pdf = null;
      if (previous) await previous.destroy();
      partIndex = position.part;
      $('part').value = String(partIndex);
      const part = book.parts[partIndex];
      $('download').href = part.file;
      pdf = await openPdf(part);
    }
    $('status').textContent = 'جارٍ عرض الصفحة…';
    page = Math.max(1, Math.min(pdf.numPages, position.page));
    await paintPage();
  } catch {
    retry = position;
    $('status').textContent = 'تعذّر عرض الصفحة. أعد المحاولة أو حمّل الجزء.';
  } finally {
    busy = false;
    syncControls();
  }
}

function changeZoom(delta) {
  if (busy || !ready) return;
  zoom = Math.max(0, Math.min(zoomLevels.length - 1, zoom + delta));
  save('haress-pdf-zoom', zoom);
  navigate({part: partIndex, page});
}

function setTheme(dark) {
  document.documentElement.dataset.readerTheme = dark ? 'dark' : 'light';
  $('readerTheme').setAttribute('aria-pressed', String(dark));
}
setTheme(read('haress-pdf-dark') ?? window.matchMedia('(prefers-color-scheme: dark)').matches);
$('readerTheme').onclick = () => {
  const dark = document.documentElement.dataset.readerTheme !== 'dark';
  setTheme(dark);
  save('haress-pdf-dark', dark);
};

try {
  const response = await fetch('/books.json');
  if (!response.ok) throw Error();
  const books = await response.json();
  book = books.find(entry => entry.id === params.get('id'));
  if (!book?.parts?.length) throw Error();
  document.title = book.title + ' · استراحة أهل الأثر';
  $('title').textContent = book.title;
  $('scope').textContent = book.scope;
  $('note').textContent = book.note;
  const source = document.createElement('a');
  source.href = book.source;
  source.textContent = book.sourceLabel;
  source.rel = 'noopener';
  source.target = '_blank';
  $('source').append(source, document.createTextNode(' · ' + book.rights));
  book.parts.forEach((part, index) => {
    $('part').add(new Option('جزء ' + (index + 1) + '، الصفحات ' + part.start + '–' + part.end, String(index)));
  });
  const storedMarks = read(bookKey('marks'));
  if (Array.isArray(storedMarks)) marks = storedMarks.filter(validPosition);
  const storedZoom = read('haress-pdf-zoom');
  if (Number.isInteger(storedZoom) && zoomLevels[storedZoom]) zoom = storedZoom;
  showMarks();
  $('part').onchange = () => navigate({part: Number($('part').value), page: 1});
  $('prev').onclick = () => navigate({part: partIndex, page: page - 1});
  $('next').onclick = () => navigate({part: partIndex, page: page + 1});
  $('page').onchange = () => navigate({part: partIndex, page: Math.max(1, Math.floor(Number($('page').value) || 1))});
  $('zoomIn').onclick = () => changeZoom(1);
  $('zoomOut').onclick = () => changeZoom(-1);
  $('bookmarkPage').onclick = toggleMark;
  $('savedPages').onchange = () => {
    const value = $('savedPages').value;
    if (value !== '') navigate(marks[Number(value)]);
    $('savedPages').value = '';
  };
  $('retryPage').onclick = () => navigate(retry);
  const saved = read(bookKey('position'));
  await navigate(validPosition(saved) ? saved : {part: 0, page: 1});
} catch {
  $('status').textContent = 'الكتاب غير متاح.';
}
