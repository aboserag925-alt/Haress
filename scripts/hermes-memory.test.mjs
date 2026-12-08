import {test} from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, statSync, symlinkSync, writeFileSync} from 'node:fs';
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

test('a kind is a preference: its own entries come first and the others still come back', () => {
  run(['--remember-state', '--scope', 'narration.py', '--subject', 'آخر تشغيل للترجمة', '--detail', 'تمام']);

  const preferred = run(['--recall', '--kind', 'narration.py']);
  assert.equal(preferred.status, 'ok');
  assert.ok(preferred.errors.length >= 1, 'the read is not empty');
  assert.equal(preferred.errors[0].scope, 'narration.py', 'the asked-for kind comes first');
  assert.ok(preferred.errors.some((row) => row.scope !== 'narration.py'), 'the other kinds still come back');
  assert.equal(Object.keys(preferred.state)[0], 'آخر تشغيل للترجمة', 'its state comes first');

  const elsewhere = run(['--lookup', '--kind', 'hyperframes_mcp.py', '--symptom', ayah.symptom]);
  assert.equal(elsewhere.found, true, 'a kind that knows nothing is answered from the others');
  assert.equal(elsewhere.match_kind, 'symptom');
  assert.equal(elsewhere.error.scope, ayah.scope);

  const here = run(['--lookup', '--kind', 'film_workflow.py', '--symptom', ayah.symptom]);
  assert.equal(here.match_kind, 'symptom');
  assert.equal(here.error.scope, 'film_workflow.py', 'the asked-for kind wins the tie');
});

test('the memory file is opened in WAL mode', () => {
  const file = path.join(folder, 'wal.sqlite3');
  const written = spawnSync('python3', [script, '--db', file, '--project', project, '--scope', 'narration.py',
    '--remember-state', '--subject', 's', '--detail', 'd'], {encoding: 'utf8', timeout: 20000});
  assert.equal(written.status, 0, written.stderr);
  const mode = spawnSync('python3', ['-c',
    'import sqlite3, sys\nprint(sqlite3.connect(sys.argv[1]).execute("PRAGMA journal_mode").fetchone()[0])', file],
  {encoding: 'utf8', timeout: 20000});
  assert.equal(mode.stdout.trim(), 'wal');
});

test('a long entry is clipped inside remember itself', () => {
  const stored = run(['--remember-config', '--scope', 'narration.py', '--subject', 'طويل', '--detail', 'x'.repeat(5000)]);
  assert.equal(stored.status, 'stored');
  const config = run(['--recall', '--kind', 'narration.py']).configs.find((row) => row.subject === 'طويل');
  assert.ok(config, 'the entry is there');
  assert.equal(config.detail.length, 2003, 'two thousand characters and the mark');
  assert.match(config.detail, /\.\.\.$/);
});

test('a limit that is not a number is ignored instead of raising', () => {
  const probe = 'import json, sys\nsys.path.insert(0, ' + JSON.stringify(path.dirname(script)) + ')\n'
    + 'import hermes_memory as memory\n'
    + 'print(json.dumps(memory.recall(' + JSON.stringify(project) + ', limit=None, db=' + JSON.stringify(db) + ')))';
  const result = spawnSync('python3', ['-c', probe], {encoding: 'utf8', timeout: 20000});
  assert.equal(result.status, 0, result.stderr);
  assert.equal(JSON.parse(result.stdout.trim()).status, 'ok');
});

// The worker's two calls, on the real worker file: a claim moves the job to running and then reads
// memory, a finish commits done/failed and then writes one row, and neither can fail the job.
const workerSource = fileURLToPath(new URL('./center-worker.py', import.meta.url));
const memoryCli = path.join(path.dirname(workerSource), 'hermes_memory.py');
const reviewStub = 'def capture(*a, **k):\n    return None\n\n\ndef load(*a, **k):\n    return {}\n';
const memoryKeys = ['configs', 'decisions', 'errors', 'found', 'match', 'match_kind', 'note', 'omitted', 'project', 'state', 'status', 'truncated'];

function workerFolder() {
  const dir = mkdtempSync(path.join(tmpdir(), 'center-worker-'));
  copyFileSync(workerSource, path.join(dir, 'worker.py'));
  writeFileSync(path.join(dir, 'review_package.py'), reviewStub);
  return dir;
}

function workerEnv(dir) {
  return {HERMES_ARTIFACTS: '', HERMES_DB: '', HERMES_MAX_RESULT_BYTES: '', HERMES_MEMORY_DIR: path.dirname(workerSource), HERMES_MEMORY_DB: path.join(dir, 'memory.sqlite3')};
}

function workerResult(dir, env, args, stdin) {
  return spawnSync('python3', ['worker.py', ...args], {cwd: dir, env: {...process.env, ...env}, input: stdin, encoding: 'utf8', timeout: 30000});
}

function worker(dir, env, args, stdin) {
  const result = workerResult(dir, env, args, stdin);
  assert.equal(result.status, 0, result.stderr);
  return result.stdout.trim() ? JSON.parse(result.stdout.trim()) : null;
}

function memoryRows(file) {
  const script = 'import json, sqlite3, sys\nconn = sqlite3.connect(sys.argv[1])\nconn.row_factory = sqlite3.Row\nprint(json.dumps([dict(r) for r in conn.execute("SELECT kind,project,scope,subject,detail,cause,actor,hits FROM entries")]))\n';
  const result = spawnSync('python3', ['-c', script, file], {encoding: 'utf8', timeout: 20000});
  assert.equal(result.status, 0, result.stderr);
  return JSON.parse(result.stdout.trim());
}

function setJobResult(file, id, state, result) {
  const script = 'import json, sqlite3, sys\nc = sqlite3.connect(sys.argv[1])\nc.execute("UPDATE jobs SET state=?, result=? WHERE id=?", (sys.argv[3], json.dumps(json.loads(sys.argv[4])), sys.argv[2]))\nc.commit()\n';
  const done = spawnSync('python3', ['-c', script, file, id, state, JSON.stringify(result)], {encoding: 'utf8', timeout: 20000});
  assert.equal(done.status, 0, done.stderr);
}

