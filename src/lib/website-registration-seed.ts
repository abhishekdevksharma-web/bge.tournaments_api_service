import {
  RegistrationPaymentStatus,
  TournamentPublicationStatus,
  TournamentStatus,
} from '@prisma/client';
import { getTournamentPhase, hasTournamentSchedule } from './tournament-phase.js';

type SeedableTournament = {
  publicationStatus: TournamentPublicationStatus;
  status: TournamentStatus;
  registered: number;
  capacity: number;
  entryFee: number;
  registrationStartsAt: Date | null;
  registrationEndsAt: Date | null;
  paymentStartsAt: Date | null;
  paymentEndsAt: Date | null;
  liveAt: Date | null;
};

export function canSeedWebsiteRegistration(
  tournament: SeedableTournament,
  now = new Date(),
): boolean {
  return (
    tournament.publicationStatus === TournamentPublicationStatus.PUBLISHED &&
    getTournamentPhase(tournament, now) === 'REGISTRATION_OPEN' &&
    tournament.registered < tournament.capacity
  );
}

export function websiteRegistrationPaymentStatus(
  entryFee: number,
): RegistrationPaymentStatus {
  return entryFee > 0
    ? RegistrationPaymentStatus.PENDING
    : RegistrationPaymentStatus.NOT_REQUIRED;
}

export function canPayWebsiteSeededRegistration(
  tournament: SeedableTournament,
  isWebsiteSeeded: boolean,
  now = new Date(),
): boolean {
  return (
    isWebsiteSeeded &&
    !hasTournamentSchedule(tournament) &&
    getTournamentPhase(tournament, now) === 'REGISTRATION_OPEN'
  );
}
