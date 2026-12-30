import { RegistrationPaymentStatus } from '@prisma/client';
import type { TournamentPhase } from './tournament-phase.js';

export function canCancelRegistration(
  phase: TournamentPhase,
  paymentStatus: RegistrationPaymentStatus,
): boolean {
  return (
    paymentStatus !== RegistrationPaymentStatus.PAID &&
    phase !== 'LIVE' &&
    phase !== 'COMPLETED' &&
    phase !== 'CANCELLED'
  );
}
