import {test} from 'node:test';
import assert from 'node:assert/strict';
import {agents,filterAgents,taskDraft} from './src/agent-directory.mjs';
test('roles and local runtimes can be searched separately',()=>{
 assert.equal(new Set(agents.map(x=>x.id)).size,agents.length);
 assert.equal(filterAgents('runtime','hermes')[0].id,'hermes');
 assert.equal(filterAgents('workflow','hermes').length,0);
 assert.equal(filterAgents('all','غير موجود').length,0);
});
test('draft names selected agent and clearly requires approval',()=>{
 assert.match(taskDraft('security','راجع الصلاحيات'),/وكيل الأمان/);
 assert.match(taskDraft('security','راجع الصلاحيات'),/لا تنفيذ أو نشر/);
 for(const [id,task] of [['bad','test'],['security',' '],['security','x'.repeat(2001)]]) assert.equal(taskDraft(id,task),'');
});
