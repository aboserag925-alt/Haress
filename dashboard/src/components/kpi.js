import { el, setText, animateNumber } from './dom.js';

// بطاقة رقم واحدة. تتغير قيمتها بحركة قصيرة، وتبقى بنيتها ثابتة فلا يقفز الصف.
export function kpiCard({ label, hint, tone = 'plain' }) {
  const value = el('b', { class: 'kpi-value', 'data-value': '0', text: '٠' });
  const labelNode = el('span', { class: 'kpi-label', text: label });
  const hintNode = el('span', { class: 'kpi-hint', text: hint || '' });
  const node = el('div', { class: 'kpi kpi-' + tone, tabindex: '0' }, [value, labelNode, hintNode]);
  return {
    el: node,
    update({ value: next, hint: nextHint }) {
      animateNumber(value, next);
      if (nextHint != null) setText(hintNode, nextHint);
    }
  };
}