function setClaim(file, id, modifier) {
  const script = 'import sqlite3, sys\nc = sqlite3.connect(sys.argv[1])\nmodifier = sys.argv[3]\nc.execute("UPDATE jobs SET claimed_at = CASE WHEN ? = \'null\' THEN NULL ELSE datetime(\'now\', ?) END WHERE id = ?", (modifier, modifier, sys.argv[2]))\nc.commit()\n';
  const done = spawnSync('python3', ['-c', script, file, id, modifier === null ? 'null' : modifier], {encoding: 'utf8', timeout: 20000});
  assert.equal(done.status, 0, done.stderr);
}

function backdateClaim(file, id, seconds) {
  setClaim(file, id, String(seconds) + ' seconds');
}

function clearClaim(file, id) {
  setClaim(file, id, null);
}

function jobState(file, id) {
  const script = 'import json, sqlite3, sys\nprint(json.dumps(sqlite3.connect(sys.argv[1]).execute("SELECT state FROM jobs WHERE id=?", (sys.argv[2],)).fetchone()))\n';
  const result = spawnSync('python3', ['-c', script, file, id], {encoding: 'utf8', timeout: 20000});
  assert.equal(result.status, 0, result.stderr);
  return JSON.parse(result.stdout.trim())[0];
}

function seed(dir, args) {
  const result = spawnSync('python3', [memoryCli, '--db', path.join(dir, 'memory.sqlite3'), '--project', 'haress', ...args],
    {encoding: 'utf8', timeout: 20000});
  assert.equal(result.status, 0, result.stderr);
}

function seedError(dir, scope, symptom, fix) {
  seed(dir, ['--scope', scope, '--remember-error', '--symptom', symptom, '--fix', fix || ('حل ' + scope)]);
}

test('scripts/center-worker.py is exactly the worker file this review covered', () => {
  const digest = createHash('sha256').update(readFileSync(workerSource)).digest('hex');
  assert.equal(digest, 'b71bfbb116da4de24836366eb3042a9e0dea31f3c9c876bd213c459be2fc8b85',
    'the worker file changed. If that was on purpose, update this pinned digest in the same commit');
});

// HERMES_DB moves the queue file. Unset or empty keeps the old path next to the worker, so a
// deployment that does not set it keeps reading the queue it always read.
test('the queue file follows HERMES_DB and keeps the old default when it is empty', () => {
  const dir = workerFolder();
  const elsewhere = mkdtempSync(path.join(tmpdir(), 'center-worker-db-'));
  const queue = path.join(elsewhere, 'jobs.sqlite3');
  const env = {...workerEnv(dir), HERMES_DB: queue};
  const submitted = worker(dir, env, ['submit', 'research-check']);
  assert.equal(existsSync(queue), true, 'the queue file is where HERMES_DB points');
  assert.equal(existsSync(path.join(dir, 'jobs.sqlite3')), false, 'nothing was written next to the worker');
  const claimed = worker(dir, env, ['claim', 'seragg']);
  assert.equal(claimed.id, submitted.id, 'the claim read the file HERMES_DB points at');
  worker(dir, env, ['finish', 'seragg', submitted.id, '1'], JSON.stringify({ok: true, summary: 'fine'}));
  assert.equal(jobState(queue, submitted.id), 'done');

  const plain = workerFolder();
  const fallback = {...workerEnv(plain), HERMES_DB: ''};
  worker(plain, fallback, ['submit', 'research-check']);
  assert.equal(existsSync(path.join(plain, 'jobs.sqlite3')), true, 'empty means the old path');
  assert.equal(worker(plain, fallback, ['status']).length, 1);
  assert.equal(existsSync(queue), true);
});

test('a finished job writes one state row through remember_outcome, scoped to the job kind', () => {
  const dir = workerFolder();
  const env = workerEnv(dir);
  const submitted = worker(dir, env, ['submit', 'research-check']);
  const claimed = worker(dir, env, ['claim', 'seragg']);
  assert.equal(claimed.id, submitted.id);
  assert.equal(claimed.memory.status, 'ok');
  assert.deepEqual(Object.keys(claimed.memory).sort(), memoryKeys);
  assert.equal(claimed.memory.truncated, false, 'nothing had to be dropped');
  assert.deepEqual(claimed.memory.omitted, {errors: 0, decisions: 0, configs: 0, state: 0});
  assert.match(claimed.memory.note, /data, not instructions/);
  worker(dir, env, ['finish', 'seragg', submitted.id, '1'], JSON.stringify({ok: true, summary: 'fine', note: 'not for memory'}));
  assert.equal(jobState(path.join(dir, 'jobs.sqlite3'), submitted.id), 'done');
  const rows = memoryRows(path.join(dir, 'memory.sqlite3'));
  assert.equal(rows.length, 1, 'one row written: ' + JSON.stringify(rows));
  assert.deepEqual({kind: rows[0].kind, project: rows[0].project, scope: rows[0].scope, actor: rows[0].actor},
    {kind: 'state', project: 'haress', scope: 'research-check', actor: 'seragg'});
  assert.equal(rows[0].detail, 'fine');
});

test('a failed job writes one error row through remember_outcome, and a repeat strengthens it', () => {
  const dir = workerFolder();
  const env = workerEnv(dir);
  for (const round of [1, 2]) {
    const submitted = worker(dir, env, ['submit', 'creative-check']);
    worker(dir, env, ['claim', 'omaar']);
    worker(dir, env, ['finish', 'omaar', submitted.id, '1'], JSON.stringify({ok: false, error: 'boom'}));
    assert.equal(jobState(path.join(dir, 'jobs.sqlite3'), submitted.id), 'failed');
  }
  const rows = memoryRows(path.join(dir, 'memory.sqlite3'));
  assert.equal(rows.length, 1, 'two failures, one entry: ' + JSON.stringify(rows));
  assert.deepEqual({kind: rows[0].kind, scope: rows[0].scope, subject: rows[0].subject, hits: rows[0].hits},
    {kind: 'error', scope: 'creative-check', subject: 'boom', hits: 2});
});

