import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';

const workflowsDir = new URL('../../.github/workflows/', import.meta.url);
const EXACT_VERSION = /^\d+\.\d+\.\d+$/;

async function workflowFiles() {
  const names = (await readdir(workflowsDir)).filter((name) => name.endsWith('.yml') || name.endsWith('.yaml'));
  return Promise.all(names.map(async (name) => ({ name, text: await readFile(new URL(name, workflowsDir), 'utf8') })));
}

// Every deploy step runs wrangler with the Cloudflare token in its environment, so a floating
// version ("wrangler@4", "wrangler@latest") hands production to whatever npm publishes next: the
// token is in the same process, and nothing in the run would notice a different tool. One exact
// version, the same one in every workflow, is what keeps that fixed. A major-only pin is not
// enough, and neither is pinning an action to a commit: wrangler-action installs its own wrangler
// and defaults to the "4" tag, so it needs wranglerVersion too.
test('every workflow runs one exact pinned wrangler version', async () => {
  const versions = new Set();
  for (const { name, text } of await workflowFiles()) {
    for (const match of text.matchAll(/wrangler@([^\s"'`,)]+)/g)) {
      assert.match(match[1], EXACT_VERSION, `${name} runs wrangler@${match[1]}; pin a full version such as 4.176.0`);
      versions.add(match[1]);
    }
    for (const match of text.matchAll(/^\s*wranglerVersion:\s*(\S+)$/gm)) {
      assert.match(match[1], EXACT_VERSION, `${name} sets wranglerVersion: ${match[1]}; pin a full version`);
      versions.add(match[1]);
    }
  }
  assert.ok(versions.size > 0, 'no wrangler version found in the workflows');
  assert.equal(versions.size, 1, `workflows pin different wrangler versions: ${[...versions].join(', ')}`);
});

// Worker values are written into a throwaway config file that the step deletes: --var puts them on
// the runner's command line, where any process on the machine can read them, and wrangler prints
// plain-text vars in its deploy output, which is a public log on a public repository. The action's
// vars: input builds the same --var, so it is refused as well.
test('no workflow passes a Worker value on a command line', async () => {
  for (const { name, text } of await workflowFiles()) {
    assert.doesNotMatch(text, /--var[\s=]/, `${name} passes a Worker value with --var; write it into a config file instead`);
    assert.doesNotMatch(text, /^\s*vars:\s*$/m, `${name} uses the action's vars: input, which passes values with --var`);
    for (const line of text.split('\n')) {
      if (/^\s*(run:|command:)/.test(line)) {
        assert.doesNotMatch(line, /\$\{\{\s*secrets\./, `${name} puts a secret straight into a command line`);
      }
    }
  }
});

// The throwaway configs are written from secrets inside the job. If one were ever left behind by a
// failed run and committed, the deploy values would land in the repository.
test('the throwaway deploy configs can never be committed', async () => {
  const ignore = await readFile(new URL('../../.gitignore', import.meta.url), 'utf8');
  for (const name of ['.wrangler.deploy.jsonc', '.wrangler.preview.deploy.jsonc']) {
    assert.ok(ignore.split('\n').includes(name), `${name} holds deploy values and must be listed in .gitignore`);
  }
});
