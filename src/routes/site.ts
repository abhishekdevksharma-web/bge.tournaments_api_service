import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { Prisma, TournamentPublicationStatus, TournamentStatus } from '@prisma/client';
import { z } from 'zod';
import { normalizeEmail } from '../lib/password.js';
import { HttpError } from '../lib/http-error.js';
import { prisma } from '../lib/prisma.js';
import { getTournamentPhase } from '../lib/tournament-phase.js';
import { serializeTournament } from '../lib/serializers.js';

export const siteRouter = Router();

const registrationLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  limit: 10,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many registration attempts. Try again later.' },
});

export const websiteRegistrationSchema = z.object({
  tournamentId: z.string().min(1).max(64),
  fullName: z.string().trim().min(2).max(60),
  phone: z.string()
    .trim()
    .min(8)
    .max(25)
    .transform((value) => value.replace(/[\s()-]/g, ''))
    .refine((value) => /^\+[1-9]\d{7,14}$/.test(value), 'Enter a valid mobile number.'),
  email: z.string().trim().email().max(254),
  termsAccepted: z.literal(true),
}).strict();

siteRouter.get('/tournaments', async (_request, response) => {
  const tournaments = await prisma.tournament.findMany({
    where: {
      publicationStatus: TournamentPublicationStatus.PUBLISHED,
      status: { in: [TournamentStatus.REGISTRATION_OPEN, TournamentStatus.LIVE] },
    },
    include: { winner: { select: { displayName: true, email: true } } },
    orderBy: { createdAt: 'desc' },
  });

  response.json({
    tournaments: tournaments
      .map(serializeTournament)
      .filter(({ phase }) => phase === 'REGISTRATION_OPEN' || phase === 'LIVE'),
  });
});

siteRouter.post('/registrations', registrationLimiter, async (request, response) => {
  const input = websiteRegistrationSchema.parse(request.body);
  const email = normalizeEmail(input.email);

  const result = await prisma.$transaction(async (transaction) => {
    const existingAccount = await transaction.user.findFirst({
      where: { OR: [{ email }, { phone: input.phone }] },
      select: { id: true },
    });
    if (existingAccount) return { status: 'ACCOUNT_EXISTS' as const };

    const tournament = await transaction.tournament.findUnique({
      where: { id: input.tournamentId },
    });
    if (
      !tournament ||
      tournament.publicationStatus !== TournamentPublicationStatus.PUBLISHED ||
      getTournamentPhase(tournament) !== 'REGISTRATION_OPEN'
    ) {
      throw new HttpError(409, 'This tournament is not open for registration.');
    }

    const existingWebsiteRegistration = await transaction.websiteRegistration.findUnique({
      where: { tournamentId_email: { tournamentId: tournament.id, email } },
      select: { id: true },
    });
    if (existingWebsiteRegistration) {
      throw new HttpError(409, 'Your website details are already saved for this tournament.');
    }

    return transaction.websiteRegistration.create({
      data: {
        tournamentId: tournament.id,
        fullName: input.fullName,
        phone: input.phone,
        email,
      },
      select: {
        id: true,
        fullName: true,
        phone: true,
        email: true,
        createdAt: true,
        tournament: { select: { title: true } },
      },
    });
  }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });

  if ('status' in result) {
    response.status(200).json(result);
    return;
  }

  response.status(201).json({
    status: 'SAVED',
    id: result.id,
    fullName: result.fullName,
    phone: result.phone,
    email: result.email,
    tournament: result.tournament.title,
    submittedAt: result.createdAt.toISOString(),
  });
});