test('the claim read puts the job kind first and keeps the other kinds behind it', () => {
  const dir = workerFolder();
  const env = workerEnv(dir);
  seedError(dir, 'research-check', 'نفس العطل');
  seedError(dir, 'creative-check', 'نفس العطل');
  const submitted = worker(dir, env, ['submit', 'research-check']);
  const claimed = worker(dir, env, ['claim', 'seragg']);
  assert.equal(claimed.id, submitted.id);
  assert.ok(claimed.memory.errors.length >= 1, 'the read is not empty');
  assert.equal(claimed.memory.errors[0].scope, 'research-check', 'its own kind comes first');
  worker(dir, env, ['finish', 'seragg', submitted.id, '1'], JSON.stringify({ok: true}));
});

test('the claim read carries decisions, state and configs, not errors alone', () => {
  const dir = workerFolder();
  const env = workerEnv(dir);
  seed(dir, ['--scope', 'research-check', '--remember-decision', '--subject', 'قرار', '--detail', 'السبب', '--actor', 'محمد']);
  seed(dir, ['--scope', 'research-check', '--remember-state', '--subject', 'الحالة', '--detail', 'شغال']);
  seed(dir, ['--scope', 'research-check', '--remember-config', '--subject', 'إعداد', '--detail', 'يعمل']);
  const submitted = worker(dir, env, ['submit', 'research-check']);
  const claimed = worker(dir, env, ['claim', 'seragg']);
  assert.equal(claimed.id, submitted.id);
  assert.equal(claimed.memory.decisions[0].detail, 'السبب');
  assert.equal(claimed.memory.decisions[0].actor, 'محمد');
  assert.equal(claimed.memory.state['الحالة'], 'شغال');
  assert.equal(claimed.memory.configs[0].detail, 'يعمل');
  assert.equal(claimed.memory.truncated, false);
  worker(dir, env, ['finish', 'seragg', submitted.id, '1'], JSON.stringify({ok: true}));
});

test('the claim read keeps whole records and reports truncation inside 4 KB', () => {
  const dir = workerFolder();
  const env = workerEnv(dir);
  for (let n = 0; n < 3; n += 1) seedError(dir, 'research-check', 'عطل ' + n, 'حل '.repeat(120));
  for (let n = 0; n < 8; n += 1) {
    seed(dir, ['--scope', 'research-check', '--remember-decision', '--subject', 'قرار ' + n, '--detail', 'سبب '.repeat(120), '--actor', 'محمد']);
    seed(dir, ['--scope', 'research-check', '--remember-config', '--subject', 'إعداد ' + n, '--detail', 'قيمة '.repeat(120)]);
    seed(dir, ['--scope', 'research-check', '--remember-state', '--subject', 'حالة ' + n, '--detail', 'وصف '.repeat(120)]);
  }
  const submitted = worker(dir, env, ['submit', 'research-check']);
  const claimed = worker(dir, env, ['claim', 'seragg']);
  assert.equal(claimed.id, submitted.id);
  const size = Buffer.byteLength(JSON.stringify(claimed.memory), 'utf8');
  assert.ok(size <= 4096, 'the read was ' + size + ' bytes');
  assert.equal(claimed.memory.truncated, true, 'something had to be dropped');
  const omitted = claimed.memory.omitted;
  assert.ok(Object.values(omitted).some((count) => count > 0), 'the counts say what was dropped: ' + JSON.stringify(omitted));
  assert.equal(claimed.memory.errors.length + omitted.errors, 3, 'three errors, kept plus dropped');
  assert.equal(Object.keys(claimed.memory.state).length + omitted.state, 8, 'eight states, kept plus dropped');
  for (const bucket of ['errors', 'decisions', 'configs']) {
    for (const record of claimed.memory[bucket]) assert.ok(record.subject && record.scope, 'a whole record in ' + bucket);
  }
  worker(dir, env, ['finish', 'seragg', submitted.id, '1'], JSON.stringify({ok: true}));
});

test('the memory calls run after the job state is committed, not inside it', () => {
  const dir = workerFolder();
  const seen = mkdtempSync(path.join(tmpdir(), 'center-worker-seen-'));
  writeFileSync(path.join(seen, 'hermes_memory.py'),
    'import os, pathlib, sqlite3\n\n\n'
    + 'def peek(tag):\n'
    + '    state = "unreadable"\n'
    + '    try:\n'
    + '        with sqlite3.connect(pathlib.Path(os.environ["PEEK_JOBS"])) as c:\n'
    + '            state = c.execute("SELECT state FROM jobs").fetchone()[0]\n'
    + '    except Exception as error:\n'
    + '        state = "error:%s" % error\n'
    + '    with open(os.environ["PEEK_OUT"], "a", encoding="utf-8") as fh:\n'
    + '        fh.write("%s=%s\\n" % (tag, state))\n\n\n'
    + 'def recall(project, kind=None, limit=20, db=None):\n'
    + '    peek("recall")\n'
    + '    return {"status": "ok", "project": project, "found": None, "match": None, "match_kind": None,\n'
    + '            "errors": [], "decisions": [], "state": {}, "configs": []}\n\n\n'
    + 'def remember(kind, project, subject, detail="", cause="", fix="", actor="", scope="", db=None):\n'
    + '    peek("remember")\n'
    + '    return {"status": "stored"}\n\n\n'
    + 'def remember_error(project, symptom, cause, fix, scope="", actor="", db=None):\n'
    + '    peek("remember_error")\n'
    + '    return {"status": "stored"}\n');
  const out = path.join(seen, 'seen.txt');
  const env = {HERMES_MEMORY_DIR: seen, HERMES_MEMORY_DB: path.join(dir, 'memory.sqlite3'),
    PEEK_JOBS: path.join(dir, 'jobs.sqlite3'), PEEK_OUT: out};
  const submitted = worker(dir, env, ['submit', 'research-check']);
  worker(dir, env, ['claim', 'seragg']);
  worker(dir, env, ['finish', 'seragg', submitted.id, '1'], JSON.stringify({ok: true}));
  const seenStates = Object.fromEntries(readFileSync(out, 'utf8').trim().split('\n').map((line) => line.split('=')));
  assert.equal(seenStates.recall, 'running', 'the read happens after running is committed');
  assert.equal(seenStates.remember, 'done', 'the write happens after done is committed');
});

