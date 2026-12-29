import {
  Prisma,
  RegistrationPaymentStatus,
  TransactionStatus,
  TransactionType,
  TournamentFormat,
  TournamentPublicationStatus,
  TournamentStatus,
  UserRole,
  WithdrawalStatus,
} from '@prisma/client';
import { Router } from 'express';
import { z } from 'zod';
import { requireAuth, requireRole, readUserId } from '../middleware/auth.js';
import { HttpError } from '../lib/http-error.js';
import { prisma } from '../lib/prisma.js';
import {
  hasUniqueRosterUids,
  joinTournamentBodySchema,
  toRegistrationMembers,
  updateTournamentRosterBodySchema,
} from '../lib/registration-roster.js';
import { serializeTournament, serializeTransaction, serializeWithdrawal } from '../lib/serializers.js';
import { getTournamentPhase, hasTournamentSchedule } from '../lib/tournament-phase.js';

export const playerRouter = Router();

const rupeeAmount = z.number().int().min(1).max(1_000_000);
const MAX_TEAMMATES = 3;
const withdrawalSchema = z.object({
  amount: rupeeAmount,
  upiId: z.string().trim().min(3).max(120),
});
const profileSchema = z.object({
  displayName: z.string().trim().min(2).max(60),
});
const teamMemberSchema = z.object({
  uid: z.string().trim().min(1).max(100),
  name: z.string().trim().min(2).max(60),
});
const teamProfileSchema = z.object({
  bgmiName: z.string().trim().min(2).max(60),
  bgmiUid: z.string().trim().min(1).max(100),
});
const teamMemberIdSchema = z.string().cuid();

playerRouter.use(requireAuth, requireRole(UserRole.PLAYER));

playerRouter.patch('/profile', async (request, response) => {
  const { displayName } = profileSchema.parse(request.body);
  const user = await prisma.user.update({
    where: { id: readUserId(request) },
    data: { displayName },
    select: { id: true, email: true, displayName: true, role: true },
  });
  response.json(user);
});

playerRouter.get('/team-members', async (request, response) => {
  const members = await prisma.teamMember.findMany({
    where: { userId: readUserId(request) },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    select: { id: true, uid: true, name: true, createdAt: true },
  });
  response.json(members);
});

playerRouter.post('/team-members', async (request, response) => {
  const input = teamMemberSchema.parse(request.body);
  const userId = readUserId(request);
  const [profile, memberCount] = await Promise.all([
    prisma.user.findUniqueOrThrow({
      where: { id: userId },
      select: { bgmiName: true, bgmiUid: true },
    }),
    prisma.teamMember.count({ where: { userId } }),
  ]);
  if (!profile.bgmiName || !profile.bgmiUid) {
    throw new HttpError(409, 'Save your BGMI name and UID before adding teammates.');
  }
  if (memberCount >= MAX_TEAMMATES) {
    throw new HttpError(409, 'A team can have up to three teammates plus you.');
  }
  const member = await prisma.teamMember.create({
    data: { ...input, userId },
    select: { id: true, uid: true, name: true, createdAt: true },
  });
  response.status(201).json(member);
});

playerRouter.patch('/team-members/:id', async (request, response) => {
  const id = teamMemberIdSchema.parse(request.params.id);
  const input = teamMemberSchema.parse(request.body);
  const userId = readUserId(request);
  const updated = await prisma.teamMember.updateMany({
    where: { id, userId },
    data: input,
  });
  if (updated.count !== 1) throw new HttpError(404, 'Team member not found.');
  const member = await prisma.teamMember.findUniqueOrThrow({
    where: { id },
    select: { id: true, uid: true, name: true, createdAt: true },
  });
  response.json(member);
});

playerRouter.delete('/team-members/:id', async (request, response) => {
  const id = teamMemberIdSchema.parse(request.params.id);
  const removed = await prisma.teamMember.deleteMany({
    where: { id, userId: readUserId(request) },
  });
  if (removed.count !== 1) throw new HttpError(404, 'Team member not found.');
  response.status(204).end();
});

