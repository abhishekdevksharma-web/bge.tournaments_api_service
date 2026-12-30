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
import { canCancelRegistration } from '../lib/registration-policy.js';
import { serializeTournament, serializeTransaction, serializeWithdrawal } from '../lib/serializers.js';
import { getTournamentPhase, hasTournamentSchedule } from '../lib/tournament-phase.js';
import {
  normalizePhoneNumber,
  verifyPhoneEmailJwt,
  verifyPhoneEmailUserJson,
  verifyPhoneEmailWebAccessToken,
} from '../lib/phone-email.js';
import { env } from '../config/env.js';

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
const teamInvitationIdSchema = z.string().cuid();
const teamInvitationBodySchema = z.object({
  phone: z.string().trim().min(8).max(24),
});
const teamInvitationDecisionSchema = z.object({
  decision: z.enum(['ACCEPT', 'DECLINE']),
});

playerRouter.use(requireAuth, requireRole(UserRole.PLAYER));

playerRouter.patch('/profile', async (request, response) => {
  const { displayName } = profileSchema.parse(request.body);
  const user = await prisma.user.update({
    where: { id: readUserId(request) },
    data: { displayName },
    select: { id: true, email: true, phone: true, displayName: true, role: true },
  });
  response.json(user);
});

playerRouter.post('/phone', async (request, response) => {
  const input = z.union([
    z.object({
      accessToken: z.string().min(1).max(4096),
      clientId: z.string().trim().min(1).max(256),
    }),
    z.object({ accessToken: z.string().min(1).max(4096) }),
    z.object({ userJsonUrl: z.string().min(1).max(2048) }),
  ]).parse(request.body);
  const userId = readUserId(request);
  const { phone } = 'userJsonUrl' in input
    ? await verifyPhoneEmailUserJson(input.userJsonUrl)
    : 'clientId' in input
      ? await verifyPhoneEmailWebAccessToken(
        input.accessToken,
        input.clientId,
        env.PHONE_EMAIL_API_KEY,
      )
      : verifyPhoneEmailJwt(input.accessToken, env.PHONE_EMAIL_API_KEY);
  const existing = await prisma.user.findUnique({ where: { phone }, select: { id: true } });
  if (existing && existing.id !== userId) {
    throw new HttpError(409, 'This verified number is already linked to another BGE account.');
  }

  try {
    const user = await prisma.user.update({
      where: { id: userId },
      data: { phone, phoneVerifiedAt: new Date() },
      select: { id: true, email: true, phone: true, displayName: true, role: true },
    });
    response.json(user);
  } catch (cause) {
    if (
      cause instanceof Prisma.PrismaClientKnownRequestError &&
      cause.code === 'P2002'
    ) {
      throw new HttpError(409, 'This verified number is already linked to another BGE account.');
    }
    throw cause;
  }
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
  try {
    const member = await prisma.$transaction(async (transaction) => {
      const [profile, memberCount, pendingInvitations] = await Promise.all([
        transaction.user.findUniqueOrThrow({
          where: { id: userId },
          select: { bgmiName: true, bgmiUid: true },
        }),
        transaction.teamMember.count({ where: { userId } }),
        transaction.teamInvitation.count({ where: { senderUserId: userId, status: 'PENDING' } }),
      ]);
      if (!profile.bgmiName || !profile.bgmiUid) {
        throw new HttpError(409, 'Save your BGMI name and UID before adding teammates.');
      }
      if (memberCount + pendingInvitations >= MAX_TEAMMATES) {
        throw new HttpError(409, 'A team can have up to three teammates plus you.');
      }
      return transaction.teamMember.create({
        data: { ...input, userId },
        select: { id: true, uid: true, name: true, createdAt: true },
      });
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
    response.status(201).json(member);
  } catch (cause) {
    if (
      cause instanceof Prisma.PrismaClientKnownRequestError &&
      (cause.code === 'P2034' || cause.code === 'P2002')
    ) {
      throw new HttpError(409, 'This teammate conflicts with a roster change. Refresh and try again.');
    }
    throw cause;
  }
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

playerRouter.get('/team-invitations', async (request, response) => {
  const userId = readUserId(request);
  const [incoming, outgoing] = await Promise.all([
    prisma.teamInvitation.findMany({
      where: { targetUserId: userId, status: 'PENDING' },
      orderBy: { createdAt: 'asc' },
      select: {
        id: true,
        createdAt: true,
        sender: { select: { displayName: true, bgmiName: true } },
      },
    }),
    prisma.teamInvitation.findMany({
      where: { senderUserId: userId, status: 'PENDING' },
      orderBy: { createdAt: 'asc' },
      select: {
        id: true,
        createdAt: true,
        target: { select: { bgmiName: true, bgmiUid: true } },
      },
    }),
  ]);
  response.json({
    incoming: incoming.map(({ id, createdAt, sender }) => ({
      id,
      createdAt,
      senderName: sender.bgmiName ?? sender.displayName,
    })),
    outgoing: outgoing.map(({ id, createdAt, target }) => ({
      id,
      createdAt,
      name: target.bgmiName ?? 'BGE player',
      uid: target.bgmiUid ?? '',
    })),
  });
});

playerRouter.post('/team-invitations', async (request, response) => {
  const input = teamInvitationBodySchema.parse(request.body);
  const phone = normalizePhoneNumber(input.phone);
  if (!phone) {
    throw new HttpError(400, 'Enter the teammate number with its country code, such as +91.');
  }

  const senderUserId = readUserId(request);
  try {
    const result = await prisma.$transaction(async (transaction) => {
      const [sender, target, members, pendingInvitations] = await Promise.all([
        transaction.user.findUniqueOrThrow({
          where: { id: senderUserId },
          select: { bgmiName: true, bgmiUid: true },
        }),
        transaction.user.findUnique({
          where: { phone },
          select: { id: true, bgmiName: true, bgmiUid: true },
        }),
        transaction.teamMember.findMany({
          where: { userId: senderUserId },
          select: { uid: true },
        }),
        transaction.teamInvitation.count({
          where: { senderUserId, status: 'PENDING' },
        }),
      ]);
      if (!sender.bgmiName || !sender.bgmiUid) {
        throw new HttpError(409, 'Save your BGMI name and UID before inviting a teammate.');
      }
      if (!target || !target.bgmiName || !target.bgmiUid) {
        throw new HttpError(404, 'No BGE player with saved BGMI details is linked to this verified number.');
      }
      if (target.id === senderUserId) {
        throw new HttpError(400, 'You cannot add your own account as a teammate.');
      }
      if (members.length + pendingInvitations >= MAX_TEAMMATES) {
        throw new HttpError(409, 'A team can have up to three teammates plus you.');
      }
      if ([sender.bgmiUid, ...members.map((member) => member.uid)].includes(target.bgmiUid)) {
        throw new HttpError(409, 'This player is already in your roster.');
      }

      const existingInvitation = await transaction.teamInvitation.findFirst({
        where: { senderUserId, targetUserId: target.id, status: 'PENDING' },
        select: { id: true },
      });
      if (existingInvitation) {
        throw new HttpError(409, 'A teammate request is already pending for this player.');
      }

      const invitation = await transaction.teamInvitation.create({
        data: { senderUserId, targetUserId: target.id },
        select: { id: true, createdAt: true },
      });
      return { invitation, target };
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
    response.status(201).json({
      id: result.invitation.id,
      createdAt: result.invitation.createdAt,
      name: result.target.bgmiName,
      uid: result.target.bgmiUid,
    });
  } catch (cause) {
    if (
      cause instanceof Prisma.PrismaClientKnownRequestError &&
      (cause.code === 'P2034' || cause.code === 'P2002')
    ) {
      throw new HttpError(409, 'This teammate request conflicts with a roster change. Refresh and try again.');
    }
    throw cause;
  }
});

playerRouter.patch('/team-invitations/:id', async (request, response) => {
  const id = teamInvitationIdSchema.parse(request.params.id);
  const { decision } = teamInvitationDecisionSchema.parse(request.body);
  const targetUserId = readUserId(request);

  try {
    const result = await prisma.$transaction(async (transaction) => {
      const invitation = await transaction.teamInvitation.findFirst({
        where: { id, targetUserId, status: 'PENDING' },
        select: { id: true, senderUserId: true },
      });
      if (!invitation) throw new HttpError(404, 'Pending teammate request not found.');

      if (decision === 'DECLINE') {
        await transaction.teamInvitation.update({
          where: { id: invitation.id },
          data: { status: 'DECLINED' },
        });
        return { accepted: false };
      }

      const [senderProfile, targetProfile, members, pendingInvitations] = await Promise.all([
        transaction.user.findUniqueOrThrow({
          where: { id: invitation.senderUserId },
          select: { bgmiUid: true },
        }),
        transaction.user.findUniqueOrThrow({
          where: { id: targetUserId },
          select: { bgmiName: true, bgmiUid: true },
        }),
        transaction.teamMember.findMany({
          where: { userId: invitation.senderUserId },
          select: { uid: true },
        }),
        transaction.teamInvitation.count({
          where: { senderUserId: invitation.senderUserId, status: 'PENDING' },
        }),
      ]);
      if (!targetProfile.bgmiName || !targetProfile.bgmiUid) {
        throw new HttpError(409, 'Save your BGMI name and UID before accepting teammate requests.');
      }
      if (members.length + pendingInvitations > MAX_TEAMMATES) {
        throw new HttpError(409, 'The inviting player’s squad is full.');
      }
      if ([senderProfile.bgmiUid, ...members.map((member) => member.uid)].includes(targetProfile.bgmiUid)) {
        throw new HttpError(409, 'Your BGMI UID is already in this player’s roster.');
      }

      await transaction.teamMember.create({
        data: {
          userId: invitation.senderUserId,
          name: targetProfile.bgmiName,
          uid: targetProfile.bgmiUid,
        },
      });
      await transaction.teamInvitation.update({
        where: { id: invitation.id },
        data: { status: 'ACCEPTED' },
      });
      return { accepted: true };
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
    response.json(result);
  } catch (cause) {
    if (
      cause instanceof Prisma.PrismaClientKnownRequestError &&
      (cause.code === 'P2034' || cause.code === 'P2002')
    ) {
      throw new HttpError(409, 'This teammate request conflicts with a roster change. Refresh and try again.');
    }
    throw cause;
  }
});

playerRouter.delete('/team-invitations/:id', async (request, response) => {
  const id = teamInvitationIdSchema.parse(request.params.id);
  const removed = await prisma.teamInvitation.updateMany({
    where: { id, senderUserId: readUserId(request), status: 'PENDING' },
    data: { status: 'CANCELLED' },
  });
  if (removed.count !== 1) throw new HttpError(404, 'Pending teammate request not found.');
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

playerRouter.delete('/tournaments/:id/registration', async (request, response) => {
  const userId = readUserId(request);
  const tournamentId = z.string().min(1).parse(request.params.id);
  const result = await prisma.$transaction(
    async (transaction) => {
      const tournament = await transaction.tournament.findUnique({ where: { id: tournamentId } });
      if (!tournament || tournament.publicationStatus !== TournamentPublicationStatus.PUBLISHED) {
        throw new HttpError(404, 'Tournament not found.');
      }

      const registration = await transaction.registration.findUnique({
        where: { userId_tournamentId: { userId, tournamentId } },
        select: { id: true, paymentStatus: true },
      });
      if (!registration) throw new HttpError(404, 'You are not registered for this tournament.');
      if (!canCancelRegistration(getTournamentPhase(tournament), registration.paymentStatus)) {
        throw new HttpError(409, 'Registration can only be cancelled before payment and before the tournament starts.');
      }

      const releasedSlot = await transaction.tournament.updateMany({
        where: {
          id: tournamentId,
          publicationStatus: TournamentPublicationStatus.PUBLISHED,
          registered: { gt: 0 },
        },
        data: { registered: { decrement: 1 } },
      });
      if (releasedSlot.count !== 1) {
        throw new HttpError(409, 'This registration has already changed.');
      }

      await transaction.registration.delete({ where: { id: registration.id } });
      const updatedTournament = await transaction.tournament.findUniqueOrThrow({
        where: { id: tournamentId },
        select: { registered: true },
      });
      return { tournamentId, registered: updatedTournament.registered };
    },
    { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
  );

  response.json(result);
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