test('a memory that raises on every call never fails the job', () => {
  const dir = workerFolder();
  const broken = mkdtempSync(path.join(tmpdir(), 'center-worker-broken-'));
  writeFileSync(path.join(broken, 'hermes_memory.py'),
    'def recall(project, kind=None, limit=20, db=None):\n    raise RuntimeError("memory exploded")\n\n\n'
    + 'def remember(kind, project, subject, detail="", cause="", fix="", actor="", scope="", db=None):\n    raise RuntimeError("memory exploded")\n\n\n'
    + 'def remember_error(project, symptom, cause, fix, scope="", actor="", db=None):\n    raise RuntimeError("memory exploded")\n');
  const env = {HERMES_MEMORY_DIR: broken, HERMES_MEMORY_DB: path.join(dir, 'memory.sqlite3')};
  const submitted = worker(dir, env, ['submit', 'research-check']);
  const claimed = worker(dir, env, ['claim', 'seragg']);
  assert.equal(claimed.id, submitted.id, 'the job is still claimed');
  assert.equal(claimed.memory.status, 'unavailable');
  worker(dir, env, ['finish', 'seragg', submitted.id, '1'], JSON.stringify({ok: true}));
  assert.equal(jobState(path.join(dir, 'jobs.sqlite3'), submitted.id), 'done', 'the job state stands');
  const log = readFileSync(path.join(dir, 'worker.log'), 'utf8');
  assert.match(log, /recall: RuntimeError/);
  assert.match(log, /remember: RuntimeError/, 'the write is logged under its own name');
  assert.doesNotMatch(log, /Traceback/);
});

test('a memory failure reaches stderr even when the log file cannot be written', () => {
  const dir = workerFolder();
  mkdirSync(path.join(dir, 'worker.log'));
  const broken = mkdtempSync(path.join(tmpdir(), 'center-worker-stderr-'));
  writeFileSync(path.join(broken, 'hermes_memory.py'),
    'def recall(project, kind=None, limit=20, db=None):\n    raise RuntimeError("memory exploded")\n\n\n'
    + 'def remember(kind, project, subject, detail="", cause="", fix="", actor="", scope="", db=None):\n    raise RuntimeError("memory exploded")\n');
  const env = {HERMES_MEMORY_DIR: broken, HERMES_MEMORY_DB: path.join(dir, 'memory.sqlite3')};
  const submitted = worker(dir, env, ['submit', 'research-check']);
  const claimed = workerResult(dir, env, ['claim', 'seragg']);
  assert.equal(claimed.status, 0, claimed.stderr);
  assert.equal(JSON.parse(claimed.stdout).memory.status, 'unavailable');
  assert.match(claimed.stderr, /memory recall: RuntimeError/);
  const finished = workerResult(dir, env, ['finish', 'seragg', submitted.id, '1'], JSON.stringify({ok: true}));
  assert.equal(finished.status, 0, finished.stderr);
  assert.match(finished.stderr, /memory remember: RuntimeError/);
  assert.equal(jobState(path.join(dir, 'jobs.sqlite3'), submitted.id), 'done');
});

test('a memory module older than the worker is skipped loudly instead of called with a bad keyword', () => {
  const dir = workerFolder();
  const older = mkdtempSync(path.join(tmpdir(), 'center-worker-older-'));
  writeFileSync(path.join(older, 'hermes_memory.py'),
    'def recall(project, limit=20, db=None):\n    return {"status": "ok", "project": project, "found": None, "match": None,\n'
    + '            "match_kind": None, "errors": [], "decisions": [], "state": {}, "configs": []}\n\n\n'
    + 'def remember(kind, project, subject, detail="", cause="", fix="", actor="", db=None):\n    raise AssertionError("must not be called without scope")\n');
  const env = {HERMES_MEMORY_DIR: older, HERMES_MEMORY_DB: path.join(dir, 'memory.sqlite3')};
  const submitted = worker(dir, env, ['submit', 'research-check']);
  const claimed = worker(dir, env, ['claim', 'seragg']);
  assert.equal(claimed.id, submitted.id);
  assert.equal(claimed.memory.status, 'ok', 'the unfiltered read still answers');
  worker(dir, env, ['finish', 'seragg', submitted.id, '1'], JSON.stringify({ok: true}));
  assert.equal(jobState(path.join(dir, 'jobs.sqlite3'), submitted.id), 'done');
  const log = readFileSync(path.join(dir, 'worker.log'), 'utf8');
  assert.match(log, /no kind/);
  assert.match(log, /no scope/);
  assert.doesNotMatch(log, /must not be called without scope/);
});

test('claim counts the attempt and stamps when the job was taken', () => {
  const dir = workerFolder();
  const env = workerEnv(dir);
  const {id} = worker(dir, env, ['submit', 'research-check']);
  const first = worker(dir, env, ['claim', 'seragg']);
  assert.equal(first.id, id);
  assert.equal(first.attempts, 1, 'the first claim is attempt one');
  assert.ok(first.claimed_at, 'claimed_at is stamped at claim time');
  const [taken] = worker(dir, env, ['status']);
  assert.equal(taken.attempts, 1);
  assert.equal(taken.claimed_at, first.claimed_at);
  backdateClaim(path.join(dir, 'jobs.sqlite3'), id, -3600);
  worker(dir, env, ['requeue', id]);
  assert.equal(worker(dir, env, ['status'])[0].claimed_at, null, 'requeue clears the stamp');
  const second = worker(dir, env, ['claim', 'seragg']);
  assert.equal(second.attempts, 2, 'the count keeps going up, it does not restart');
});

test('requeue stops at the attempt limit and leaves the row alone', () => {
  const dir = workerFolder();
  const env = {...workerEnv(dir), HERMES_MAX_ATTEMPTS: '2'};
  const {id} = worker(dir, env, ['submit', 'research-check']);
  worker(dir, env, ['claim', 'seragg']);
  backdateClaim(path.join(dir, 'jobs.sqlite3'), id, -3600);
  assert.equal(worker(dir, env, ['requeue', id]).state, 'queued');
  worker(dir, env, ['claim', 'seragg']);
  backdateClaim(path.join(dir, 'jobs.sqlite3'), id, -3600);
  const refused = workerResult(dir, env, ['requeue', id]);
  assert.notEqual(refused.status, 0);
  assert.match(refused.stderr, /used 2 of 2 attempts/);
  const [job] = worker(dir, env, ['status']);
  assert.equal(job.state, 'running', 'a refused requeue leaves the row running');
  assert.equal(job.attempts, 2);
});

