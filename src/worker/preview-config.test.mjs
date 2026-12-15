import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import * as worker from './index.js';

const readPreviewConfig = async () => JSON.parse(await readFile(new URL('../../wrangler.preview.jsonc', import.meta.url), 'utf8'));

// The preview Worker is one shared script for every pull request, and its Durable Object classes
// were created once, so Cloudflare keeps a fixed migration history for it. Each branch deploys the
// copy of wrangler.preview.jsonc that lives on that branch, so a branch behind main carries an older
// migration list; wrangler then cannot find the deployed tag, warns "Applying all available
// migrations to the script", and re-applies every step from the start. Cloudflare refuses that with
// 10074: "Cannot apply new-sqlite-class migration to class 'MediaBotQueue' that is already depended
// on by existing Durable Objects". With no migrations list nothing is ever re-applied: the bindings
// reach the classes that already exist on hares-preview and the deploy succeeds from any branch.
test('the preview Worker deploys without a Durable Object migration list', async () => {
  const preview = await readPreviewConfig();
  assert.equal(preview.name, 'hares-preview');
  assert.equal('migrations' in preview, false);
});

// Without migrations the deploy binds to classes that must already exist on the preview Worker, so a
// renamed or removed class in the Worker source would fail the deploy instead of the test suite.
test('every preview Durable Object binding names a class the Worker exports', async () => {
  const preview = await readPreviewConfig();
  const bindings = preview.durable_objects?.bindings ?? [];
  assert.ok(bindings.length > 0);
  for (const binding of bindings) {
    assert.equal(typeof worker[binding.class_name], 'function', `${binding.name} -> ${binding.class_name} is not exported by src/worker/index.js`);
  }
});
