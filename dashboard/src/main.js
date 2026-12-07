import './style.css';
import { createStore, fmt } from './store.js';
import { endpoints } from './api.js';
import { el, setText } from './components/dom.js';
import { kpiCard } from './components/kpi.js';
import { barChart } from './components/chart.js';
import { rankList, dataTable } from './components/lists.js';
import { signInCard } from './components/signin.js';
import { agentCenter } from './components/agents.js';

const store = createStore({
  ready: false, admin: null, error: '',
  stats: null, supervisors: null, audit: null,
  range: 7, lastSync: ''
});

const RANGES = [
  { days: 1, label: 'اليوم' },
  { days: 7, label: 'الأسبوع' },
  { days: 30, label: 'الشهر' }
];

const AUDIT_LABELS = {
  supervisor_added: 'أضاف مشرفًا',
  supervisor_removed: 'أزال مشرفًا',
  username_saved: 'ربط اسم دخول',
  username_removed: 'حذف اسم دخول',
  lecture_added: 'أضاف محاضرة',
  lecture_updated: 'عدّل محاضرة',
  lecture_deleted: 'حذف محاضرة'
};

const root = document.getElementById('root');

/* ---------- شريط علوي ---------- */
const who = el('span', { class: 'chip', text: '—' });
const stamp = el('span', { class: 'chip', text: 'آخر تحديث —' });
const signOut = el('button', { class: 'btn', type: 'button', text: 'تسجيل الخروج' });
const topbar = el('header', { class: 'top' }, [
  el('div', { class: 'brand' }, [
    el('svg', { class: 'mark', viewBox: '0 0 48 48', 'aria-hidden': 'true', html: '<path d="M24 3 42 13.5v21L24 45 6 34.5v-21L24 3Z"/><path d="m24 10 12 7v14l-12 7-12-7V17l12-7Z"/><path d="M24 16v16M16 24h16"/>' }),
    el('div', {}, [el('h1', { text: 'لوحة المشرف' }), el('p', { class: 'sub', text: 'أهل الأثر · استراحة الشيخ د. خالد الحارس' })])
  ]),
  el('span', { class: 'grow' }),
  who, stamp, signOut
]);

/* ---------- الأرقام ---------- */
const kpiVisits = [
  kpiCard({ label: 'زيارات اليوم' }),
  kpiCard({ label: 'أمس' }),
  kpiCard({ label: 'آخر ٧ أيام' }),
  kpiCard({ label: 'الإجمالي', tone: 'gold' })
];
const kpiAccounts = [
  kpiCard({ label: 'إجمالي الحسابات' }),
  kpiCard({ label: 'حسابات اليوم' }),
  kpiCard({ label: 'حسابات آخر ٧ أيام' }),
  kpiCard({ label: 'حسابات آخر ٣٠ يومًا' })
];

/* ---------- الرسوم ---------- */
const visitsChart = barChart({ title: 'الزيارات' });
const signupChart = barChart({ title: 'التسجيلات' });

/* ---------- القوائم ---------- */
const pagesList = rankList({ title: 'أكثر الصفحات فتحًا', hint: 'آخر ٧ أيام', emptyText: 'لا زيارات مسجلة بعد.' });
const itemsList = rankList({ title: 'أكثر عناصر المكتبة فتحًا', hint: 'آخر ٧ أيام', emptyText: 'لا عناصر مسجلة بعد.' });
const newestTable = dataTable({
  title: 'أحدث الحسابات', hint: 'من خدمة الحسابات', columns: ['البريد', 'تاريخ التسجيل'],
  emptyText: 'لا حسابات مسجلة بعد.', mapRow: (row) => [row.email || '—', fmt.day(row.created_at)]
});
const supervisorsTable = dataTable({
  title: 'المشرفون', hint: 'من يملك صلاحية الدخول إلى اللوحة', columns: ['المشرف', 'منذ'],
  emptyText: 'لا مشرفين بعد.', mapRow: (row) => [row.email || row.id, fmt.day(row.created_at)]
});
const auditTable = dataTable({
  title: 'سجل الإجراءات', hint: 'من أضاف أو أزال، ومن عدّل ماذا، ومتى',
  columns: ['الإجراء', 'صاحبه', 'التفصيل', 'الوقت'], emptyText: 'لا إجراءات مسجلة بعد.', wide: true,
  mapRow: (row) => [AUDIT_LABELS[row.action] || row.action, row.actor_email || '—', row.target || row.detail || '', fmt.short(row.ts)]
});