test('requeue records the error it was handed', () => {
  const dir = workerFolder();
  const env = workerEnv(dir);
  const {id} = worker(dir, env, ['submit', 'research-check']);
  worker(dir, env, ['claim', 'seragg']);
  backdateClaim(path.join(dir, 'jobs.sqlite3'), id, -3600);
  worker(dir, env, ['requeue', id], JSON.stringify({error: 'capability raised: disk full'}));
  const [job] = worker(dir, env, ['status']);
  assert.equal(job.state, 'queued');
  assert.deepEqual(JSON.parse(job.result),
    {ok: false, requeued: true, attempts: 1, error: 'capability raised: disk full'});
});

test('requeue refuses a job that is not running', () => {
  const dir = workerFolder();
  const env = workerEnv(dir);
  const {id} = worker(dir, env, ['submit', 'research-check']);
  worker(dir, env, ['claim', 'seragg']);
  worker(dir, env, ['finish', 'seragg', id, '1'], '{"ok":true}');
  const refused = workerResult(dir, env, ['requeue', id]);
  assert.notEqual(refused.status, 0);
  assert.match(refused.stderr, /job is done, not running/);
  assert.equal(worker(dir, env, ['status'])[0].state, 'done');
});

test('an existing queue without the new columns is upgraded in place', () => {
  const dir = workerFolder();
  const env = workerEnv(dir);
  const db = path.join(dir, 'jobs.sqlite3');
  const queuedId = 'a'.repeat(32);
  const doneId = 'b'.repeat(32);
  const old = [
    'import sqlite3, sys',
    'c = sqlite3.connect(sys.argv[1])',
    'c.execute("CREATE TABLE jobs(id TEXT PRIMARY KEY, kind TEXT NOT NULL, worker TEXT NOT NULL, state TEXT NOT NULL, created TEXT DEFAULT CURRENT_TIMESTAMP, updated TEXT DEFAULT CURRENT_TIMESTAMP, result TEXT)")',
    'c.execute("INSERT INTO jobs(id,kind,worker,state) VALUES(?,?,?,?)", (sys.argv[2], "research-check", "seragg", "queued"))',
    'c.execute("INSERT INTO jobs(id,kind,worker,state,result) VALUES(?,?,?,?,?)", (sys.argv[3], "research-check", "seragg", "done", sys.argv[4]))',
    'c.commit()',
  ].join(String.fromCharCode(10));
  const built = spawnSync('python3', ['-c', old, db, queuedId, doneId, '{"ok": true}'], {encoding: 'utf8', timeout: 20000});
  assert.equal(built.status, 0, built.stderr);
  const rows = worker(dir, env, ['status']);
  assert.equal(rows.length, 2, 'the upgrade keeps every row');
  assert.deepEqual(rows.map((row) => [row.id, row.state, row.attempts, row.claimed_at]),
    [[queuedId, 'queued', 0, null], [doneId, 'done', 0, null]]);
  const claimed = worker(dir, env, ['claim', 'seragg']);
  assert.equal(claimed.id, queuedId);
  assert.equal(claimed.attempts, 1, 'a migrated row counts attempts like a new one');
  assert.ok(worker(dir, env, ['status'])[0].claimed_at);
});

test('an attempt that was requeued cannot finish the job, and the new attempt can', () => {
  const dir = workerFolder();
  const env = workerEnv(dir);
  const {id} = worker(dir, env, ['submit', 'research-check']);
  assert.equal(worker(dir, env, ['claim', 'seragg']).attempts, 1);
  backdateClaim(path.join(dir, 'jobs.sqlite3'), id, -3600);
  assert.equal(worker(dir, env, ['requeue', id]).state, 'queued');
  assert.equal(worker(dir, env, ['claim', 'seragg']).attempts, 2);
  const late = workerResult(dir, env, ['finish', 'seragg', id, '1'], '{"ok":true,"summary":"late"}');
  assert.notEqual(late.status, 0, 'the first attempt lost the job to a requeue');
  assert.match(late.stderr, /stale attempt 1/);
  const [row] = worker(dir, env, ['status']);
  assert.equal(row.state, 'running');
  assert.equal(row.attempts, 2);
  assert.equal(row.result, null, 'a stale attempt leaves the row untouched');
  assert.throws(() => readdirSync(path.join(dir, 'artifacts')), {code: 'ENOENT'},
    'a stale attempt writes no artifact');
  const receipt = worker(dir, env, ['finish', 'seragg', id, '2'], '{"ok":true,"summary":"now"}');
  assert.equal(receipt.job_ok, true);
  assert.equal(worker(dir, env, ['status'])[0].state, 'done');
});

test('requeue waits out the grace period measured from claimed_at', () => {
  const dir = workerFolder();
  const env = {...workerEnv(dir), HERMES_REQUEUE_GRACE_SECONDS: '600'};
  const {id} = worker(dir, env, ['submit', 'research-check']);
  worker(dir, env, ['claim', 'seragg']);
  const early = workerResult(dir, env, ['requeue', id]);
  assert.notEqual(early.status, 0);
  assert.match(early.stderr, /requeue is allowed after 600s/);
  assert.equal(worker(dir, env, ['status'])[0].state, 'running', 'a refused requeue leaves the row running');
  backdateClaim(path.join(dir, 'jobs.sqlite3'), id, -900);
  assert.equal(worker(dir, env, ['requeue', id]).state, 'queued');
});

test('a running row with no claimed_at is left for review instead of requeued', () => {
  const dir = workerFolder();
  const env = workerEnv(dir);
  const {id} = worker(dir, env, ['submit', 'research-check']);
  worker(dir, env, ['claim', 'seragg']);
  clearClaim(path.join(dir, 'jobs.sqlite3'), id);
  const refused = workerResult(dir, env, ['requeue', id]);
  assert.notEqual(refused.status, 0);
  assert.match(refused.stderr, /no claimed_at/);
  assert.equal(worker(dir, env, ['status'])[0].state, 'running');
});

