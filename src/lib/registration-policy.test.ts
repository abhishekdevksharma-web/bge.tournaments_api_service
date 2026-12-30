import assert from 'node:assert/strict';
import test from 'node:test';
import { RegistrationPaymentStatus } from '@prisma/client';
import { canCancelRegistration } from './registration-policy.js';

test('an unpaid registration can be cancelled before the tournament starts', () => {
  assert.equal(canCancelRegistration('REGISTRATION_OPEN', RegistrationPaymentStatus.PENDING), true);
  assert.equal(canCancelRegistration('REGISTRATION_CLOSED', RegistrationPaymentStatus.PENDING), true);
  assert.equal(canCancelRegistration('PAYMENT_OPEN', RegistrationPaymentStatus.PENDING), true);
  assert.equal(canCancelRegistration('PAYMENT_CLOSED', RegistrationPaymentStatus.NOT_REQUIRED), true);
});

test('paid registrations and registrations after the tournament starts cannot be cancelled', () => {
  assert.equal(canCancelRegistration('PAYMENT_OPEN', RegistrationPaymentStatus.PAID), false);
  assert.equal(canCancelRegistration('LIVE', RegistrationPaymentStatus.PENDING), false);
  assert.equal(canCancelRegistration('COMPLETED', RegistrationPaymentStatus.NOT_REQUIRED), false);
  assert.equal(canCancelRegistration('CANCELLED', RegistrationPaymentStatus.PENDING), false);
});
