import assert from 'node:assert/strict';
import test from 'node:test';
import { hashPassword, normalizeEmail, verifyPassword } from './password.js';
test('password hashes can be verified without storing the original secret', async () => {
    const password = 'test-password-with-enough-length';
    const hash = await hashPassword(password);
    assert.notEqual(hash, password);
    assert.equal(await verifyPassword(password, hash), true);
    assert.equal(await verifyPassword('wrong-password', hash), false);
});
test('email normalization removes surrounding whitespace and folds case', () => {
    assert.equal(normalizeEmail(' Player@Example.COM '), 'player@example.com');
});
//# sourceMappingURL=password.test.js.map