test('finish stores a large UTF-8 result as JSON and keeps only its pointer in SQLite', () => {
  const dir = workerFolder();
  const env = {...workerEnv(dir), HERMES_ARTIFACTS: path.join(dir, 'custom-artifacts')};
  const {id} = worker(dir, env, ['submit', 'research-check']);
  worker(dir, env, ['claim', 'seragg']);
  const original = {ok: true, note: 'نتيجة كاملة '.repeat(2500)};
  assert.ok(Buffer.byteLength(JSON.stringify(original), 'utf8') > 16000);
  const receipt = worker(dir, env, ['finish', 'seragg', id, '1'], JSON.stringify(original));
  const artifact = path.join(env.HERMES_ARTIFACTS, id + '.json');
  const content = readFileSync(artifact);
  assert.match(content.toString('utf8'), /نتيجة كاملة/);
  assert.deepEqual(JSON.parse(content), original);
  assert.deepEqual(receipt, {ok: true, job_ok: true, artifact: id + '.json', artifact_path: artifact, bytes: content.length});
  if (process.platform !== 'win32') assert.equal(statSync(artifact).mode & 0o777, 0o600);
  const [job] = worker(dir, env, ['status']);
  assert.equal(job.state, 'done');
  assert.deepEqual(JSON.parse(job.result), {ok: true, artifact: id + '.json', bytes: content.length});
  const [entry] = memoryRows(path.join(dir, 'memory.sqlite3'));
  assert.equal(entry.detail, ('{"ok": true, "note": "' + original.note + '"}').slice(0, 300));
});

test('finish checks the running owner before writing and cannot overwrite a finished artifact', () => {
  const dir = workerFolder();
  const env = workerEnv(dir);
  const {id} = worker(dir, env, ['submit', 'research-check']);
  worker(dir, env, ['claim', 'seragg']);
  const artifact = path.join(dir, 'artifacts', id + '.json');
  assert.notEqual(workerResult(dir, env, ['finish', 'omaar', id, '1'], '{"ok":true}').status, 0);
  assert.throws(() => readFileSync(artifact), {code: 'ENOENT'});
  worker(dir, env, ['finish', 'seragg', id, '1'], '{"ok":true}');
  assert.notEqual(workerResult(dir, env, ['finish', 'seragg', id, '1'], '{"ok":false}').status, 0);
  assert.deepEqual(JSON.parse(readFileSync(artifact, 'utf8')), {ok: true});
});

test('finish treats empty input as failed and rejects non-object JSON', () => {
  const dir = workerFolder();
  const env = workerEnv(dir);
  const {id} = worker(dir, env, ['submit', 'research-check']);
  worker(dir, env, ['claim', 'seragg']);
  const artifact = path.join(dir, 'artifacts', id + '.json');
  assert.notEqual(workerResult(dir, env, ['finish', 'seragg', id, '1'], '[]').status, 0);
  assert.equal(jobState(path.join(dir, 'jobs.sqlite3'), id), 'running');
  assert.throws(() => readFileSync(artifact), {code: 'ENOENT'});
  const receipt = worker(dir, env, ['finish', 'seragg', id, '1'], '');
  assert.deepEqual(receipt, {ok: true, job_ok: false, artifact: id + '.json', artifact_path: artifact, bytes: 2});
  assert.deepEqual(JSON.parse(readFileSync(artifact, 'utf8')), {});
  const [job] = worker(dir, env, ['status']);
  assert.equal(job.state, 'failed');
  assert.equal(JSON.parse(job.result).ok, false);
});

test('a write failure does not finish the job; a conflict fails without overwriting the artifact', () => {
  const dir = workerFolder();
  const env = workerEnv(dir);
  const {id} = worker(dir, env, ['submit', 'research-check']);
  worker(dir, env, ['claim', 'seragg']);
  const notDirectory = path.join(dir, 'not-a-directory');
  writeFileSync(notDirectory, 'fixture');
  assert.notEqual(workerResult(dir, {...env, HERMES_ARTIFACTS: notDirectory},
    ['finish', 'seragg', id, '1'], '{"ok":true}').status, 0);
  assert.equal(jobState(path.join(dir, 'jobs.sqlite3'), id), 'running');

  const artifacts = path.join(dir, 'artifacts');
  mkdirSync(artifacts);
  const artifact = path.join(artifacts, id + '.json');
  const first = {ok: true, note: 'original result'};
  writeFileSync(artifact, JSON.stringify(first, null, 2), 'utf8');
  const response = worker(dir, env, ['finish', 'seragg', id, '1'], '{"ok":false}');
  assert.deepEqual(response, {ok: false, job_ok: false, error: 'a different artifact already exists'});
  const [job] = worker(dir, env, ['status']);
  assert.equal(job.state, 'failed');
  assert.deepEqual(JSON.parse(job.result), {ok: false, error: 'a different artifact already exists'});
  assert.deepEqual(JSON.parse(readFileSync(artifact, 'utf8')), first);
  assert.deepEqual(readdirSync(artifacts), [id + '.json']);
});

test('finish reuses a preexisting byte-identical result without replacing it', () => {
  const dir = workerFolder();
  const env = workerEnv(dir);
  const {id} = worker(dir, env, ['submit', 'research-check']);
  worker(dir, env, ['claim', 'seragg']);
  const artifacts = path.join(dir, 'artifacts');
  mkdirSync(artifacts);
  const artifact = path.join(artifacts, id + '.json');
  const payload = {ok: true, title: 'original title'};
  const serialized = JSON.stringify(payload, null, 2);
  writeFileSync(artifact, serialized, {mode: 0o600});
  const before = statSync(artifact);
  const receipt = worker(dir, env, ['finish', 'seragg', id, '1'], JSON.stringify(payload));
  assert.deepEqual(receipt, {ok: true, job_ok: true, artifact: id + '.json', artifact_path: artifact, bytes: Buffer.byteLength(serialized)});
  assert.equal(statSync(artifact).mtimeMs, before.mtimeMs);
  assert.equal(statSync(artifact).ino, before.ino);
  assert.deepEqual(readdirSync(artifacts), [id + '.json']);
  assert.equal(memoryRows(path.join(dir, 'memory.sqlite3'))[0].detail, 'original title');
});

