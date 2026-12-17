import test from 'node:test';
import assert from 'node:assert/strict';
import { handleLegalRequest } from '../server/legal.js';

function makeContext({ method, pathname, body = {}, user = { id: '987654321' }, supabase }) {
  const calls = [];
  const req = {
    method,
    headers: {},
    async *[Symbol.asyncIterator]() {
      yield Buffer.from(JSON.stringify(body));
    }
  };
  const res = {};
  const context = {
    req,
    res,
    url: new URL('https://metki.test' + pathname),
    authenticate: () => user,
    readJson: async () => body,
    supabaseRequest: async (path, options = {}) => {
      calls.push({ path, options });
      return supabase ? supabase(path, options) : [];
    },
    send: (_res, status, payload) => {
      res.status = status;
      res.payload = payload;
      return payload;
    },
    fail: (_res, error, fallback) => {
      res.status = error.status || 503;
      res.payload = { error: error.message || fallback };
      return res.payload;
    }
  };
  return { context, res, calls };
}

test('unpublished document revisions cannot be accepted', async () => {
  const { context, res, calls } = makeContext({
    method: 'POST',
    pathname: '/api/legal/consents',
    body: {
      initData: 'signed-init-data',
      documentType: 'personal_data_consent',
      version: '1.0',
      action: 'accepted'
    },
    supabase: async (path) => {
      assert.match(path, /^metki_legal_documents\\?/);
      return [{
        document_type: 'personal_data_consent',
        version: '1.0',
        status: 'draft',
        effective_at: null,
        content: 'Draft only'
      }];
    }
  });

  await handleLegalRequest(context);

  assert.equal(res.status, 409);
  assert.match(res.payload.error, /не опубликована/i);
  assert.equal(calls.length, 1, 'no consent or audit row should be written');
});

test('consent history requires a verified Telegram identity', async () => {
  const { context, res, calls } = makeContext({
    method: 'GET',
    pathname: '/api/legal/consents',
    user: null
  });

  await handleLegalRequest(context);

  assert.equal(res.status, 401);
  assert.equal(calls.length, 0);
});

test('privacy request registration does not trigger account deletion', async () => {
  const { context, res, calls } = makeContext({
    method: 'POST',
    pathname: '/api/privacy/requests',
    body: {
      initData: 'signed-init-data',
      requestType: 'erase',
      details: 'Please review my deletion request'
    },
    supabase: async (path, options) => {
      if (path === 'metki_privacy_requests') {
        return [{
          id: '3d7c4c86-00d2-4c0f-8fd1-9c2a405a0010',
          request_type: 'erase',
          status: 'submitted'
        }];
      }
      if (path === 'metki_legal_audit_log') return [];
      throw new Error('Unexpected database route: ' + path + ' ' + JSON.stringify(options));
    }
  });

  await handleLegalRequest(context);

  assert.equal(res.status, 201);
  assert.equal(res.payload.submitted, true);
  assert.equal(res.payload.request.status, 'submitted');
  assert.deepEqual(calls.map((item) => item.path), [
    'metki_privacy_requests',
    'metki_legal_audit_log'
  ]);
});
