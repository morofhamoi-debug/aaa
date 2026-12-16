import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { validateTelegramInitData } from './telegram-auth.js';

const token = 'test-bot-token';
function signedInitData(user, authDate = Math.floor(Date.now() / 1000)) {
  const params = new URLSearchParams({
    auth_date: String(authDate),
    query_id: 'test-query',
    user: JSON.stringify(user)
  });
  const check = [...params.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([k,v]) => `${k}=${v}`).join('\n');
  const secret = crypto.createHmac('sha256', 'WebAppData').update(token).digest();
  params.set('hash', crypto.createHmac('sha256', secret).update(check).digest('hex'));
  return params.toString();
}

test('accepts valid Telegram initData', () => {
  const user = { id: 123456, first_name: 'Test', username: 'test_user' };
  assert.deepEqual(validateTelegramInitData(signedInitData(user), token), user);
});

test('rejects a modified Telegram user payload', () => {
  const data = signedInitData({ id: 123456, first_name: 'Test' }).replace('Test', 'Fake');
  assert.equal(validateTelegramInitData(data, token), null);
});

test('rejects expired Telegram initData', () => {
  const old = Math.floor(Date.now() / 1000) - 90000;
  assert.equal(validateTelegramInitData(signedInitData({ id: 123456 }, old), token), null);
});

test('rejects future-dated Telegram initData', () => {
  const future = Math.floor(Date.now() / 1000) + 600;
  assert.equal(validateTelegramInitData(signedInitData({ id: 123456 }, future), token), null);
});

test('rejects missing token, missing hash, and invalid user id', () => {
  assert.equal(validateTelegramInitData('auth_date=1', token), null);
  assert.equal(validateTelegramInitData(signedInitData({ id: 123456 }), ''), null);
  assert.equal(validateTelegramInitData(signedInitData({ id: 0 }), token), null);
});
