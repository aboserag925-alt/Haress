export const agents = Object.freeze([
  { id:'supervisor', name:'قائد الوكلاء', group:'workflow', mark:'◎', description:'توزيع المهام ومراجعة التقارير والموافقات.' },
  { id:'content', name:'وكيل المحتوى', group:'workflow', mark:'▤', description:'تحليل المحتوى وبيانات الدروس والتسجيلات.' },
  { id:'developer', name:'وكيل التطوير', group:'workflow', mark:'⌘', description:'اقتراح تغييرات برمجية؛ التنفيذ بعد الاعتماد.' },
  { id:'security', name:'وكيل الأمان', group:'workflow', mark:'◇', description:'مراجعة المخاطر والمصادقة والصلاحيات.' },
  { id:'ux', name:'وكيل التصميم', group:'workflow', mark:'✦', description:'مراجعة الواجهة وتجربة الهاتف.' },
  { id:'verifier', name:'وكيل التحقق', group:'workflow', mark:'✓', description:'مراجعة أدلة الاختبار والنتائج.' },
  { id:'hermes', name:'Hermes', group:'runtime', mark:'H', description:'التفاعل مع المساعد المحلي وأدواته.' },
  { id:'crewai', name:'CrewAI', group:'runtime', mark:'C', description:'تنسيق مهام الوكلاء في البيئة المحلية.' },
  { id:'opencode', name:'OpenCode', group:'runtime', mark:'O', description:'مساعد التطوير البرمجي المحلي.' }
].map(Object.freeze));
export function filterAgents(group, query) {
  const q = String(query || '').trim().toLowerCase();
  return agents.filter(a => (group === 'all' || a.group === group) && [a.name,a.id,a.description].some(x => x.toLowerCase().includes(q)));
}
export function taskDraft(id, task) {
  const a = agents.find(x => x.id === id);
  const t = String(task || '').trim();
  if (!a || !t || t.length > 2000) return '';
  return ['الوكيل: '+a.name,'المهمة: '+t,'النطاق: إعداد مسودة للمراجعة؛ لا تنفيذ أو نشر دون اعتماد.'].join('\n');
}
