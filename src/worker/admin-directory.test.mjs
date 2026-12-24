import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { AdminDirectory } from './admin-directory.js';

/* بديل صغير لـstate.storage.sql: يحفظ الصفوف ويسمح بالتحقق من قيم INSERT. */
function fakeState() {
  const rows = { audit: [], usernames: [] };
  const sql = {
    exec(query, ...params) {
      if (/^CREATE TABLE/i.test(query)) return { toArray: () => [] };
      if (/INSERT INTO audit/i.test(query)) {
        rows.audit.push({ ts: params[0], actor_id: params[1], actor_email: params[2], action: params[3], target: params[4], detail: params[5] });
        return { toArray: () => [] };
      }
      if (/SELECT .* FROM audit/i.test(query)) return { toArray: () => rows.audit.slice().reverse() };
      if (/INSERT INTO usernames/i.test(query)) return { toArray: () => [] };
      if (/SELECT email FROM usernames/i.test(query)) return { toArray: () => rows.usernames.filter((r) => r.username === params[0]) };
      return { toArray: () => [] };
    }
  };
  return { storage: { sql }, rows };
}

const post = (object, body, headers = {}) => new AdminDirectory(object).fetch(new Request('https://admin-directory/audit', {
  method: 'POST',
  headers: { 'Content-Type': 'application/json', ...headers },
  body: JSON.stringify(body)
}));

describe('AdminDirectory audit actor', () => {
  it('takes the actor from the Worker-set headers, never from the request body', async () => {
    const state = fakeState();
    const res = await post(state, { action: 'admin.added', actorId: 'attacker', actorEmail: 'evil@example.com', target: 'x' }, {
      'x-haress-actor-id': 'user-1',
      'x-haress-actor-email': 'owner@example.com'
    });
    assert.equal(res.status, 204);
    assert.equal(state.rows.audit.length, 1);
    const row = state.rows.audit[0];
    assert.equal(row.actor_id, 'user-1');
    assert.equal(row.actor_email, 'owner@example.com');
    assert.equal(row.action, 'admin.added');
  });

  it('records an empty actor when the Worker sent no header, instead of trusting the body', async () => {
    const state = fakeState();
    const res = await post(state, { action: 'admin.added', actorId: 'attacker', actorEmail: 'evil@example.com' });
    assert.equal(res.status, 204);
    assert.equal(state.rows.audit[0].actor_id, '');
    assert.equal(state.rows.audit[0].actor_email, '');
  });
});