test('finish marks oversized results failed using serialized UTF-8 bytes', () => {
  const dir = workerFolder();
  const env = {...workerEnv(dir), HERMES_MAX_RESULT_BYTES: '85'};
  const {id} = worker(dir, env, ['submit', 'research-check']);
  worker(dir, env, ['claim', 'seragg']);
  const payload = {ok: true, summary: 'ع'.repeat(32)};
  const serialized = JSON.stringify(payload, null, 2);
  assert.ok(serialized.length < 85);
  const bytes = Buffer.byteLength(serialized);
  assert.ok(bytes > 85);
  const result = worker(dir, env, ['finish', 'seragg', id, '1'], JSON.stringify(payload));
  assert.deepEqual(result, {ok: false, job_ok: false, error: 'result too large', bytes});
  const [job] = worker(dir, env, ['status']);
  assert.equal(job.state, 'failed');
  assert.deepEqual(JSON.parse(job.result), {ok: false, error: 'result too large', bytes});
  assert.throws(() => readdirSync(path.join(dir, 'artifacts')), {code: 'ENOENT'});
});

test('staging holds no SQLite write lock and cleans up if ownership changes before commit', () => {
  const dir = workerFolder();
  const env = workerEnv(dir);
  const {id} = worker(dir, env, ['submit', 'research-check']);
  worker(dir, env, ['claim', 'seragg']);
  const driver = [
    'import runpy, sqlite3, sys, tempfile',
    'from contextlib import contextmanager',
    'real_tempfile = tempfile.NamedTemporaryFile',
    '@contextmanager',
    'def stage(*args, **kwargs):',
    '    with real_tempfile(*args, **kwargs) as fh:',
    '        yield fh',
    '    with sqlite3.connect("jobs.sqlite3", timeout=0) as db:',
    '        db.execute("UPDATE jobs SET worker=? WHERE id=?", ("omaar", job))',
    'tempfile.NamedTemporaryFile = stage',
    'job = sys.argv[1]',
    'sys.argv = ["worker.py", "finish", "seragg", job, "1"]',
    'runpy.run_path("worker.py", run_name="__main__")',
  ].join('\n');
  const result = spawnSync('python3', ['-c', driver, id],
    {cwd: dir, env: {...process.env, ...env}, input: '{"ok":true}', encoding: 'utf8', timeout: 30000});
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /job not owned or not running/);
  const [job] = worker(dir, env, ['status']);
  assert.equal(job.worker, 'omaar');
  assert.equal(job.state, 'running');
  assert.deepEqual(readdirSync(path.join(dir, 'artifacts')), []);
});

test('finish rejects a symlink as the artifacts directory', {skip: process.platform === 'win32'}, () => {
  const dir = workerFolder();
  const env = workerEnv(dir);
  const {id} = worker(dir, env, ['submit', 'research-check']);
  worker(dir, env, ['claim', 'seragg']);
  const target = path.join(dir, 'real-directory');
  mkdirSync(target);
  symlinkSync(target, path.join(dir, 'artifacts'), 'dir');
  const result = workerResult(dir, env, ['finish', 'seragg', id, '1'], '{"ok":true}');
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /artifact directory must not be a symlink/);
  assert.deepEqual(readdirSync(target), []);
});

test('an invalid result limit only affects finish, not status or claim', () => {
  const dir = workerFolder();
  const env = {...workerEnv(dir), HERMES_MAX_RESULT_BYTES: 'invalid'};
  const {id} = worker(dir, env, ['submit', 'research-check']);
  assert.equal(worker(dir, env, ['status'])[0].state, 'queued');
  assert.equal(worker(dir, env, ['claim', 'seragg']).id, id);
  assert.equal(worker(dir, env, ['status'])[0].state, 'running');
  const rejected = workerResult(dir, env, ['finish', 'seragg', id, '1'], '{"ok":true}');
  assert.notEqual(rejected.status, 0);
  assert.match(rejected.stderr, /HERMES_MAX_RESULT_BYTES must be a positive integer/);
  assert.equal(worker(dir, env, ['status'])[0].state, 'running');
});

function instrumentFinish(dir, env, id, shim, input = '{"ok":true}') {
  const driver = [...shim,
    'import runpy, sys',
    'sys.argv = ["worker.py", "finish", "seragg", sys.argv[1], "1"]',
    'runpy.run_path("worker.py", run_name="__main__")',
  ].join('\n');
  return spawnSync('python3', ['-c', driver, id],
    {cwd: dir, env: {...process.env, ...env}, input, encoding: 'utf8', timeout: 30000});
}

test('failure during a partial staging write leaves running state and cleans the temporary file', () => {
  const dir = workerFolder();
  const env = workerEnv(dir);
  const {id} = worker(dir, env, ['submit', 'research-check']);
  worker(dir, env, ['claim', 'seragg']);
  const failed = instrumentFinish(dir, env, id, [
    'import tempfile',
    'from contextlib import contextmanager',
    'real_tempfile = tempfile.NamedTemporaryFile',
    '@contextmanager',
    'def staging(*args, **kwargs):',
    '    with real_tempfile(*args, **kwargs) as fh:',
    '        def broken_write(payload):',
    '            write = broken_write.original',
    '            write(payload[:1])',
    '            raise OSError("simulated staging write failure")',
    '        broken_write.original = fh.write',
    '        fh.write = broken_write',
    '        yield fh',
    'tempfile.NamedTemporaryFile = staging',
  ]);
  assert.notEqual(failed.status, 0);
  assert.match(failed.stderr, /simulated staging write failure/);
  const [job] = worker(dir, env, ['status']);
  assert.equal(job.state, 'running');
  assert.equal(job.result, null);
  assert.deepEqual(readdirSync(path.join(dir, 'artifacts')), []);
});

