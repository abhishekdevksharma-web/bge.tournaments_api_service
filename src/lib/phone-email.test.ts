import assert from 'node:assert/strict';
import test from 'node:test';
import jwt from 'jsonwebtoken';
import {
  normalizePhoneNumber,
  verifyPhoneEmailJwt,
  verifyPhoneEmailUserJson,
  verifyPhoneEmailWebAccessToken,
} from './phone-email.js';

test('normalizes international phone numbers without accepting ambiguous local numbers', () => {
  assert.equal(normalizePhoneNumber('+91 (98765) 43210'), '+919876543210');
  assert.equal(normalizePhoneNumber('9876543210'), null);
});

test('verifies a Phone.Email JWT with the API key and returns a normalized phone', () => {
  const token = jwt.sign(
    {
      country_code: '+91',
      phone_no: '9876543210',
      first_name: 'Aarav',
      last_name: 'Sharma',
    },
    'test-phone-email-api-key',
  );
  const result = verifyPhoneEmailJwt(token, 'test-phone-email-api-key');
  assert.equal(result.phone, '+919876543210');
  assert.equal(result.displayName, 'Aarav Sharma');
});

test('allows phone verification when the provider JWT has no name claim', () => {
  const token = jwt.sign(
    { country_code: '+91', phone_no: '9876543210' },
    'test-phone-email-api-key',
  );
  const result = verifyPhoneEmailJwt(token, 'test-phone-email-api-key');
  assert.equal(result.displayName, undefined);
});

test('rejects malformed, unsigned, and invalid-payload Phone.Email JWTs', () => {
  assert.throws(
    () => verifyPhoneEmailJwt('not-a-token', 'test-phone-email-api-key'),
    /phone verification response is invalid/i,
  );
  const badSignatureToken = jwt.sign(
    { country_code: '+91', phone_no: '9876543210' },
    'another-api-key',
  );
  assert.throws(
    () => verifyPhoneEmailJwt(badSignatureToken, 'test-phone-email-api-key'),
    /phone number verification failed/i,
  );
  const missingPhoneToken = jwt.sign(
    { country_code: '+91' },
    'test-phone-email-api-key',
  );
  assert.throws(
    () => verifyPhoneEmailJwt(missingPhoneToken, 'test-phone-email-api-key'),
    /phone number verification failed/i,
  );
});

test('requires a server API key and logs JWT failures without logging tokens or phone numbers', () => {
  const messages: unknown[] = [];
  const originalWarn = console.warn;
  console.warn = (...args: unknown[]) => messages.push(args);

  try {
    assert.throws(
      () => verifyPhoneEmailJwt('private.header.signature', 'test-phone-email-api-key'),
      /phone number verification failed/i,
    );
    assert.throws(
      () => verifyPhoneEmailJwt('header.payload.signature', undefined),
      /not configured on the server/i,
    );
  } finally {
    console.warn = originalWarn;
  }

  const log = JSON.stringify(messages);
  assert.match(log, /jwt-signature-or-claims-invalid/);
  assert.match(log, /server-api-key-not-configured/);
  assert.doesNotMatch(log, /private\.header\.signature|9876543210/);
});

test('verifies Phone.Email web user JSON and normalizes its phone number', async () => {
  const originalFetch = globalThis.fetch;
  let requestOptions: RequestInit | undefined;
  globalThis.fetch = async (_input, init) => {
    requestOptions = init;
    return new Response(JSON.stringify({
      user_country_code: '+91',
      user_phone_number: '9876543210',
      user_first_name: 'Aarav',
      user_last_name: 'Sharma',
    }), { status: 200 });
  };

  try {
    const result = await verifyPhoneEmailUserJson(
      'https://user.phone.email/user_test-123.json',
    );
    assert.deepEqual(result, { phone: '+919876543210', displayName: 'Aarav Sharma' });
    assert.equal(requestOptions?.redirect, 'error');
    assert.ok(requestOptions?.signal);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('rejects web user JSON URLs outside the exact HTTPS provider URL shape', async () => {
  const originalFetch = globalThis.fetch;
  let fetchCalled = false;
  globalThis.fetch = async () => {
    fetchCalled = true;
    return new Response('{}', { status: 200 });
  };

  try {
    for (const url of [
      'http://user.phone.email/user_abc.json',
      'https://attacker.example/user_abc.json',
      'https://user.phone.email.evil.example/user_abc.json',
      'https://user.phone.email:444/user_abc.json',
      'https://user.phone.email/user_abc.json?next=https://attacker.example',
    ]) {
      await assert.rejects(verifyPhoneEmailUserJson(url), /phone verification response is invalid/i);
    }
    assert.equal(fetchCalled, false);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('rejects malformed or oversized Phone.Email web JSON responses', async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => new Response(JSON.stringify({
    user_country_code: '+91',
    user_phone_number: '',
  }), { status: 200 });
  try {
    await assert.rejects(
      verifyPhoneEmailUserJson('https://user.phone.email/user_bad.json'),
      /phone number verification failed/i,
    );

    globalThis.fetch = async () => new Response('x'.repeat(16_385), { status: 200 });
    await assert.rejects(
      verifyPhoneEmailUserJson('https://user.phone.email/user_large.json'),
      /invalid response/i,
    );
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('exchanges the web access token for Phone.Email signed claims before accepting the phone', async () => {
  const originalFetch = globalThis.fetch;
  const apiKey = 'test-phone-email-api-key';
  const signedPhone = jwt.sign(
    { country_code: '+91', phone_no: '9876543210' },
    apiKey,
  );
  let requestBody: URLSearchParams | undefined;
  globalThis.fetch = async (input, init) => {
    assert.equal(String(input), 'https://eapi.phone.email/getuser');
    assert.equal(init?.method, 'POST');
    assert.equal(init?.redirect, 'error');
    const body = init?.body;
    assert.ok(body instanceof URLSearchParams);
    requestBody = body;
    return new Response(JSON.stringify({
      status: 200,
      country_code: '+91',
      phone_no: '9876543210',
      ph_email_jwt: signedPhone,
    }), { status: 200 });
  };

  try {
    const result = await verifyPhoneEmailWebAccessToken(
      'provider-access-token',
      'public-client-id',
      apiKey,
    );
    assert.equal(result.phone, '+919876543210');
    assert.equal(requestBody?.get('access_token'), 'provider-access-token');
    assert.equal(requestBody?.get('client_id'), 'public-client-id');
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('does not trust an unsigned Phone.Email web token exchange response', async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => new Response(JSON.stringify({
    status: 200,
    country_code: '+91',
    phone_no: '9876543210',
    ph_email_jwt: jwt.sign(
      { country_code: '+91', phone_no: '9876543210' },
      'another-api-key',
    ),
  }), { status: 200 });

  try {
    await assert.rejects(
      verifyPhoneEmailWebAccessToken(
        'provider-access-token',
        'public-client-id',
        'test-phone-email-api-key',
      ),
      /phone number verification failed/i,
    );
  } finally {
    globalThis.fetch = originalFetch;
  }
});
