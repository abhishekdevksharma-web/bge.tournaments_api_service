import assert from 'node:assert/strict';
import test from 'node:test';
import {
  RegistrationPaymentStatus,
  TournamentPublicationStatus,
  TournamentStatus,
} from '@prisma/client';
import {
  canPayWebsiteSeededRegistration,
  canSeedWebsiteRegistration,
  websiteRegistrationPaymentStatus,
} from './website-registration-seed.js';

const tournament = {
  publicationStatus: TournamentPublicationStatus.PUBLISHED,
  status: TournamentStatus.REGISTRATION_OPEN,
  registered: 1,
  capacity: 4,
  entryFee: 0,
  registrationStartsAt: null,
  registrationEndsAt: null,
  paymentStartsAt: null,
  paymentEndsAt: null,
  liveAt: null,
};

test('only seeds website entries for published, open tournaments with available slots', () => {
  assert.equal(canSeedWebsiteRegistration(tournament), true);
  assert.equal(canSeedWebsiteRegistration({ ...tournament, registered: 4 }), false);
  assert.equal(canSeedWebsiteRegistration({
    ...tournament,
    publicationStatus: TournamentPublicationStatus.REVIEW,
  }), false);
  assert.equal(canSeedWebsiteRegistration({ ...tournament, status: TournamentStatus.LIVE }), false);
});

test('free entries need no payment and paid website entries remain pending', () => {
  assert.equal(
    websiteRegistrationPaymentStatus(0),
    RegistrationPaymentStatus.NOT_REQUIRED,
  );
  assert.equal(
    websiteRegistrationPaymentStatus(100),
    RegistrationPaymentStatus.PENDING,
  );
});

test('only website-seeded entries can pay during an unscheduled registration window', () => {
  assert.equal(canPayWebsiteSeededRegistration(tournament, true), true);
  assert.equal(canPayWebsiteSeededRegistration(tournament, false), false);
  assert.equal(
    canPayWebsiteSeededRegistration({
      ...tournament,
      registrationStartsAt: new Date('2026-01-01T00:00:00Z'),
      registrationEndsAt: new Date('2026-01-02T00:00:00Z'),
      paymentStartsAt: new Date('2026-01-03T00:00:00Z'),
      paymentEndsAt: new Date('2026-01-04T00:00:00Z'),
      liveAt: new Date('2026-01-05T00:00:00Z'),
    }, true, new Date('2026-01-01T12:00:00Z')),
    false,
  );
});
