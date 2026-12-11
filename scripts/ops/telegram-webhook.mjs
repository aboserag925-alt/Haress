#!/usr/bin/env node
// Registers, removes or shows the Telegram webhook for the media bot. Run by hand, never by CI.
//
//   TELEGRAM_BOT_TOKEN=... TELEGRAM_WEBHOOK_SECRET=... node scripts/telegram-webhook.mjs set
//   TELEGRAM_BOT_TOKEN=... node scripts/telegram-webhook.mjs info
//   TELEGRAM_BOT_TOKEN=... node scripts/telegram-webhook.mjs delete
//
// Order matters. While Railway polls with getUpdates, Telegram refuses a webhook for the same bot in
// practice (polling gets 409 after set). Stop Railway's polling first (TELEGRAM_MEDIA_ENABLED=false),
// then run "set". To roll back: run "delete", then re-enable polling on Railway.
// The token and the secret are read from the environment and are never printed.

const [command] = process.argv.slice(2);
const token = String(process.env.TELEGRAM_BOT_TOKEN || '').trim();
const secret = String(process.env.TELEGRAM_WEBHOOK_SECRET || '').trim();
const target = String(process.env.WEBHOOK_URL || 'https://hares.aboserag925.workers.dev/api/telegram/webhook').trim();

async function call(method, payload) {
  const response = await fetch('https://api.telegram.org/bot' + token + '/' + method, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload || {})
  });
  const body = await response.json().catch(() => ({}));
  if (!response.ok || !body.ok) throw new Error(method + ' failed: ' + (body.description || response.status));
  return body.result;
}

if (!token || !['set', 'delete', 'info'].includes(command)) {
  console.error('Usage: TELEGRAM_BOT_TOKEN=... [TELEGRAM_WEBHOOK_SECRET=...] node scripts/telegram-webhook.mjs set|delete|info');
  process.exit(2);
}
if (command === 'set') {
  if (!/^[A-Za-z0-9_-]{16,256}$/.test(secret)) {
    console.error('TELEGRAM_WEBHOOK_SECRET must be 16-256 characters of A-Z a-z 0-9 _ -');
    process.exit(2);
  }
  await call('setWebhook', { url: target, secret_token: secret, allowed_updates: ['message', 'callback_query'], drop_pending_updates: false });
  console.log('Webhook set to ' + target);
} else if (command === 'delete') {
  await call('deleteWebhook', { drop_pending_updates: false });
  console.log('Webhook removed. Pending updates were kept.');
} else {
  const info = await call('getWebhookInfo');
  console.log(JSON.stringify({ url: info.url || '', pending_update_count: info.pending_update_count, last_error_date: info.last_error_date || null, last_error_message: info.last_error_message || null, allowed_updates: info.allowed_updates || null }, null, 2));
}
