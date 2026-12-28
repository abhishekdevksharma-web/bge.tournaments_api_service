import assert from 'node:assert/strict';
import test from 'node:test';
import jwt from 'jsonwebtoken';
process.env.DATABASE_URL ??= 'postgresql://test:test@localhost:5432/test';
process.env.JWT_ACCESS_SECRET ??= 'test-access-token-secret-with-at-least-32-chars';
const { createAccessToken } = await import('./tokens.js');
test('access tokens expire after one day', () => {
    const payload = jwt.decode(createAccessToken({ id: 'test-user', role: 'PLAYER' }));
    assert.ok(payload !== null &&
        typeof payload === 'object' &&
        typeof payload.iat === 'number' &&
        typeof payload.exp === 'number');
    assert.equal(payload.exp - payload.iat, 24 * 60 * 60);
});
//# sourceMappingURL=tokens.test.js.map