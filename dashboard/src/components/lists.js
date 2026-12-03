import { el, setText } from './dom.js';

// قائمة مرتّبة (صفحات أو عناصر مكتبة). تُبنى مرة، وتُحدَّث فقط عند تغيّر المحتوى.
export function rankList({ title, hint, emptyText }) {
  const list = el('ul', { class: 'rank' });
  const empty = el('p', { class: 'empty', text: emptyText || 'لا بيانات بعد.', hidden: true });
  const hintNode = el('p', { class: 'hint', text: hint || '' });
  const node = el('section', { class: 'card' }, [el('h2', { text: title }), hintNode, list, empty]);
  let signature = '';
  return {
    el: node,
    update(rows) {
      const data = Array.isArray(rows) ? rows : [];
      const next = JSON.stringify(data);
      if (next === signature) return;
      signature = next;
      list.replaceChildren(...data.map((row) => el('li', {}, [
        el('span', { class: 'rank-name', text: row.name || '', title: row.name || '' }),
        el('span', { class: 'rank-value', text: new Intl.NumberFormat('ar-EG').format(Number(row.hits) || 0) })
      ])));
      empty.hidden = data.length > 0;
    }
  };
}

// جدول بسيط: أعمدة معرّفة مرة واحدة، وصفوف تُستبدل عند التغيّر فقط.
export function dataTable({ title, hint, columns, emptyText, mapRow, wide = false }) {
  const body = el('tbody');
  const empty = el('p', { class: 'empty', text: emptyText || 'لا بيانات بعد.', hidden: true });
  const hintNode = el('p', { class: 'hint', text: hint || '' });
  const head = el('tr', {}, columns.map((column) => el('th', { text: column })));
  const table = el('table', { class: wide ? 'wide' : '' }, [el('thead', {}, [head]), body]);
  const scrollHint = el('p', { class: 'hint scroll-hint', text: 'اسحب الجدول أفقيًا لرؤية بقية الأعمدة' });
  const node = el('section', { class: 'card' }, [el('h2', { text: title }), hintNode, el('div', { class: 'table-wrap' }, [table]), wide ? scrollHint : null, empty].filter(Boolean));
  let signature = '';
  return {
    el: node,
    setHint(text) { setText(hintNode, text); },
    update(rows) {
      const data = Array.isArray(rows) ? rows : [];
      const next = JSON.stringify(data);
      if (next === signature) return;
      signature = next;
      body.replaceChildren(...data.map((row) => el('tr', {}, mapRow(row).map((cell) => el('td', {
        text: cell == null ? '' : String(cell),
        class: typeof cell === 'string' && /[A-Za-z@]/.test(cell) ? 'ltr' : ''
      })))));
      empty.hidden = data.length > 0;
    }
  };
}
