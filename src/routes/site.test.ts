import assert from 'node:assert/strict';
import test from 'node:test';
import { websiteRegistrationSchema } from './site.js';

test('website registration accepts only the requested details and accepted terms', () => {
  const result = websiteRegistrationSchema.safeParse({
    tournamentId: 'tournament-1',
    fullName: '  Player One  ',
    phone: ' +91 98765-43210 ',
    email: ' player@example.com ',
    termsAccepted: true,
  });

  assert.equal(result.success, true);
  if (result.success) {
    assert.equal(result.data.fullName, 'Player One');
    assert.equal(result.data.phone, '+919876543210');
    assert.equal(result.data.email, 'player@example.com');
  }

  const withoutPrefix = websiteRegistrationSchema.safeParse({
    tournamentId: 'tournament-1',
    fullName: 'Player One',
    phone: '919876543210',
    email: 'player@example.com',
    termsAccepted: true,
  });
  assert.equal(withoutPrefix.success, false);
});

test('website registration requires a valid mobile number and fair-play consent', () => {
  const base = {
    tournamentId: 'tournament-1',
    fullName: 'Player One',
    phone: '9876543210',
    email: 'player@example.com',
  };

  assert.equal(websiteRegistrationSchema.safeParse({ ...base, termsAccepted: false }).success, false);
  assert.equal(websiteRegistrationSchema.safeParse({ ...base, phone: '123', termsAccepted: true }).success, false);
  assert.equal(
    websiteRegistrationSchema.safeParse({
      tournamentId: base.tournamentId,
      fullName: base.fullName,
      email: base.email,
      termsAccepted: true,
    }).success,
    false,
  );
  assert.equal(websiteRegistrationSchema.safeParse({ ...base, termsAccepted: true, extra: 'field' }).success, false);
});