playerRouter.get('/team-profile', async (request, response) => {
  const profile = await prisma.user.findUniqueOrThrow({
    where: { id: readUserId(request) },
    select: { bgmiName: true, bgmiUid: true },
  });
  response.json(profile);
});

playerRouter.patch('/team-profile', async (request, response) => {
  const input = teamProfileSchema.parse(request.body);
  const profile = await prisma.user.update({
    where: { id: readUserId(request) },
    data: input,
    select: { bgmiName: true, bgmiUid: true },
  });
  response.json(profile);
});

playerRouter.get('/dashboard', async (request, response) => {
  const userId = readUserId(request);
  const [wallet, tournaments, registrations, transactions, withdrawals] = await Promise.all([
    prisma.wallet.findUnique({ where: { userId }, select: { balance: true } }),
    prisma.tournament.findMany({
      where: { publicationStatus: TournamentPublicationStatus.PUBLISHED },
      include: { winner: { select: { displayName: true, email: true } } },
      orderBy: { createdAt: 'desc' },
    }),
    prisma.registration.findMany({
      where: { userId },
      select: {
        tournamentId: true,
        paymentStatus: true,
        teamMembers: {
          select: { name: true, uid: true, isCaptain: true },
          orderBy: [{ isCaptain: 'desc' }, { createdAt: 'asc' }, { id: 'asc' }],
        },
      },
    }),
    prisma.walletTransaction.findMany({
      where: { userId },
      orderBy: { createdAt: 'desc' },
    }),
    prisma.withdrawal.findMany({
      where: { userId },
      orderBy: { requestedAt: 'desc' },
    }),
  ]);

  response.json({
    serverTime: new Date().toISOString(),
    balance: wallet?.balance ?? 0,
    tournaments: tournaments.map(serializeTournament),
    joinedTournamentIds: registrations.map((registration) => registration.tournamentId),
    pendingPaymentTournamentIds: registrations
      .filter((registration) => registration.paymentStatus === RegistrationPaymentStatus.PENDING)
      .map((registration) => registration.tournamentId),
    paidTournamentIds: registrations
      .filter((registration) => registration.paymentStatus === RegistrationPaymentStatus.PAID)
      .map((registration) => registration.tournamentId),
    registrationRosters: Object.fromEntries(
      registrations.map((registration) => [registration.tournamentId, registration.teamMembers]),
    ),
    transactions: transactions.map(serializeTransaction),
    withdrawals: withdrawals.map(serializeWithdrawal),
  });
});

