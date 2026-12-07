import {test} from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {mkdtempSync, readFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {fileURLToPath} from 'node:url';
import path from 'node:path';

// The real cycle, on the two mistakes that actually happened, through the command line the worker
// will call. No fixtures, no network.
const script = fileURLToPath(new URL('./hermes_memory.py', import.meta.url));
const folder = mkdtempSync(path.join(tmpdir(), 'hermes-memory-'));
const db = path.join(folder, 'memory.sqlite3');
const project = 'khaled-najm';
const ayah = {
  scope: 'narration.py',
  symptom: 'الآية اتكتبت «كمثل» بدل «كمثله» في ترجمة الشورت',
  cause: 'الترجمة اتعملت من الذاكرة مش من مصدر قرآني',
  fix: 'كل آية تتراجع حرف بحرف من api.alquran.cloud بالتشكيل الكامل'
};
const ayahElsewhere = {
  scope: 'film_workflow.py',
  fix: 'نص الترجمة بيتولد من ملف النص، فلازم يتصحح قبل الحرق مش بعد الترميز'
};
const title = {
  scope: 'youtube-studio-title',
  subject: 'عنوان الحلقة ٧٢: «مجلس قراءة وشرح صحيح مسلم 7» اتصحح لـ«... 72»',
  detail: 'العنوان المنشور كان فيه 7 بدل 72، والتصحيح قرار محمد مش قرار الوكيل',
  actor: 'محمد'
};

function run(args) {
  const result = spawnSync('python3', [script, '--db', db, '--project', project, ...args], {encoding: 'utf8', timeout: 20000});
  assert.equal(result.status, 0, result.stderr);
  return JSON.parse(result.stdout.trim());
}
const rememberAyah = (scope, fix, cause) => run(['--remember-error', '--scope', scope, '--symptom', ayah.symptom,
  '--cause', cause === undefined ? ayah.cause : cause, '--fix', fix]);

test('a stored error is found by its full fingerprint, and another fingerprint finds nothing', () => {
  const stored = rememberAyah(ayah.scope, ayah.fix);
  assert.equal(stored.status, 'stored');
  assert.match(stored.fingerprint, /^[0-9a-f]{32}$/);
  assert.equal(stored.scope, ayah.scope);

  const found = run(['--lookup', '--scope', ayah.scope, '--symptom', ayah.symptom]);
  assert.equal(found.found, true);
  assert.equal(found.match_kind, 'fingerprint');
  assert.equal(found.error.fix, ayah.fix);
  assert.equal(found.error.scope, ayah.scope);

  const other = run(['--lookup', '--fingerprint', '0'.repeat(32)]);
  assert.equal(other.status, 'ok');
  assert.equal(other.found, false);
  assert.equal(other.match_kind, 'none');
  assert.equal(other.error, null);
});

test('repeating the same mistake strengthens one entry instead of duplicating it', () => {
  rememberAyah(ayah.scope, ayah.fix);
  const again = rememberAyah(ayah.scope, ayah.fix);
  assert.equal(again.status, 'updated');
  const found = run(['--lookup', '--scope', ayah.scope, '--symptom', ayah.symptom]);
  assert.equal(found.error.hits, 3);
  assert.equal(run(['--recall']).errors.length, 1);
});

test('the same symptom in another file is a separate entry with its own fix', () => {
  const stored = rememberAyah(ayahElsewhere.scope, ayahElsewhere.fix, 'الحرق بياخد النص من ملف تاني');
  assert.equal(stored.status, 'stored');

  const here = run(['--lookup', '--scope', ayah.scope, '--symptom', ayah.symptom]);
  assert.equal(here.match_kind, 'fingerprint');
  assert.equal(here.error.scope, ayah.scope);
  assert.equal(here.error.fix, ayah.fix);

  const there = run(['--lookup', '--scope', ayahElsewhere.scope, '--symptom', ayah.symptom]);
  assert.equal(there.match_kind, 'fingerprint');
  assert.equal(there.error.scope, ayahElsewhere.scope);
  assert.equal(there.error.fix, ayahElsewhere.fix);

  const recalled = run(['--recall']);
  assert.equal(recalled.errors.length, 2, 'two scopes, two entries');
  assert.deepEqual(recalled.errors.map((row) => row.scope).sort(), [ayah.scope, ayahElsewhere.scope].sort());
});

test('an unknown scope still surfaces the same symptom, with the scope it came from', () => {
  const other = run(['--lookup', '--scope', 'hyperframes_mcp.py', '--symptom', ayah.symptom]);
  assert.equal(other.found, true);
  assert.equal(other.match_kind, 'symptom', 'the full fingerprint missed, the symptom matched');
  assert.equal(other.error.scope, ayah.scope, 'the stronger entry is the one returned');
  assert.equal(other.error.fix, ayah.fix);

  const nothing = run(['--lookup', '--scope', 'hyperframes_mcp.py', '--symptom', 'مشكلة تانية خالص في مكان تاني']);
  assert.equal(nothing.status, 'ok');
  assert.equal(nothing.found, false);
  assert.equal(nothing.match_kind, 'none');
});

test('the episode-72 title is stored as a decision in the Studio title step, with who decided and when', () => {
  const stored = run(['--remember-decision', '--scope', title.scope, '--subject', title.subject,
    '--detail', title.detail, '--actor', title.actor]);
  assert.equal(stored.status, 'stored');
  assert.equal(stored.scope, title.scope);
  const decision = run(['--recall']).decisions.find((row) => row.subject === title.subject);
  assert.ok(decision, 'the decision is in the bounded read');
  assert.equal(decision.actor, title.actor);
  assert.equal(decision.scope, title.scope);
  assert.match(decision.updated_at, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/);
});

test('--export writes memory.md with both scopes and both entries', () => {
  const target = path.join(folder, 'memory.md');
  const exported = run(['--export', target]);
  assert.equal(exported.status, 'exported');
  const text = readFileSync(target, 'utf8');
  assert.match(text, /api\.alquran\.cloud/);
  assert.match(text, /\[narration\.py\]/);
  assert.match(text, /\[youtube-studio-title\]/);
  assert.match(text, /decided by: محمد/);
});

test('a lookup stays well under 10 ms', () => {
  const bench = `
import sys, time
sys.path.insert(0, ${JSON.stringify(path.dirname(script))})
import hermes_memory as memory
value = memory.fingerprint(${JSON.stringify(ayah.symptom)}, ${JSON.stringify(ayah.scope)})
memory.recall(${JSON.stringify(project)}, fingerprint_value=value, db=${JSON.stringify(db)})
start = time.perf_counter()
for _ in range(200):
    memory.recall(${JSON.stringify(project)}, fingerprint_value=value, db=${JSON.stringify(db)})
print((time.perf_counter() - start) / 200 * 1000)
`;
  const result = spawnSync('python3', ['-c', bench], {encoding: 'utf8', timeout: 20000});
  assert.equal(result.status, 0, result.stderr);
  const average = Number(result.stdout.trim());
  assert.ok(Number.isFinite(average), 'the benchmark printed a number');
  assert.ok(average < 10, 'average lookup was ' + average.toFixed(3) + ' ms');
});

test('the symptom fallback stays fast too', () => {
  const bench = `
import sys, time
sys.path.insert(0, ${JSON.stringify(path.dirname(script))})
import hermes_memory as memory
memory.recall(${JSON.stringify(project)}, symptom=${JSON.stringify(ayah.symptom)}, scope='hyperframes_mcp.py', db=${JSON.stringify(db)})
start = time.perf_counter()
for _ in range(50):
    memory.recall(${JSON.stringify(project)}, symptom=${JSON.stringify(ayah.symptom)}, scope='hyperframes_mcp.py', db=${JSON.stringify(db)})
print((time.perf_counter() - start) / 50 * 1000)
`;
  const result = spawnSync('python3', ['-c', bench], {encoding: 'utf8', timeout: 20000});
  assert.equal(result.status, 0, result.stderr);
  const average = Number(result.stdout.trim());
  assert.ok(average < 10, 'average fallback lookup was ' + average.toFixed(3) + ' ms');
});

test('a memory that cannot be written or read never fails the task', () => {
  const broken = mkdtempSync(path.join(tmpdir(), 'hermes-memory-broken-'));
  const call = (args) => {
    const result = spawnSync('python3', [script, '--db', broken, '--project', project, ...args], {encoding: 'utf8', timeout: 20000});
    assert.equal(result.status, 0, 'the command still exits zero');
    return JSON.parse(result.stdout.trim());
  };
  assert.equal(call(['--remember-error', '--scope', 'narration.py', '--symptom', 'x', '--fix', 'y']).status, 'unavailable');
  const lookup = call(['--lookup', '--scope', 'narration.py', '--symptom', 'x']);
  assert.equal(lookup.status, 'unavailable');
  assert.equal(lookup.found, false);
  assert.equal(call(['--recall']).status, 'unavailable');
});

test('a memory file written before scope existed still opens and keeps its entries', () => {
  const oldDb = path.join(folder, 'old.sqlite3');
  const build = `import sqlite3, sys
conn = sqlite3.connect(sys.argv[1])
conn.executescript("""CREATE TABLE entries(id INTEGER PRIMARY KEY, kind TEXT NOT NULL, project TEXT NOT NULL, fingerprint TEXT,
 subject TEXT NOT NULL, detail TEXT NOT NULL DEFAULT '', cause TEXT NOT NULL DEFAULT '', fix TEXT NOT NULL DEFAULT '',
 actor TEXT NOT NULL DEFAULT '', hits INTEGER NOT NULL DEFAULT 1, created_at TEXT NOT NULL, updated_at TEXT NOT NULL);""")
conn.execute("INSERT INTO entries(kind,project,fingerprint,subject,cause,fix,created_at,updated_at) VALUES('error',?,'deadbeef','قديم','c','f','2026-12-07T00:00:00Z','2026-12-07T00:00:00Z')", (sys.argv[2],))
conn.commit()`;
  const built = spawnSync('python3', ['-c', build, oldDb, project], {encoding: 'utf8', timeout: 20000});
  assert.equal(built.status, 0, built.stderr);

  const recalled = JSON.parse(spawnSync('python3', [script, '--db', oldDb, '--project', project, '--recall'],
    {encoding: 'utf8', timeout: 20000}).stdout.trim());
  assert.equal(recalled.status, 'ok', 'the old file is migrated, not rejected');
  assert.equal(recalled.errors.length, 1);
  assert.equal(recalled.errors[0].scope, '');

  const added = JSON.parse(spawnSync('python3', [script, '--db', oldDb, '--project', project, '--scope', 'narration.py',
    '--remember-error', '--symptom', 'جديد', '--fix', 'حل'], {encoding: 'utf8', timeout: 20000}).stdout.trim());
  assert.equal(added.status, 'stored');
  assert.equal(added.scope, 'narration.py');
});
