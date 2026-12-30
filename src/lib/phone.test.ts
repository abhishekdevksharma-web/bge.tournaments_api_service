import assert from 'node:assert/strict';
import test from 'node:test';
import { normalizePhoneNumber } from './phone.js';

test('normalizes international phone numbers without accepting local numbers', () => {
  assert.equal(normalizePhoneNumber('+91 (98765) 43210'), '+919876543210');
  assert.equal(normalizePhoneNumber('9876543210'), null);
});
