// أدوات صغيرة لبناء عناصر DOM بلا قوالب نصية.
export function el(tag, props = {}, children = []) {
  const node = document.createElement(tag);
  Object.entries(props).forEach(([key, value]) => {
    if (key === 'class') node.className = value;
    else if (key === 'text') node.textContent = value;
    else if (key === 'html') node.innerHTML = value;
    else if (key.startsWith('on') && typeof value === 'function') node.addEventListener(key.slice(2).toLowerCase(), value);
    else if (value === true) node.setAttribute(key, '');
    else if (value !== false && value != null) node.setAttribute(key, value);
  });
  (Array.isArray(children) ? children : [children]).forEach((child) => {
    if (child == null) return;
    node.appendChild(typeof child === 'string' ? document.createTextNode(child) : child);
  });
  return node;
}

// يكتب النص فقط إذا تغيّر، فلا وميض ولا قفز في التخطيط عند التحديث.
export function setText(node, text) {
  if (!node) return;
  const next = String(text == null ? '' : text);
  if (node.textContent !== next) node.textContent = next;
}

// رقم يتحرك بسلاسة من قيمته القديمة إلى الجديدة.
export function animateNumber(node, to) {
  const target = Number(to) || 0;
  const from = Number(node.dataset.value || 0);
  if (from === target) { node.dataset.value = String(target); setText(node, formatArabic(target)); return; }
  node.dataset.value = String(target);
  const start = performance.now();
  const step = (now) => {
    const t = Math.min(1, (now - start) / 420);
    const eased = 1 - Math.pow(1 - t, 3);
    setText(node, formatArabic(Math.round(from + (target - from) * eased)));
    if (t < 1) requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
}

function formatArabic(value) {
  try { return Number(value).toLocaleString('ar-EG'); } catch { return String(value); }
}