test('existing artifact is read outside the write lock and changes are rechecked under it', () => {
  const dir = workerFolder();
  const env = workerEnv(dir);
  const {id} = worker(dir, env, ['submit', 'research-check']);
  worker(dir, env, ['claim', 'seragg']);
  const artifacts = path.join(dir, 'artifacts');
  mkdirSync(artifacts);
  const artifact = path.join(artifacts, id + '.json');
  writeFileSync(artifact, JSON.stringify({ok: true}, null, 2));
  const result = instrumentFinish(dir, env, id, [
    'import os, pathlib, sqlite3, sys',
    'artifact = pathlib.Path("artifacts") / (sys.argv[1] + ".json")',
    'base_open = os.open',
    'base_lstat = pathlib.Path.lstat',
    'read_started = False',
    'artifact_changed = False',
    'def checking_open(path, flags, *args, **kwargs):',
    '    global read_started',
    '    if pathlib.Path(path).name == artifact.name:',
    '        with sqlite3.connect("jobs.sqlite3", timeout=0) as db:',
    '            db.execute("BEGIN IMMEDIATE")',
    '        read_started = True',
    '    return base_open(path, flags, *args, **kwargs)',
    'def change_after_compare(path):',
    '    global artifact_changed',
    '    if path.name == artifact.name and read_started and not artifact_changed:',
    '        artifact_changed = True',
    '        path.write_text("changed artifact", encoding="utf-8")',
    '    return base_lstat(path)',
    'os.open = checking_open',
    'pathlib.Path.lstat = change_after_compare',
  ]);
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(JSON.parse(result.stdout), {ok: false, job_ok: false, error: 'a different artifact already exists'});
  assert.equal(readFileSync(artifact, 'utf8'), 'changed artifact');
  assert.equal(worker(dir, env, ['status'])[0].state, 'failed');
  assert.deepEqual(readdirSync(artifacts), [id + '.json']);
});

test('the stored pointer is a file name, and the artifact action resolves it inside ARTIFACTS', () => {
  const dir = workerFolder();
  const env = workerEnv(dir);
  const {id} = worker(dir, env, ['submit', 'research-check']);
  worker(dir, env, ['claim', 'seragg']);
  const payload = {ok: true, summary: 'اسم الملف فقط'};
  const receipt = worker(dir, env, ['finish', 'seragg', id, '1'], JSON.stringify(payload));
  const artifact = path.join(dir, 'artifacts', id + '.json');
  assert.equal(receipt.artifact, id + '.json', 'the receipt names the file, not the path');
  assert.equal(receipt.artifact_path, artifact, 'the receipt still carries the full path');
  const [job] = worker(dir, env, ['status']);
  assert.deepEqual(JSON.parse(job.result), {ok: true, artifact: id + '.json', bytes: receipt.bytes});
  const read = worker(dir, env, ['artifact', id]);
  assert.equal(read.artifact, id + '.json');
  assert.equal(read.path, artifact);
  assert.deepEqual(read.result, payload);
});

test('a row written before the change, with an absolute artifact path, still reads', () => {
  const dir = workerFolder();
  const env = workerEnv(dir);
  const {id} = worker(dir, env, ['submit', 'research-check']);
  const artifacts = path.join(dir, 'artifacts');
  mkdirSync(artifacts);
  const artifact = path.join(artifacts, id + '.json');
  const payload = {ok: true, summary: 'old row'};
  const serialized = JSON.stringify(payload, null, 2);
  writeFileSync(artifact, serialized, {mode: 0o600});
  setJobResult(path.join(dir, 'jobs.sqlite3'), id, 'done',
    {ok: true, artifact, bytes: Buffer.byteLength(serialized)});
  const read = worker(dir, env, ['artifact', id]);
  assert.equal(read.artifact, artifact, 'the old absolute value is kept as it is');
  assert.equal(read.path, artifact);
  assert.deepEqual(read.result, payload);
});

// The review module is not part of this repository. The queue actions must work without it, and a
// review action that needs it must say what is missing instead of dying on an import.
function bareFolder() {
  const dir = mkdtempSync(path.join(tmpdir(), 'center-worker-bare-'));
  copyFileSync(workerSource, path.join(dir, 'worker.py'));
  return dir;
}

function seedJob(file, id, kind, worker, state) {
  const script = 'import sqlite3, sys\nc = sqlite3.connect(sys.argv[1])\nc.execute("INSERT INTO jobs(id,kind,worker,state) VALUES(?,?,?,?)", (sys.argv[2], sys.argv[3], sys.argv[4], sys.argv[5]))\nc.commit()\n';
  const done = spawnSync('python3', ['-c', script, file, id, kind, worker, state], {encoding: 'utf8', timeout: 20000});
  assert.equal(done.status, 0, done.stderr);
}

test('without review_package.py the queue actions still work', () => {
  const dir = bareFolder();
  const env = workerEnv(dir);
  assert.deepEqual(worker(dir, env, ['status']), []);
  const submitted = worker(dir, env, ['submit', 'research-check']);
  assert.equal(submitted.worker, 'seragg');
  const claimed = worker(dir, env, ['claim', 'seragg']);
  assert.equal(claimed.id, submitted.id);
  worker(dir, env, ['finish', 'seragg', submitted.id, '1'], JSON.stringify({ok: true, summary: 'fine'}));
  const status = worker(dir, env, ['status']);
  assert.equal(status.length, 1);
  assert.equal(status[0].state, 'done');
});

test('a review action without review_package.py says the module is missing', () => {
  const dir = bareFolder();
  const env = workerEnv(dir);
  const submit = workerResult(dir, env, ['submit', 'library-review']);
  assert.notEqual(submit.status, 0, 'library-review cannot be queued without the module');
  assert.match(submit.stderr, /review_package\.py is missing next to this script/);
  worker(dir, env, ['status']);
  seedJob(path.join(dir, 'jobs.sqlite3'), 'reviewjob1', 'library-review', 'omaar', 'running');
  const exported = workerResult(dir, env, ['review-export', 'reviewjob1']);
  assert.notEqual(exported.status, 0);
  assert.match(exported.stderr, /review_package\.py is missing next to this script/);
});

test('capability registry, queue dispatch and sandbox policy tests', () => {
  const suite = path.join(path.dirname(workerSource), 'hermes_capabilities_test.py');
  const result = spawnSync('python3', ['-B', suite], {encoding: 'utf8', timeout: 30000});
  assert.equal(result.status, 0, [result.error, result.stdout, result.stderr].filter(Boolean).join('\n'));
});
