/*
 * حارس على تعريفات دوال الـAI في الهجرات.
 *
 * التاريخ فيه تعريفات متكررة لـrecord_ai_approval (خمسة)، وثلاثة منها بلا فحص المهمة
 * الملوّثة. الترتيب الحالي يجعل المحمي هو النافذ، لكن هذا الاختبار يثبّت الشرط بدل أن
 * يتركه لترتيب أسماء الملفات: آخر تعريف — وهو النافذ — يجب أن يحمل الفحص.
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const dir = path.join(here, '..', '..', 'supabase', 'migrations');
const files = fs.readdirSync(dir).filter((f) => f.endsWith('.sql')).sort();
const read = (f) => fs.readFileSync(path.join(dir, f), 'utf8');

function lastDefinition(fnName) {
  const marker = new RegExp('function public\\.' + fnName + '\\s*\\(', 'i');
  let found = null;
  for (const f of files) {
    const text = read(f);
    const at = text.search(marker);
    if (at >= 0) found = { file: f, body: text.slice(at) };
  }
  return found;
}

describe('AI migrations guards', () => {
  it('the effective record_ai_approval refuses tainted tasks', () => {
    const def = lastDefinition('record_ai_approval');
    assert.ok(def, 'record_ai_approval is defined somewhere');
    assert.match(def.body, /v_task\.tainted/);
    assert.match(def.body, /admin_users/);
  });

  it('the effective create_ai_task_with_audit requires an administrator', () => {
    const def = lastDefinition('create_ai_task_with_audit');
    assert.ok(def, 'create_ai_task_with_audit is defined somewhere');
    assert.match(def.body, /Administrator authorization required/);
    assert.match(def.body, /public\.admin_users/);
  });

  it('the effective record_ai_task_analysis computes the digest instead of trusting the caller', () => {
    const def = lastDefinition('record_ai_task_analysis');
    assert.ok(def, 'record_ai_task_analysis is defined somewhere');
    assert.match(def.body, /pg_catalog\.sha256\(/);
    /* العمود يُكتب بالبصمة المحسوبة، لا بوسيط المنادي. */
    assert.doesNotMatch(def.body, /p_artifact,p_artifact_sha256,p_actor_user_id/);
  });
});
