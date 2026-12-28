import { TournamentStatus } from '@prisma/client';
const phaseLabels = {
    UPCOMING: 'Upcoming',
    REGISTRATION_OPEN: 'Registration open',
    REGISTRATION_CLOSED: 'Registration closed',
    PAYMENT_OPEN: 'Payment open',
    PAYMENT_CLOSED: 'Payment closed',
    LIVE: 'Live',
    COMPLETED: 'Completed',
    CANCELLED: 'Cancelled',
};
export function getTournamentPhase(tournament, now = new Date()) {
    if (tournament.status === TournamentStatus.CANCELLED)
        return 'CANCELLED';
    if (tournament.status === TournamentStatus.COMPLETED)
        return 'COMPLETED';
    const schedule = [
        tournament.registrationStartsAt,
        tournament.registrationEndsAt,
        tournament.paymentStartsAt,
        tournament.paymentEndsAt,
        tournament.liveAt,
    ];
    if (schedule.some((date) => date === null)) {
        return tournament.status === TournamentStatus.LIVE ? 'LIVE' : 'REGISTRATION_OPEN';
    }
    const [registrationStartsAt, registrationEndsAt, paymentStartsAt, paymentEndsAt, liveAt] = schedule;
    if (!registrationStartsAt ||
        !registrationEndsAt ||
        !paymentStartsAt ||
        !paymentEndsAt ||
        !liveAt ||
        schedule.some((date) => date !== null && Number.isNaN(date.getTime()))) {
        return tournament.status === TournamentStatus.LIVE ? 'LIVE' : 'REGISTRATION_OPEN';
    }
    if (now < registrationStartsAt)
        return 'UPCOMING';
    if (now < registrationEndsAt)
        return 'REGISTRATION_OPEN';
    if (now < paymentStartsAt)
        return 'REGISTRATION_CLOSED';
    if (now < paymentEndsAt)
        return 'PAYMENT_OPEN';
    if (now < liveAt)
        return 'PAYMENT_CLOSED';
    return 'LIVE';
}
export function getTournamentPhaseLabel(phase) {
    return phaseLabels[phase];
}
export function hasTournamentSchedule(tournament) {
    return (tournament.registrationStartsAt !== null &&
        tournament.registrationEndsAt !== null &&
        tournament.paymentStartsAt !== null &&
        tournament.paymentEndsAt !== null &&
        tournament.liveAt !== null);
}
//# sourceMappingURL=tournament-phase.js.map