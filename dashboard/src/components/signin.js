import { el, setText } from './dom.js';
import { lookup } from '../api.js';

// شاشة الدخول: اسم مستخدم قصير أو بريد، وكلمة المرور تذهب إلى Supabase وحدها.
export function signInCard({ onSignedIn }) {
  const user = el('input', { id: 'email', type: 'text', autocomplete: 'username', placeholder: 'Admin', required: true });
  const pass = el('input', { id: 'password', type: 'password', autocomplete: 'current-password', required: true });
  const status = el('p', { class: 'status', role: 'status' });
  const button = el('button', { class: 'btn gold', type: 'button', text: 'تسجيل الدخول' });
  const node = el('section', { class: 'card signin', hidden: true }, [
    el('h2', { text: 'دخول المشرف' }),
    el('p', { class: 'hint', text: 'هذه الصفحة للمشرفين فقط. الدخول بنفس حساب الموقع.' }),
    el('label', { class: 'field', for: 'email' }, [el('span', { text: 'اسم المستخدم أو البريد الإلكتروني' }), user]),
    el('label', { class: 'field', for: 'password' }, [el('span', { text: 'كلمة المرور' }), pass]),
    button,
    status,
    el('a', { href: '/admin', class: 'link-quiet', text: 'الدخول إلى إدارة المحاضرات' })
  ]);

  async function submit() {
    if (!user.value.trim() || !pass.value) { setText(status, 'اكتب اسم المستخدم وكلمة المرور.'); return; }
    button.disabled = true;
    setText(status, 'جارٍ التحقق…');
    try {
      const email = await lookup(user.value);
      const result = await window.ahlAuth.signIn(email, pass.value);
      if (result.error) throw result.error;
      setText(status, '');
      onSignedIn(result.data && result.data.user);
    } catch (error) {
      setText(status, error.message);
      status.classList.add('error');
    } finally {
      button.disabled = false;
    }
  }
  button.addEventListener('click', submit);
  pass.addEventListener('keydown', (event) => { if (event.key === 'Enter') submit(); });
  user.addEventListener('keydown', (event) => { if (event.key === 'Enter') pass.focus(); });

  return {
    el: node,
    show(message) {
      node.hidden = false;
      status.classList.toggle('error', Boolean(message));
      setText(status, message || '');
      user.focus();
    },
    hide() { node.hidden = true; }
  };
}
