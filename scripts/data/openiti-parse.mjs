// Parser for OpenITI mARkdown text files (the format of the OpenITI corpus): metadata header,
// "# " paragraph starts, "~~" continuation lines, "### |" headings and PageVxxPyyy page markers.
// Pure functions; no network, no file access.
const PAGE = /PageV(\d+)P(\d+)/;

export function parseOpenITI(raw) {
  const text = String(raw || '');
  const headerEnd = text.indexOf('#META#Header#End#');
  const meta = {};
  const head = headerEnd >= 0 ? text.slice(0, headerEnd) : '';
  for (const line of head.split('\n')) {
    const m = line.match(/^#META#\s*(\S+)\s*::\s*(.*)$/);
    if (m && m[2].trim() && m[2].trim() !== 'NODATA' && m[2].trim() !== 'NOTGIVEN') meta[m[1].replace(/^\d+\./, '')] = m[2].trim();
  }
  const body = headerEnd >= 0 ? text.slice(headerEnd + '#META#Header#End#'.length) : text;
  const blocks = []; // [type, text]; type 0 = page marker "v:p", 1 = heading, 2 = paragraph
  let para = null;
  const flush = () => { if (para && para.trim()) blocks.push([2, para.replace(/\s+/g, ' ').trim()]); para = null; };
  for (const rawLine of body.split('\n')) {
    const line = rawLine.replace(/\r$/, '');
    if (!line.trim()) continue;
    const page = line.match(/^(?:#\s*|~~)?\s*PageV(\d+)P(\d+)\s*$/);
    if (page) { flush(); blocks.push([0, `${Number(page[1])}:${Number(page[2])}`]); continue; }
    const heading = line.match(/^###\s*\|+\s*(.*)$/);
    if (heading) { flush(); const t = heading[1].replace(/\s+/g, ' ').trim(); if (t) blocks.push([1, t]); continue; }
    if (line.startsWith('~~')) { para = (para === null ? '' : para + ' ') + line.slice(2); continue; }
    if (line.startsWith('# ')) { flush(); para = line.slice(2); continue; }
    if (line.startsWith('#')) { flush(); continue; }
    para = (para === null ? '' : para + ' ') + line;
  }
  flush();
  // Strip OpenITI milestone and page-number residue from every block, headings included.
  for (const b of blocks) b[1] = b[1].replace(/\bms\d+\b/g, '').replace(PAGE, '').replace(/\s+/g, ' ').trim();
  return { meta, blocks: blocks.filter((b) => b[1]) };
}

// Split blocks into chunks of about `maxChars` characters, always at a block boundary.
export function chunkBlocks(blocks, maxChars = 60000) {
  const chunks = [];
  let cur = []; let size = 0; let page = null;
  for (const b of blocks) {
    if (b[0] === 0) page = b[1];
    const len = b[1].length + 4;
    if (size + len > maxChars && cur.length && b[0] !== 0) {
      chunks.push(cur); cur = page ? [[0, page]] : []; size = 0;
    }
    cur.push(b); size += len;
  }
  if (cur.length) chunks.push(cur);
  return chunks;
}

// Table of contents: headings only, with the chunk they fall in. When a book has very many headings
// (the hadith collections) only the «كتاب ...» headings are kept so the list stays usable.
export function buildToc(chunks, limit = 400) {
  const all = [];
  // A heading that is only a printed page reference («[ص: 221]») is not a section title.
  const noise = /^\[?\s*(?:ص|ج|page)?\s*[:.]?\s*\d+\s*\]?$/i;
  chunks.forEach((chunk, i) => chunk.forEach((b) => {
    if (b[0] !== 1) return;
    const t = b[1].slice(0, 120);
    if (!t || noise.test(t) || /^[\d\s\-–.]+$/.test(t)) return;
    all.push({ t, c: i + 1 });
  }));
  if (all.length <= limit) return all;
  const books = all.filter((h) => /^\[?\s*كتاب\b/.test(h.t));
  return (books.length >= 3 && books.length <= limit ? books : all.filter((_, i) => i % Math.ceil(all.length / limit) === 0));
}
