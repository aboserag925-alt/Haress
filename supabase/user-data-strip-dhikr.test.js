'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

let PGlite = null;
try { ({ PGlite } = require('@electric-sql/pglite')); } catch (error) { PGlite = null; }

const migrationPath = path.join(__dirname, 'migrations', '20261208005000_user_data_strip_dhikr.sql');
const migration = fs.readFileSync(migrationPath, 'utf8');
const skip = PGlite ? false : 'pglite is not installed here (npm install --no-save @electric-sql/pglite)';

const CREATE_TABLE = `create table public.user_data (
  user_id uuid primary key,
  data jsonb,
  updated_at timestamptz not null default now()
);`;

const USER = '11111111-1111-1111-1111-111111111111';
const OTHER = '22222222-2222-2222-2222-222222222222';
const LEGACY = { version: 1, calculationMethod: 'egypt', asrMadhab: 'shafi',
  dhikr: { '2026-12-08-morning-kursi': 4, '2026-12-08-evening-subhanallah': 33 } };

async function dataOf(db, user) {
  const result = await db.query('select data from public.user_data where user_id = $1::uuid', [user]);
  return result.rows.length ? result.rows[0].data : undefined;
}

test('the guard is transactional and never deletes stored data', () => {
  assert.match(migration, /^\s*(?:--[^\n]*\n\s*)*begin;/i);
  assert.match(migration, /commit;\s*$/i);
  assert.doesNotMatch(migration, /\b(drop table|truncate|delete from)\b/i);
  assert.match(migration, /before insert or update on public\.user_data/i);
});

test('the guard runs as the caller and does not change security settings', () => {
  const statements = migration.replace(/--[^\n]*/g, '');
  assert.doesNotMatch(statements, /security definer/i);
  assert.doesNotMatch(statements, /row level security|\bgrant\b|\brevoke\b/i);
});

test('a snapshot stored before the guard survives, and no new counter can be written', { skip }, async () => {
  const db = new PGlite();
  await db.exec(CREATE_TABLE);
  // The row as it exists in production today, written before the guard existed.
  await db.query('insert into public.user_data (user_id, data) values ($1::uuid, $2::jsonb)', [USER, JSON.stringify(LEGACY)]);
  assert.deepEqual(await dataOf(db, USER), LEGACY);

  await db.exec(migration);
  assert.deepEqual(await dataOf(db, USER), LEGACY, 'applying the guard must not change the stored row');

  // A new client syncs: settings only, whole object replaced.
  await db.query('update public.user_data set data = $2::jsonb where user_id = $1::uuid',
    [USER, JSON.stringify({ version: 1, calculationMethod: 'umm', asrMadhab: 'hanafi' })]);
  const afterNewClient = await dataOf(db, USER);
  assert.equal(afterNewClient.calculationMethod, 'umm', 'settings must still save');
  assert.equal(afterNewClient.asrMadhab, 'hanafi');
  assert.deepEqual(afterNewClient.dhikr, LEGACY.dhikr, 'the stored snapshot must not be dropped by the first sync');

  // An old page syncs: it sends counters with bigger numbers.
  await db.query('update public.user_data set data = $2::jsonb where user_id = $1::uuid',
    [USER, JSON.stringify({ version: 1, calculationMethod: 'mwl', asrMadhab: 'shafi',
      dhikr: { '2026-12-08-morning-kursi': 99 } })]);
  const afterOldClient = await dataOf(db, USER);
  assert.equal(afterOldClient.calculationMethod, 'mwl', 'settings from the old page still save');
  assert.deepEqual(afterOldClient.dhikr, LEGACY.dhikr, 'a counter sent by an old page must not be written');

  await db.close();
});

test('a new row can never be created with counters', { skip }, async () => {
  const db = new PGlite();
  await db.exec(CREATE_TABLE);
  await db.exec(migration);

  await db.query('insert into public.user_data (user_id, data) values ($1::uuid, $2::jsonb)',
    [OTHER, JSON.stringify({ version: 1, calculationMethod: 'auto', asrMadhab: 'shafi', dhikr: { '2026-12-08-morning-kursi': 7 } })]);
  const row = await dataOf(db, OTHER);
  assert.deepEqual(row, { version: 1, calculationMethod: 'auto', asrMadhab: 'shafi' });

  // json null, and a null data object, are handled without an error.
  await db.query('update public.user_data set data = $2::jsonb where user_id = $1::uuid',
    [OTHER, JSON.stringify({ version: 1, calculationMethod: 'auto', asrMadhab: 'shafi', dhikr: null })]);
  assert.equal('dhikr' in (await dataOf(db, OTHER)), false, 'a json null dhikr is removed too');

  await db.query('update public.user_data set data = null where user_id = $1::uuid', [OTHER]);
  assert.equal(await dataOf(db, OTHER), null);

  // Deleting the row is untouched by the guard.
  await db.query('delete from public.user_data where user_id = $1::uuid', [OTHER]);
  assert.equal(await dataOf(db, OTHER), undefined);

  await db.close();
});

test('the read path never returns the frozen counters to the page', () => {
  global.window = {};
  require('../app/v3/user-data-sync.js');
  const settings = global.window.ahlUserData.settingsFrom({ data: LEGACY });
  assert.deepEqual(settings, { calculationMethod: 'egypt', asrMadhab: 'shafi' });
  assert.equal('dhikr' in settings, false);
});