/* ---------- مرشّح المدى ---------- */
const rangeButtons = RANGES.map((range) => {
  const button = el('button', { class: 'seg', type: 'button', 'data-days': String(range.days), text: range.label, 'aria-pressed': 'false' });
  button.addEventListener('click', () => store.set({ range: range.days }));
  return button;
});
const rangeBar = el('div', { class: 'segmented', role: 'group', 'aria-label': 'مدى الرسم' }, rangeButtons);

const boardStatus = el('p', { class: 'status', role: 'status' });
const agentWorkspace = agentCenter({diagnosticTicket:endpoints.diagnosticTicket,proposeTask:endpoints.proposeTask,taskDetail:endpoints.taskDetail,chat:endpoints.chat,saveChat:endpoints.saveChat,clearChat:endpoints.clearChat});
const board = el('main', { hidden: true }, [
  agentWorkspace.el,
  el('div', { class: 'kpis' }, kpiVisits.map((k) => k.el)),
  el('div', { class: 'kpis kpis-accounts' }, kpiAccounts.map((k) => k.el)),
  el('div', { class: 'card controls' }, [el('span', { class: 'hint', text: 'مدى الرسم' }), rangeBar]),
  el('div', { class: 'grid two' }, [visitsChart.el, signupChart.el]),
  el('div', { class: 'grid two' }, [pagesList.el, itemsList.el]),
  el('div', { class: 'grid two' }, [newestTable.el, supervisorsTable.el]),
  auditTable.el,
  boardStatus
]);

const denied = el('section', { class: 'card', hidden: true }, [
  el('h2', { text: 'هذا الحساب ليس مشرفًا' }),
  el('p', { class: 'hint', text: 'سجّل الدخول بحساب مشرف، أو اطلب من صاحب الموقع إضافتك إلى المشرفين.' })
]);
const signIn = signInCard({ onSignedIn: (user) => enter(user) });

root.append(el('div', { class: 'wrap' }, [topbar, signIn.el, denied, board]));

/* ---------- الحلقة الحيّة ---------- */
let timer = null;
let busy = false;
let stopped = false;

function start() {
  stopped = false;
  if (timer) return;
  refresh();
  timer = setInterval(() => { if (!document.hidden) refresh(); }, 10000);
}
function stop() {
  stopped = true;
  if (timer) { clearInterval(timer); timer = null; }
}
document.addEventListener('visibilitychange', () => {
  if (document.hidden) { if (timer) { clearInterval(timer); timer = null; } }
  else if (!stopped && store.get().admin) start();
});
window.addEventListener('pagehide', stop);

async function refresh() {
  const state = store.get();
  if (busy || stopped || !state.admin) return;
  busy = true;
  try {
    await agentWorkspace.refresh(endpoints.agentCenter);
    const stats = await endpoints.stats(30);
    const supervisors = await endpoints.supervisors().catch(() => state.supervisors);
    const audit = await endpoints.audit().catch(() => state.audit);
    store.set({ stats, supervisors, audit, lastSync: fmt.clock(), error: '' });
  } catch (error) {
    store.set({ error: error.message });
  } finally {
    busy = false;
  }
}

