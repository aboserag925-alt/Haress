'use strict';
// The orders table is what makes a payment open the members section, so the migration has to
// keep two promises: a browser role can never write it, and a repeated callback can never land
// twice (unique references, one status field).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const file = path.join(__dirname, 'migrations', '20261207180000_subscription_orders.sql');
const sql = fs.readFileSync(file, 'utf8');

test('the migration creates the order table and the payment-event log', () => {
  for (const table of ['subscription_orders', 'subscription_payment_events']) {
    assert.match(sql, new RegExp('create table if not exists public\\.' + table + '\\b', 'i'), table);
    assert.match(sql, new RegExp('alter table public\\.' + table + ' enable row level security', 'i'), table);
  }
  assert.match(sql, /user_id uuid not null references auth\.users \(id\) on delete cascade/i);
});

test('an order carries the plan, the amount, the currency, the transaction and the dates', () => {
  for (const column of ['plan', 'amount', 'currency', 'status', 'merchant_order_id', 'paymob_order_id', 'paymob_transaction_id', 'period_start', 'period_end', 'paid_at', 'failed_at', 'refunded_at', 'created_at', 'updated_at']) {
    assert.match(sql, new RegExp('\\b' + column + '\\b'), column);
  }
  assert.match(sql, /status text not null default 'pending' check \(status in \('pending', 'paid', 'failed', 'refunded'\)\)/i);
  assert.match(sql, /plan text not null check \(plan in \('monthly', 'yearly'\)\)/i);
  assert.match(sql, /amount numeric\(12, 2\) not null check \(amount > 0\)/i);
  assert.match(sql, /currency char\(3\) not null default 'EGP'/i);
});

test('a reference and a transaction can each be stored only once', () => {
  assert.match(sql, /merchant_order_id text not null unique/i);
  assert.match(sql, /paymob_order_id text unique/i);
  assert.match(sql, /paymob_transaction_id text unique/i);
  assert.match(sql, /dedupe_key text not null unique/i);
});

test('no browser role may read or write an order', () => {
  assert.match(sql, /revoke all on table public\.subscription_orders, public\.subscription_payment_events from anon, authenticated, public/i);
  assert.match(sql, /grant all on table public\.subscription_orders, public\.subscription_payment_events to service_role/i);
  const browserGrants = sql.match(/grant [^;]+ to (?:anon|authenticated)[^;]*;/gi) || [];
  assert.equal(browserGrants.length, 0, 'the orders stay closed to browser roles');
  assert.doesNotMatch(sql, /create policy/i);
});

test('the migration is transactional and additive', () => {
  assert.match(sql, /^\s*(?:--[^\n]*\n\s*)*begin;/i);
  assert.match(sql, /commit;\s*$/i);
  assert.doesNotMatch(sql, /\b(drop table|truncate|delete from)\b/i);
});
