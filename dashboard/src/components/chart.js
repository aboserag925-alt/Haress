import { el, setText } from './dom.js';
import { linePoints } from '../agent-metrics.mjs';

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
  let signature = '', mode='bar', last=null;
  const toggle=el('button',{type:'button',class:'btn',text:'عرض خطي','aria-pressed':'false'});
  node.insertBefore(toggle,svg);
  const component={
    el: node,
    update({ points, label }) {
      last={points,label};
      const data = Array.isArray(points) ? points : [];
      const next = JSON.stringify(data.map((p) => [p.day, p.hits])) + '|' + (label || '')+'|'+mode;
      if (next === signature) return;
      signature = next;
      const max = Math.max(1, ...data.map((p) => Number(p.hits) || 0));
      const sum = data.reduce((acc, p) => acc + (Number(p.hits) || 0), 0);
      setText(total, new Intl.NumberFormat('ar-EG').format(sum));
      setText(hintNode, label || '');
      while (svg.firstChild) svg.removeChild(svg.firstChild);
      svg.setAttribute('aria-label',title+' · '+(label||''));
      if(mode==='line'){
        const plotted=linePoints(data);
        const ns='http://www.w3.org/2000/svg';
        if(plotted.length>1){const line=document.createElementNS(ns,'polyline');line.setAttribute('points',plotted.map(p=>p.x+','+p.y).join(' '));line.setAttribute('class','chart-line');svg.appendChild(line);}
        for(const p of plotted){const dot=document.createElementNS(ns,'circle');dot.setAttribute('cx',p.x);dot.setAttribute('cy',p.y);dot.setAttribute('r','3');dot.setAttribute('class','chart-point');const t=document.createElementNS(ns,'title');t.textContent=p.day+' · '+p.hits;dot.appendChild(t);svg.appendChild(dot);}
        return;
      }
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
  toggle.addEventListener('click',()=>{mode=mode==='bar'?'line':'bar';toggle.setAttribute('aria-pressed',String(mode==='line'));setText(toggle,mode==='line'?'عرض أعمدة':'عرض خطي');if(last)component.update(last);});
  return component;
}
