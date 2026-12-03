// حالة اللوحة: كائن واحد صغير مع مشتركين. كل مكوّن يقرأ ما يحتاجه ويُحدَّث فقط عند التغيير.
export function createStore(initial) {
  let state = { ...initial };
  const listeners = new Set();
  return {
    get() { return state; },
    set(patch) {
      const next = typeof patch === 'function' ? patch(state) : { ...state, ...patch };
      const changedKeys = Object.keys(next).filter((key) => next[key] !== state[key]);
      if (!changedKeys.length) return false;
      state = next;
      listeners.forEach((fn) => fn(state, changedKeys));
      return true;
    },
    subscribe(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    }
  };
}

export const fmt = {
  n(value) {
    try { return Number(value || 0).toLocaleString('ar-EG'); } catch { return String(value || 0); }
  },
  when(value) {
    if (!value) return '';
    const d = new Date(value);
    if (Number.isNaN(d.getTime())) return '';
    try { return d.toLocaleString('ar-EG', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }); } catch { return String(value).slice(0, 16); }
  },
  day(value) {
    if (!value) return '';
    const d = new Date(value);
    if (Number.isNaN(d.getTime())) return '';
    try { return d.toLocaleDateString('ar-EG', { day: 'numeric', month: 'long', year: 'numeric' }); } catch { return String(value).slice(0, 10); }
  },
  short(value) {
    if (!value) return '';
    const d = new Date(value);
    if (Number.isNaN(d.getTime())) return '';
    try { return d.toLocaleString('ar-EG', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }); } catch { return String(value).slice(0, 16); }
  },
  clock() {
    try { return new Date().toLocaleTimeString('ar-EG', { hour: '2-digit', minute: '2-digit', second: '2-digit' }); } catch { return ''; }
  }
};
