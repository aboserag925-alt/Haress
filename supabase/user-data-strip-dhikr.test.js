'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

let PGlite = null;
try {
  ({ PGlite } = require('@electric-sql/pglite'));
} catch (error) {
  if (error.code !== 'MODULE_NOT_FOUND' ||
      !error.message.startsWith("Cannot find module '@electric-sql/pglite'")) throw error;
  if (Object.hasOwn(process.env, 'CI')) {
    throw new Error('PGlite is required in CI; run npm ci before npm test.', { cause: error });
  }
}

const migrationPath = path.join(__dirname, 'migrations', '20261208005000_user_data_strip_dhikr.sql');
const migration = fs.readFileSync(migrationPath, 'utf8');
const skip = PGlite ? false : 'PGlite is not installed locally (run npm ci)';

const SETUP = `
  create schema if not exists auth;
  create table if not exists auth.users (id uuid primary key);
  create table if not exists public.user_data (
    user_id uuid primary key references auth.users(id) on delete cascade,
    data jsonb,
    updated_at timestamptz not null default now()
  );
  -- Roles Supabase provides; the migration grants and revokes against them.
  do $$ begin
    if not exists (select 1 from pg_roles where rolname = 'anon') then create role anon; end if;
    if not exists (select 1 from pg_roles where rolname = 'authenticated') then create role authenticated; end if;
    if not exists (select 1 from pg_roles where rolname = 'service_role') then create role service_role; end if;
  end $$;
`;

const USER = '11111111-1111-1111-1111-111111111111';
const OTHER = '22222222-2222-2222-2222-222222222222';
const LEGACY_DHIKR = { '2026-12-08-morning-kursi': 4, '2026-12-08-evening-subhanallah': 33 };
const LEGACY = { version: 1, calculationMethod: 'egypt', asrMadhab: 'shafi', dhikr: LEGACY_DHIKR };

async function dataOf(db, user) {
  const result = await db.query('select data from public.user_data where user_id = $1::uuid', [user]);
  return result.rows.length ? result.rows[0].data : undefined;
}
async function archiveOf(db, user) {
  const result = await db.query('select dhikr from public.user_data_dhikr_archive where user_id = $1::uuid', [user]);
  return result.rows.length ? result.rows[0].dhikr : undefined;
}
async function save(db, user, data) {
  await db.query('update public.user_data set data = $2::jsonb where user_id = $1::uuid', [user, JSON.stringify(data)]);
}

test('the migration is transactional and destroys nothing', () => {
  assert.match(migration, /^\s*(?:--[^\n]*\n\s*)*begin;/i);
  assert.match(migration, /commit;\s*$/i);
  assert.doesNotMatch(migration, /\b(drop table|truncate|delete from|drop column)\b/i);
  assert.match(migration, /before insert or update on public\.user_data/i);
});

test('the guard runs as the caller and the archive is closed to the app', () => {
  const statements = migration.replace(/--[^\n]*/g, '');
  assert.doesNotMatch(statements, /security definer/i);
  assert.match(statements, /alter table public\.user_data_dhikr_archive enable row level security/i);
  assert.match(statements, /revoke all on public\.user_data_dhikr_archive from public, anon, authenticated/i);
  assert.match(statements, /grant all on public\.user_data_dhikr_archive to service_role/i);
  assert.doesNotMatch(statements, /create policy/i, 'the archive gets no policy, so the app cannot read it');
});

test('applying the migration moves the stored snapshot out of the row, keeping it whole', { skip }, async () => {
  const db = new PGlite();
  await db.exec(SETUP);
  await db.query('insert into auth.users (id) values ($1::uuid)', [USER]);
  await db.query('insert into public.user_data (user_id, data) values ($1::uuid, $2::jsonb)', [USER, JSON.stringify(LEGACY)]);
  assert.deepEqual(await dataOf(db, USER), LEGACY);

  await db.exec(migration);

  assert.deepEqual(await dataOf(db, USER), { version: 1, calculationMethod: 'egypt', asrMadhab: 'shafi' },
    'the row keeps the settings and loses the counters');
  assert.deepEqual(await archiveOf(db, USER), LEGACY_DHIKR, 'the snapshot is preserved whole in the archive');

  const policies = await db.query("select count(*)::int as n from pg_policies where schemaname = 'public' and tablename = 'user_data_dhikr_archive'");
  assert.equal(policies.rows[0].n, 0, 'no policy means the app cannot read the archive');
  const rls = await db.query("select relrowsecurity from pg_class where oid = 'public.user_data_dhikr_archive'::regclass");
  assert.equal(rls.rows[0].relrowsecurity, true);

  await db.close();
});

