import assert from 'node:assert/strict';
import test from 'node:test';
import { TournamentStatus } from '@prisma/client';
import { getTournamentPhase } from './tournament-phase.js';
const schedule = {
    status: TournamentStatus.REGISTRATION_OPEN,
    registrationStartsAt: new Date('2026-12-28T00:00:00.000Z'),
    registrationEndsAt: new Date('2026-12-29T00:00:00.000Z'),
    paymentStartsAt: new Date('2026-12-30T00:00:00.000Z'),
    paymentEndsAt: new Date('2026-12-31T00:00:00.000Z'),
    liveAt: new Date('2027-01-01T00:00:00.000Z'),
};
test('scheduled tournament moves through registration, payment, and live phases at boundaries', () => {
    assert.equal(getTournamentPhase(schedule, new Date('2026-12-27T23:59:59.999Z')), 'UPCOMING');
    assert.equal(getTournamentPhase(schedule, schedule.registrationStartsAt), 'REGISTRATION_OPEN');
    assert.equal(getTournamentPhase(schedule, schedule.registrationEndsAt), 'REGISTRATION_CLOSED');
    assert.equal(getTournamentPhase(schedule, schedule.paymentStartsAt), 'PAYMENT_OPEN');
    assert.equal(getTournamentPhase(schedule, schedule.paymentEndsAt), 'PAYMENT_CLOSED');
    assert.equal(getTournamentPhase(schedule, schedule.liveAt), 'LIVE');
});
test('terminal status overrides the schedule and legacy tournaments keep their status', () => {
    assert.equal(getTournamentPhase({ ...schedule, status: TournamentStatus.CANCELLED }, schedule.registrationStartsAt), 'CANCELLED');
    assert.equal(getTournamentPhase({ ...schedule, registrationStartsAt: null }, schedule.registrationStartsAt), 'REGISTRATION_OPEN');
});
//# sourceMappingURL=tournament-phase.test.js.map