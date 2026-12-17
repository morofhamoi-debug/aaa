import test from 'node:test';
import assert from 'node:assert/strict';
import {
  handleAdminRequest,
  isAdminTelegramId,
  isOwnerTelegramId,
  parseAdminTelegramIds,
  sanitizeMetkiAdminSettings,
} from './admin.js';

test('admin allowlist parses numeric Telegram IDs, removes duplicates and ignores invalid tokens', () => {
  assert.deepEqual(parseAdminTelegramIds('123, 456;123\nabc -1 0'), ['123', '456', '0']);
});

test('the first ID in ADMIN_TELEGRAM_IDS is the immutable project owner', () => {
  assert.equal(isOwnerTelegramId('123', '123,456'), true);
  assert.equal(isOwnerTelegramId('456', '123,456'), false);
  assert.equal(isOwnerTelegramId('123', ''), false);
});

test('admin allowlist compares the complete Telegram ID, not a prefix', () => {
  assert.equal(isAdminTelegramId(123, '123,456'), true);
  assert.equal(isAdminTelegramId(1234, '123,456'), false);
  assert.equal(isAdminTelegramId('abc', 'abc,123'), false);
  assert.equal(isAdminTelegramId('123', ''), false);
});

test('admin settings are strictly normalized and announcement length is bounded', () => {
  assert.deepEqual(sanitizeMetkiAdminSettings({ maintenanceMode: true, publishingEnabled: false, chatEnabled: false, feedbackEnabled: true, extra: true }), {
    maintenanceMode: true,
    publishingEnabled: false,
    chatEnabled: false,
    feedbackEnabled: true,
    announcement: '',
  });
  assert.equal(sanitizeMetkiAdminSettings({ announcement: ' x '.repeat(200) }).announcement.length, 300);
});

function requestWithBody(body) {
  return {
    method: 'POST',
    async *[Symbol.asyncIterator]() {
      yield Buffer.from(JSON.stringify(body));
    },
  };
}

test('every admin API request denies a Telegram account outside the server allowlist', async () => {
  const previous = process.env.ADMIN_TELEGRAM_IDS;
  process.env.ADMIN_TELEGRAM_IDS = '1001,1002';
  let response;
  try {
    await handleAdminRequest(requestWithBody({ initData: 'signed-data' }), {
      writeHead(status) { response = { status }; },
      end(body) { response.body = JSON.parse(body); },
    }, {
      url: new URL('https://metki.example/api/admin/session'),
      authenticate: () => ({ id: 1003, first_name: 'Guest' }),
      readJson: async (req) => {
        let data = '';
        for await (const chunk of req) data += chunk;
        return JSON.parse(data);
      },
      send(res, status, body) {
        res.writeHead(status);
        res.end(JSON.stringify(body));
      },
      supabaseRequest: async () => [],
      fail(_res, error) { throw error; },
    });
    assert.equal(response.status, 403);
    assert.match(response.body.error, /запрещён/i);
  } finally {
    if (previous === undefined) delete process.env.ADMIN_TELEGRAM_IDS;
    else process.env.ADMIN_TELEGRAM_IDS = previous;
  }
});

test('an allowlisted administrator can obtain a server-verified admin session', async () => {
  const previous = process.env.ADMIN_TELEGRAM_IDS;
  process.env.ADMIN_TELEGRAM_IDS = '2001';
  let response;
  try {
    await handleAdminRequest(requestWithBody({ initData: 'signed-data' }), {
      writeHead(status) { response = { status }; },
      end(body) { response.body = JSON.parse(body); },
    }, {
      url: new URL('https://metki.example/api/admin/session'),
      authenticate: () => ({ id: 2001, first_name: 'Admin', username: 'operator' }),
      readJson: async (req) => {
        let data = '';
        for await (const chunk of req) data += chunk;
        return JSON.parse(data);
      },
      send(res, status, body) {
        res.writeHead(status);
        res.end(JSON.stringify(body));
      },
      supabaseRequest: async () => [{ settings: { publishingEnabled: true } }],
      fail(_res, error) { throw error; },
    });
    assert.equal(response.status, 200);
    assert.equal(response.body.admin.id, '2001');
    assert.equal(response.body.settings.publishingEnabled, true);
    assert.ok(!Object.prototype.hasOwnProperty.call(response.body, 'adminTelegramIds'));
  } finally {
    if (previous === undefined) delete process.env.ADMIN_TELEGRAM_IDS;
    else process.env.ADMIN_TELEGRAM_IDS = previous;
  }
});
