import type { Prisma } from '@prisma/client';
import { getTournamentPhase, getTournamentPhaseLabel } from './tournament-phase.js';

const formatLabels = {
  SOLO: 'Solo',
  DUO: 'Duo',
  SQUAD: 'Squad',
} as const;

const accentLabels = {
  PURPLE: 'purple',
  CYAN: 'cyan',
  ORANGE: 'orange',
  GREEN: 'green',
} as const;

export type TournamentWithWinner = Prisma.TournamentGetPayload<{
  include: { winner: { select: { displayName: true; email: true } } };
}>;

export function serializeTournament(tournament: TournamentWithWinner) {
  const phase = getTournamentPhase(tournament);
  return {
    id: tournament.id,
    game: tournament.game,
    title: tournament.title,
    format: formatLabels[tournament.format],
    startsAt: tournament.liveAt?.toISOString() ?? tournament.startsAt,
    registrationStartsAt: tournament.registrationStartsAt?.toISOString() ?? null,
    registrationEndsAt: tournament.registrationEndsAt?.toISOString() ?? null,
    paymentStartsAt: tournament.paymentStartsAt?.toISOString() ?? null,
    paymentEndsAt: tournament.paymentEndsAt?.toISOString() ?? null,
    liveAt: tournament.liveAt?.toISOString() ?? null,
    entryFee: tournament.entryFee,
    prizePool: tournament.prizePool,
    registered: tournament.registered,
    capacity: tournament.capacity,
    status: getTournamentPhaseLabel(phase),
    phase,
    publicationStatus: tournament.publicationStatus,
    accent: accentLabels[tournament.accent],
    rules: tournament.rules,
    winner: tournament.winner?.displayName,
    winnerEmail: tournament.winner?.email,
    prizeAwarded: tournament.prizeAwarded,
  };
}

export function serializeTransaction(transaction: {
  id: string;
  title: string;
  detail: string;
  amount: number;
  createdAt: Date;
  status: string;
}) {
  return {
    id: transaction.id,
    title: transaction.title,
    detail: transaction.detail,
    amount: transaction.amount,
    createdAt: transaction.createdAt.toISOString(),
    status: transaction.status[0] + transaction.status.slice(1).toLowerCase(),
  };
}

export function serializeWithdrawal(withdrawal: {
  id: string;
  upiId: string;
  amount: number;
  status: string;
  requestedAt: Date;
}) {
  return {
    id: withdrawal.id,
    upiId: withdrawal.upiId,
    amount: withdrawal.amount,
    status: withdrawal.status[0] + withdrawal.status.slice(1).toLowerCase(),
    requestedAt: withdrawal.requestedAt.toISOString(),
  };
}
