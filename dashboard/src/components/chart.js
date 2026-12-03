import { el, setText } from './dom.js';

// رسم أعمدة SVG بلا مكتبات. يُحدَّث فقط إذا تغيّرت البيانات أو المدى المختار.
export function barChart({ title, hint }) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('class', 'chart-svg');
  svg.setAttribute('viewBox', '0 0 320 120');
  svg.setAttribute('preserveAspectRatio', 'none');
  svg.setAttribute('role', 'img');
  const total = el('b', { class: 'chart-total', text: '٠' });
  const hintNode = el('p', { class: 'hint', text: hint || '' });
  const node = el('section', { class: 'card' }, [
    el('header', { class: 'card-head' }, [el('h2', { text: title }), total]),
    hintNode,
    svg
  ]);
  let signature = '';
  return {
    el: node,
    update({ points, label }) {
      const data = Array.isArray(points) ? points : [];
      const next = JSON.stringify(data.map((p) => [p.day, p.hits])) + '|' + (label || '');
      if (next === signature) return;
      signature = next;
      const max = Math.max(1, ...data.map((p) => Number(p.hits) || 0));
      const sum = data.reduce((acc, p) => acc + (Number(p.hits) || 0), 0);
      setText(total, new Intl.NumberFormat('ar-EG').format(sum));
      setText(hintNode, label || '');
      while (svg.firstChild) svg.removeChild(svg.firstChild);
      const width = 320;
      const gap = data.length > 20 ? 1 : 3;
      const barWidth = Math.max(1, (width - gap * (data.length - 1)) / Math.max(1, data.length));
      data.forEach((point, index) => {
        const value = Number(point.hits) || 0;
        const height = value === 0 ? 1.5 : Math.max(2, (value / max) * 96);
        const rect = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
        rect.setAttribute('x', String(index * (barWidth + gap)));
        rect.setAttribute('y', String(112 - height));
        rect.setAttribute('width', String(barWidth));
        rect.setAttribute('height', String(height));
        rect.setAttribute('rx', '1.5');
        rect.setAttribute('class', 'chart-bar');
        const title = document.createElementNS('http://www.w3.org/2000/svg', 'title');
        title.textContent = point.day + ' · ' + value;
        rect.appendChild(title);
        svg.appendChild(rect);
      });
    }
  };
}