/* ---------- الرسم ---------- */
function render(state, keys) {
  if (!state.admin) return;
  const stats = state.stats || {};
  const accounts = stats.accounts || {};

  kpiVisits[0].update({ value: stats.today });
  kpiVisits[1].update({ value: stats.yesterday });
  kpiVisits[2].update({ value: stats.week });
  kpiVisits[3].update({ value: stats.total });
  kpiAccounts[0].update({ value: accounts.total });
  kpiAccounts[1].update({ value: accounts.today });
  kpiAccounts[2].update({ value: accounts.week });
  const monthSum = Array.isArray(accounts.perDay) ? accounts.perDay.reduce((acc, p) => acc + (Number(p.hits) || 0), 0) : 0;
  kpiAccounts[3].update({ value: monthSum });

  const rangeLabel = (RANGES.find((r) => r.days === state.range) || RANGES[1]).label;
  const series = Array.isArray(stats.series) ? stats.series.slice(-state.range) : [];
  visitsChart.update({ points: series, label: 'زيارات · ' + rangeLabel });
  const signupSeries = Array.isArray(accounts.perDay) ? accounts.perDay.slice(-state.range) : [];
  signupChart.update({ points: signupSeries, label: 'تسجيلات · ' + rangeLabel });

  rangeButtons.forEach((button) => button.setAttribute('aria-pressed', String(Number(button.dataset.days) === state.range)));

  pagesList.update(stats.topPages);
  itemsList.update(stats.topItems);
  newestTable.update(accounts.newest);
  newestTable.setHint(accounts.fetchedAt ? 'من خدمة الحسابات · آخر قراءة ' + fmt.when(accounts.fetchedAt) : 'من خدمة الحسابات');
  supervisorsTable.update(state.supervisors && state.supervisors.items);
  supervisorsTable.setHint(state.supervisors && state.supervisors.canManage === true ? 'إدارة المشرفين من حساب صاحب الموقع وحده' : 'القائمة للعرض فقط');
  auditTable.update(state.audit && state.audit.items);

  setText(stamp, state.lastSync ? 'آخر تحديث ' + state.lastSync : 'آخر تحديث —');
  setText(boardStatus, state.error || '');
  boardStatus.classList.toggle('error', Boolean(state.error));
}

store.subscribe((state) => {
  setText(who, state.admin ? (state.admin.email || state.admin.id) : '—');
  render(state);
});

/* ---------- الدخول ---------- */
let authEpoch=0;
function clearPrivateView(){
  stop();
  agentWorkspace.setActive(false);
  store.set({admin:null,stats:null,supervisors:null,audit:null});
  board.hidden=true;
}
async function enter(user) {
  const epoch=++authEpoch;
  if(store.get().admin?.id!==user.id)clearPrivateView();
  try {
    const session = await endpoints.session();
    if(epoch!==authEpoch)return;
    if(session.user?.id!==user.id)throw Error("Session mismatch");
    store.set({ admin: session.user || user });
    signIn.hide();
    agentWorkspace.setActive(true);
    denied.hidden = true;
    board.hidden = false;
    signOut.hidden = false;
    start();
  } catch {
    if(epoch!==authEpoch)return;
    agentWorkspace.setActive(false);
    store.set({ admin: null });
    signIn.hide();
    board.hidden = true;
    denied.hidden = false;
    signOut.hidden = false;
  }
}

async function doSignOut() {
  authEpoch++;
  clearPrivateView();
  try { await window.ahlAuth.signOut(); } catch { /* الخروج المحلي يكفي */ }
  store.set({ admin: null, stats: null, supervisors: null, audit: null });
  board.hidden = true;
  denied.hidden = true;
  signOut.hidden = true;
  signIn.show('تم تسجيل الخروج.');
}
signOut.addEventListener('click', doSignOut);
signOut.hidden = true;

if (!window.ahlAuth || !window.ahlAuth.configured) {
  signIn.show('إعداد Supabase غير مكتمل على هذا النشر.');
} else {
  window.ahlAuth.init((state) => {
    if (state.event === 'PASSWORD_RECOVERY') { location.href = '/admin'; return; }
    if (state.user) enter(state.user);
    else {authEpoch++;clearPrivateView();denied.hidden=true;signOut.hidden=true;signIn.show('');}
  });
}
