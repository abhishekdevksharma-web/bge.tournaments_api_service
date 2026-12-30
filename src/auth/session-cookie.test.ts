import assert from 'node:assert/strict';
import test from 'node:test';

process.env.DATABASE_URL ??= 'postgresql://test:test@localhost:5432/test';
process.env.JWT_ACCESS_SECRET ??= 'test-access-token-secret-with-at-least-32-chars';

const { readRefreshTokenCookie } = await import('./session-cookie.js');

test('reads the refresh cookie from a multi-cookie header', () => {
  assert.equal(
    readRefreshTokenCookie('theme=dark; bge_refresh=refresh-token-value; other=value'),
    'refresh-token-value',
  );
});

test('does not accept similarly named or malformed refresh cookies', () => {
  assert.equal(readRefreshTokenCookie('bge_refresh_backup=wrong'), null);
  assert.equal(readRefreshTokenCookie('bge_refresh=%E0%A4%A'), null);
  assert.equal(readRefreshTokenCookie(undefined), null);
});
