import assert from 'node:assert/strict';
import test from 'node:test';
import { websiteRegistrationSchema } from './site.js';

test('website registration accepts only the requested details and accepted terms', () => {
  const result = websiteRegistrationSchema.safeParse({
    tournamentId: 'tournament-1',
    fullName: '  Player One  ',
    email: ' player@example.com ',
    termsAccepted: true,
  });

  assert.equal(result.success, true);
  if (result.success) {
    assert.equal(result.data.fullName, 'Player One');
    assert.equal(result.data.email, 'player@example.com');
  }
});

test('website registration requires fair-play consent and rejects unexpected fields', () => {
  const base = {
    tournamentId: 'tournament-1',
    fullName: 'Player One',
    email: 'player@example.com',
  };

  assert.equal(websiteRegistrationSchema.safeParse({ ...base, termsAccepted: false }).success, false);
  assert.equal(websiteRegistrationSchema.safeParse({ ...base, termsAccepted: true, phone: '123' }).success, false);
});