test('an old page cannot write a counter, and the settings still save', { skip }, async () => {
  const db = new PGlite();
  await db.exec(SETUP);
  await db.query('insert into auth.users (id) values ($1::uuid)', [USER]);
  await db.query('insert into public.user_data (user_id, data) values ($1::uuid, $2::jsonb)', [USER, JSON.stringify(LEGACY)]);
  await db.exec(migration);

  // The new client syncs settings only, whole object replaced.
  await save(db, USER, { version: 1, calculationMethod: 'umm', asrMadhab: 'hanafi' });
  let row = await dataOf(db, USER);
  assert.equal(row.calculationMethod, 'umm');
  assert.equal(row.asrMadhab, 'hanafi');
  assert.equal('dhikr' in row, false, 'the page never gets counters back');

  // An old page syncs counters with bigger numbers.
  await save(db, USER, { version: 1, calculationMethod: 'mwl', asrMadhab: 'shafi', dhikr: { '2026-12-08-morning-kursi': 99 } });
  row = await dataOf(db, USER);
  assert.equal(row.calculationMethod, 'mwl', 'settings from the old page still save');
  assert.equal('dhikr' in row, false, 'a counter sent by an old page is never written to the row');
  assert.deepEqual(await archiveOf(db, USER), LEGACY_DHIKR, 'the archive still holds the original snapshot only');

  await db.close();
});

test('a row created after the migration can never hold counters', { skip }, async () => {
  const db = new PGlite();
  await db.exec(SETUP);
  await db.exec(migration);
  await db.query('insert into auth.users (id) values ($1::uuid)', [OTHER]);

  await db.query('insert into public.user_data (user_id, data) values ($1::uuid, $2::jsonb)',
    [OTHER, JSON.stringify({ version: 1, calculationMethod: 'auto', asrMadhab: 'shafi', dhikr: { '2026-12-08-morning-kursi': 7 } })]);
  assert.deepEqual(await dataOf(db, OTHER), { version: 1, calculationMethod: 'auto', asrMadhab: 'shafi' });
  assert.equal(await archiveOf(db, OTHER), undefined, 'a counter sent by an old page on a fresh row is ignored, not archived');

  await save(db, OTHER, { version: 1, calculationMethod: 'auto', asrMadhab: 'shafi', dhikr: null });
  assert.equal('dhikr' in (await dataOf(db, OTHER)), false);

  await db.query('update public.user_data set data = null where user_id = $1::uuid', [OTHER]);
  assert.equal(await dataOf(db, OTHER), null);

  await db.close();
});

test('deleting the account removes the row and the archived snapshot', { skip }, async () => {
  const db = new PGlite();
  await db.exec(SETUP);
  await db.query('insert into auth.users (id) values ($1::uuid)', [USER]);
  await db.query('insert into public.user_data (user_id, data) values ($1::uuid, $2::jsonb)', [USER, JSON.stringify(LEGACY)]);
  await db.exec(migration);
  assert.deepEqual(await archiveOf(db, USER), LEGACY_DHIKR);

  await db.query('delete from auth.users where id = $1::uuid', [USER]);
  assert.equal(await dataOf(db, USER), undefined);
  assert.equal(await archiveOf(db, USER), undefined, 'account deletion still removes the archived snapshot');

  await db.close();
});

test('the page keeps nothing of the counters and never asks for them', () => {
  global.window = {};
  require('../app/v3/user-data-sync.js');
  const settings = global.window.ahlUserData.settingsFrom({ data: LEGACY });
  assert.deepEqual(settings, { calculationMethod: 'egypt', asrMadhab: 'shafi' });
  assert.equal('dhikr' in settings, false);
});
