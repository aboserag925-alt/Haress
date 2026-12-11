'use strict';
// The badge and the members section are only as trustworthy as this migration: if a browser
// role could write the row, a member could grant themselves the status.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const file = path.join(__dirname, 'migrations', '20261205093000_member_subscriptions.sql');
const sql = fs.readFileSync(file, 'utf8');

test('the migration creates the subscription and early-access tables', () => {
  for (const table of ['member_subscriptions', 'member_early_access']) {
    assert.match(sql, new RegExp('create table if not exists public\\.' + table + '\\b', 'i'), table);
    assert.match(sql, new RegExp('alter table public\\.' + table + ' enable row level security', 'i'), table);
  }
  assert.match(sql, /user_id uuid primary key references auth\.users \(id\) on delete cascade/i);
});

test('no browser role may write a subscription', () => {
  assert.match(sql, /revoke all on table public\.member_subscriptions, public\.member_early_access from anon, authenticated, public/i);
  assert.match(sql, /grant select on table public\.member_subscriptions to authenticated/i);
  assert.match(sql, /grant all on table public\.member_subscriptions, public\.member_early_access to service_role/i);
  const browserGrants = sql.match(/grant [^;]+ to (?:anon|authenticated)[^;]*;/gi) || [];
  assert.equal(browserGrants.length, 1, 'exactly one browser grant: select on the member row');
  assert.match(browserGrants[0], /^grant select on table public\.member_subscriptions to authenticated;$/i);
});

test('a member reads only their own subscription row', () => {
  assert.match(sql, /create policy "Members read their own subscription"/i);
  assert.match(sql, /for select\s+to authenticated\s+using \(\(select auth\.uid\(\)\) = user_id\)/i);
  assert.doesNotMatch(sql, /create policy[^;]+for (?:all|insert|update|delete)/i);
});

test('the status, source and period are the only things that decide access', () => {
  assert.match(sql, /status text not null default 'none' check \(status in \('none', 'pending', 'active', 'canceled', 'expired'\)\)/i);
  assert.match(sql, /source text not null default 'manual' check \(source in \('manual', 'paymob', 'paytabs', 'system'\)\)/i);
  assert.match(sql, /current_period_end timestamptz/i);
  assert.match(sql, /granted_by uuid references auth\.users \(id\) on delete set null/i);
  assert.match(sql, /welcome_seen_at timestamptz/i);
});

test('early-access links are https only and the table stays service-only', () => {
  assert.match(sql, /url ~ '\^https:\/\//i);
  assert.match(sql, /kind text not null default 'lecture' check \(kind in \('lecture', 'audio', 'video', 'book'\)\)/i);
});

test('the migration is transactional and additive', () => {
  assert.match(sql, /^\s*(?:--[^\n]*\n\s*)*begin;/i);
  assert.match(sql, /commit;\s*$/i);
  assert.doesNotMatch(sql, /\b(drop table|truncate|delete from)\b/i);
});