playerRouter.post('/tournaments/:id/join', async (request, response) => {
  const userId = readUserId(request);
  const tournamentId = z.string().min(1).parse(request.params.id);
  const { roster, saveTeam = false } = joinTournamentBodySchema.parse(request.body ?? {});
  const result = await prisma.$transaction(
    async (transaction) => {
      const tournament = await transaction.tournament.findUnique({ where: { id: tournamentId } });
      if (
        !tournament ||
        tournament.publicationStatus !== TournamentPublicationStatus.PUBLISHED ||
        getTournamentPhase(tournament) !== 'REGISTRATION_OPEN'
      ) {
        throw new HttpError(409, 'This tournament is not open for registration.');
      }
      if (roster && tournament.format !== TournamentFormat.SQUAD) {
        throw new HttpError(400, 'A four-player roster can only be submitted for a squad tournament.');
      }
      if (roster && !hasUniqueRosterUids(roster)) {
        throw new HttpError(400, 'Each squad member must have a unique BGMI UID.');
      }
      if (await transaction.registration.findUnique({
        where: { userId_tournamentId: { userId, tournamentId } },
        select: { id: true },
      })) {
        throw new HttpError(409, 'You are already registered for this tournament.');
      }

      const reservedSlot = await transaction.tournament.updateMany({
        where: {
          id: tournamentId,
          publicationStatus: TournamentPublicationStatus.PUBLISHED,
          status: { in: [TournamentStatus.REGISTRATION_OPEN, TournamentStatus.LIVE] },
          registered: { lt: tournament.capacity },
        },
        data: { registered: { increment: 1 } },
      });
      if (reservedSlot.count !== 1) {
        throw new HttpError(409, 'This tournament is full or no longer open.');
      }

      const scheduled = hasTournamentSchedule(tournament);
      if (!scheduled && tournament.entryFee > 0) {
        const wallet = await transaction.wallet.updateMany({
          where: { userId, balance: { gte: tournament.entryFee } },
          data: { balance: { decrement: tournament.entryFee } },
        });
        if (wallet.count !== 1) {
          throw new HttpError(409, 'Your available balance is too low for this entry fee.');
        }
      }

      const paymentStatus = scheduled
        ? tournament.entryFee > 0
          ? RegistrationPaymentStatus.PENDING
          : RegistrationPaymentStatus.NOT_REQUIRED
        : tournament.entryFee > 0
          ? RegistrationPaymentStatus.PAID
          : RegistrationPaymentStatus.NOT_REQUIRED;
      if (saveTeam && roster) {
        await transaction.teamMember.deleteMany({ where: { userId } });
        await transaction.teamMember.createMany({
          data: roster.teammates.map((member) => ({ ...member, userId })),
        });
      }
      await transaction.registration.create({
        data: {
          userId,
          tournamentId,
          paymentStatus,
          ...(!scheduled && tournament.entryFee > 0 ? { paidAt: new Date() } : {}),
          ...(roster ? { teamMembers: { create: toRegistrationMembers(roster) } } : {}),
        },
      });
      if (!scheduled && tournament.entryFee > 0) {
        await transaction.walletTransaction.create({
          data: {
            userId,
            tournamentId,
            type: TransactionType.TOURNAMENT_ENTRY,
            title: 'Tournament entry',
            detail: tournament.title,
            amount: -tournament.entryFee,
            status: TransactionStatus.COMPLETE,
          },
        });
      }
      const wallet = await transaction.wallet.findUniqueOrThrow({
        where: { userId },
        select: { balance: true },
      });
      const teamMembers = saveTeam
        ? await transaction.teamMember.findMany({
            where: { userId },
            orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
            select: { id: true, uid: true, name: true, createdAt: true },
          })
        : undefined;
      return { tournamentId, paymentStatus, balance: wallet.balance, teamMembers };
    },
    { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
  );

  response.status(201).json(result);
});

playerRouter.patch('/tournaments/:id/registration/roster', async (request, response) => {
  const userId = readUserId(request);
  const tournamentId = z.string().min(1).parse(request.params.id);
  const { roster } = updateTournamentRosterBodySchema.parse(request.body);
  if (!hasUniqueRosterUids(roster)) {
    throw new HttpError(400, 'Each squad member must have a unique BGMI UID.');
  }

  const result = await prisma.$transaction(
    async (transaction) => {
      const tournament = await transaction.tournament.findUnique({ where: { id: tournamentId } });
      if (!tournament || getTournamentPhase(tournament) !== 'REGISTRATION_OPEN') {
        throw new HttpError(409, 'The squad roster can only be updated while registration is open.');
      }
      if (tournament.format !== TournamentFormat.SQUAD) {
        throw new HttpError(400, 'A squad roster can only be updated for a squad tournament.');
      }

      const registration = await transaction.registration.findUnique({
        where: { userId_tournamentId: { userId, tournamentId } },
        select: { id: true },
      });
      if (!registration) {
        throw new HttpError(404, 'Register for this tournament before adding a squad roster.');
      }

      await transaction.registration.update({
        where: { id: registration.id },
        data: {
          teamMembers: {
            deleteMany: {},
            create: toRegistrationMembers(roster),
          },
        },
      });

      const teamMembers = await transaction.tournamentRegistrationMember.findMany({
        where: { registrationId: registration.id },
        select: { name: true, uid: true, isCaptain: true },
        orderBy: [{ isCaptain: 'desc' }, { createdAt: 'asc' }, { id: 'asc' }],
      });
      return { tournamentId, teamMembers };
    },
    { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
  );

  response.json(result);
});

playerRouter.post('/tournaments/:id/pay', async (request, response) => {
  const userId = readUserId(request);
  const tournamentId = z.string().min(1).parse(request.params.id);
  const result = await prisma.$transaction(
    async (transaction) => {
      const tournament = await transaction.tournament.findUnique({ where: { id: tournamentId } });
      if (!tournament || !hasTournamentSchedule(tournament)) {
        throw new HttpError(404, 'Scheduled tournament not found.');
      }
      const phase = getTournamentPhase(tournament);
      if (phase === 'CANCELLED') throw new HttpError(409, 'This tournament has been cancelled.');
      const registration = await transaction.registration.findUnique({
        where: { userId_tournamentId: { userId, tournamentId } },
        select: { id: true, paymentStatus: true },
      });
      if (!registration) throw new HttpError(409, 'Register for this tournament before paying.');
      if (registration.paymentStatus === RegistrationPaymentStatus.PAID) {
        const wallet = await transaction.wallet.findUniqueOrThrow({
          where: { userId },
          select: { balance: true },
        });
        return { tournamentId, balance: wallet.balance, alreadyPaid: true };
      }
      if (phase !== 'PAYMENT_OPEN') {
        throw new HttpError(409, 'Payment is not open for this tournament right now.');
      }
      if (registration.paymentStatus !== RegistrationPaymentStatus.PENDING || tournament.entryFee <= 0) {
        throw new HttpError(409, 'No payment is due for this registration.');
      }

      const wallet = await transaction.wallet.updateMany({
        where: { userId, balance: { gte: tournament.entryFee } },
        data: { balance: { decrement: tournament.entryFee } },
      });
      if (wallet.count !== 1) {
        throw new HttpError(409, 'Your wallet balance is too low. Add balance and try again.');
      }
      const updated = await transaction.registration.updateMany({
        where: { id: registration.id, paymentStatus: RegistrationPaymentStatus.PENDING },
        data: { paymentStatus: RegistrationPaymentStatus.PAID, paidAt: new Date() },
      });
      if (updated.count !== 1) throw new HttpError(409, 'This payment was already completed.');
      await transaction.walletTransaction.create({
        data: {
          userId,
          tournamentId,
          type: TransactionType.TOURNAMENT_ENTRY,
          title: 'Tournament entry',
          detail: tournament.title,
          amount: -tournament.entryFee,
          status: TransactionStatus.COMPLETE,
        },
      });
      const updatedWallet = await transaction.wallet.findUniqueOrThrow({
        where: { userId },
        select: { balance: true },
      });
      return { tournamentId, balance: updatedWallet.balance };
    },
    { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
  );
  response.json(result);
});

playerRouter.post('/withdrawals', async (request, response) => {
  const input = withdrawalSchema.parse(request.body);
  const userId = readUserId(request);

  const withdrawal = await prisma.$transaction(
    async (transaction) => {
      const reserved = await transaction.wallet.updateMany({
        where: { userId, balance: { gte: input.amount } },
        data: { balance: { decrement: input.amount } },
      });
      if (reserved.count !== 1) {
        throw new HttpError(409, 'That amount is above your available balance.');
      }

      const requestRecord = await transaction.withdrawal.create({
        data: { userId, upiId: input.upiId, amount: input.amount, status: WithdrawalStatus.PENDING },
      });
      await transaction.walletTransaction.create({
        data: {
          userId,
          type: TransactionType.WITHDRAWAL_REQUEST,
          withdrawalId: requestRecord.id,
          title: 'Withdrawal requested',
          detail: 'Amount reserved · awaiting manual review',
          amount: -input.amount,
          status: TransactionStatus.PENDING,
        },
      });
      return requestRecord;
    },
    { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
  );

  response.status(201).json(serializeWithdrawal(withdrawal));
});
