import { Prisma, RegistrationPaymentStatus, TransactionStatus, TransactionType, TournamentAccent, TournamentFormat, TournamentStatus, UserRole, WithdrawalStatus, } from '@prisma/client';
import { Router } from 'express';
import { z } from 'zod';
import { requireAuth, requireRole, readUserId } from '../middleware/auth.js';
import { HttpError } from '../lib/http-error.js';
import { normalizeEmail } from '../lib/password.js';
import { prisma } from '../lib/prisma.js';
import { serializeTournament, serializeWithdrawal } from '../lib/serializers.js';
import { getTournamentPhase, hasTournamentSchedule } from '../lib/tournament-phase.js';
export const adminRouter = Router();
const games = ['BGMI', 'VALORANT', 'FREE FIRE MAX'];
const formats = ['Solo', 'Duo', 'Squad'];
const formatValues = {
    Solo: TournamentFormat.SOLO,
    Duo: TournamentFormat.DUO,
    Squad: TournamentFormat.SQUAD,
};
const tournamentFields = {
    title: z.string().trim().min(3).max(80),
    game: z.enum(games),
    format: z.enum(formats),
    entryFee: z.number().int().min(0).max(1_000_000),
    prizePool: z.number().int().min(1).max(10_000_000),
    capacity: z.number().int().min(2).max(100_000),
};
const scheduleFieldNames = [
    'registrationStartsAt',
    'registrationEndsAt',
    'paymentStartsAt',
    'paymentEndsAt',
    'liveAt',
];
const scheduleFields = {
    registrationStartsAt: z.string().datetime({ offset: true }),
    registrationEndsAt: z.string().datetime({ offset: true }),
    paymentStartsAt: z.string().datetime({ offset: true }),
    paymentEndsAt: z.string().datetime({ offset: true }),
    liveAt: z.string().datetime({ offset: true }),
};
function validateScheduleOrder(input, context) {
    const provided = scheduleFieldNames.filter((field) => input[field] !== undefined);
    if (!provided.length)
        return;
    for (const field of scheduleFieldNames) {
        if (input[field] === undefined) {
            context.addIssue({
                code: z.ZodIssueCode.custom,
                path: [field],
                message: 'Provide every stage time when changing the tournament schedule.',
            });
        }
    }
    if (provided.length !== scheduleFieldNames.length)
        return;
    const times = scheduleFieldNames.map((field) => Date.parse(input[field] ?? ''));
    const registrationStart = times[0] ?? Number.NaN;
    const registrationEnd = times[1] ?? Number.NaN;
    const paymentStart = times[2] ?? Number.NaN;
    const paymentEnd = times[3] ?? Number.NaN;
    const liveAt = times[4] ?? Number.NaN;
    if (registrationStart >= registrationEnd) {
        context.addIssue({
            code: z.ZodIssueCode.custom,
            path: ['registrationEndsAt'],
            message: 'Registration must end after it starts.',
        });
    }
    if (registrationEnd > paymentStart) {
        context.addIssue({
            code: z.ZodIssueCode.custom,
            path: ['paymentStartsAt'],
            message: 'Payment must start after registration closes.',
        });
    }
    if (paymentStart >= paymentEnd) {
        context.addIssue({
            code: z.ZodIssueCode.custom,
            path: ['paymentEndsAt'],
            message: 'Payment must end after it starts.',
        });
    }
    if (paymentEnd > liveAt) {
        context.addIssue({
            code: z.ZodIssueCode.custom,
            path: ['liveAt'],
            message: 'The live start must be after the payment window closes.',
        });
    }
}
const createTournamentSchema = z
    .object({ ...tournamentFields, ...scheduleFields })
    .superRefine(validateScheduleOrder);
const updateTournamentSchema = z
    .object({ ...tournamentFields, ...scheduleFields })
    .partial()
    .refine((input) => Object.keys(input).length > 0, 'At least one field is required.')
    .superRefine(validateScheduleOrder);
const resultSchema = z.object({
    winnerEmail: z.string().trim().email().max(254),
    prizeAmount: z.number().int().min(1).max(10_000_000),
});
const reviewSchema = z.object({ outcome: z.enum(['Paid', 'Rejected']) });
adminRouter.use(requireAuth, requireRole(UserRole.ADMIN));
adminRouter.get('/dashboard', async (_request, response) => {
    const [tournaments, withdrawals, registrations, playerCount] = await Promise.all([
        prisma.tournament.findMany({
            include: { winner: { select: { displayName: true, email: true } } },
            orderBy: { createdAt: 'desc' },
        }),
        prisma.withdrawal.findMany({
            include: { user: { select: { email: true, displayName: true } } },
            orderBy: { requestedAt: 'desc' },
        }),
        prisma.registration.count({
            where: { tournament: { status: { in: [TournamentStatus.REGISTRATION_OPEN, TournamentStatus.LIVE] } } },
        }),
        prisma.user.count({ where: { role: UserRole.PLAYER } }),
    ]);
    response.json({
        serverTime: new Date().toISOString(),
        balance: 0,
        tournaments: tournaments.map(serializeTournament),
        joinedTournamentIds: [],
        transactions: [],
        withdrawals: withdrawals.map((item) => ({
            ...serializeWithdrawal(item),
            playerEmail: item.user.email,
            playerDisplayName: item.user.displayName,
        })),
        stats: {
            openTournaments: tournaments.filter((item) => item.status === TournamentStatus.REGISTRATION_OPEN || item.status === TournamentStatus.LIVE).length,
            activeRegistrations: registrations,
            totalPrizePool: tournaments.reduce((total, item) => total + item.prizePool, 0),
            pendingWithdrawals: withdrawals.filter((item) => item.status === WithdrawalStatus.PENDING).length,
            players: playerCount,
        },
    });
});
adminRouter.post('/tournaments', async (request, response) => {
    const input = createTournamentSchema.parse(request.body);
    const tournament = await prisma.tournament.create({
        data: {
            title: input.title,
            game: input.game,
            format: formatValues[input.format],
            startsAt: new Date(input.liveAt).toISOString(),
            entryFee: input.entryFee,
            prizePool: input.prizePool,
            capacity: input.capacity,
            registrationStartsAt: new Date(input.registrationStartsAt),
            registrationEndsAt: new Date(input.registrationEndsAt),
            paymentStartsAt: new Date(input.paymentStartsAt),
            paymentEndsAt: new Date(input.paymentEndsAt),
            liveAt: new Date(input.liveAt),
            accent: input.game === 'VALORANT'
                ? TournamentAccent.CYAN
                : input.game === 'FREE FIRE MAX'
                    ? TournamentAccent.ORANGE
                    : TournamentAccent.PURPLE,
            rules: `${input.format} format · Room details are shared with registered players before the start.`,
        },
        include: { winner: { select: { displayName: true, email: true } } },
    });
    response.status(201).json(serializeTournament(tournament));
});
adminRouter.patch('/tournaments/:id', async (request, response) => {
    const id = z.string().min(1).parse(request.params.id);
    const input = updateTournamentSchema.parse(request.body);
    const current = await prisma.tournament.findUnique({ where: { id } });
    if (!current)
        throw new HttpError(404, 'Tournament not found.');
    if (current.status === TournamentStatus.CANCELLED || current.status === TournamentStatus.COMPLETED) {
        throw new HttpError(409, 'This tournament can no longer be edited.');
    }
    if (input.capacity !== undefined && input.capacity < current.registered) {
        throw new HttpError(400, 'Player slots cannot be lower than the current registrations.');
    }
    if (input.entryFee !== undefined && input.entryFee !== current.entryFee && current.registered > 0) {
        throw new HttpError(409, 'Entry fee cannot change after players have registered.');
    }
    const updated = await prisma.tournament.update({
        where: { id },
        data: {
            ...(input.title !== undefined ? { title: input.title } : {}),
            ...(input.game !== undefined ? { game: input.game } : {}),
            ...(input.entryFee !== undefined ? { entryFee: input.entryFee } : {}),
            ...(input.prizePool !== undefined ? { prizePool: input.prizePool } : {}),
            ...(input.capacity !== undefined ? { capacity: input.capacity } : {}),
            ...(input.registrationStartsAt !== undefined
                ? { registrationStartsAt: new Date(input.registrationStartsAt) }
                : {}),
            ...(input.registrationEndsAt !== undefined
                ? { registrationEndsAt: new Date(input.registrationEndsAt) }
                : {}),
            ...(input.paymentStartsAt !== undefined
                ? { paymentStartsAt: new Date(input.paymentStartsAt) }
                : {}),
            ...(input.paymentEndsAt !== undefined ? { paymentEndsAt: new Date(input.paymentEndsAt) } : {}),
            ...(input.liveAt !== undefined
                ? { liveAt: new Date(input.liveAt), startsAt: new Date(input.liveAt).toISOString() }
                : {}),
            ...(input.format ? { format: formatValues[input.format] } : {}),
            ...(input.game
                ? {
                    accent: input.game === 'VALORANT'
                        ? TournamentAccent.CYAN
                        : input.game === 'FREE FIRE MAX'
                            ? TournamentAccent.ORANGE
                            : TournamentAccent.PURPLE,
                }
                : {}),
        },
        include: { winner: { select: { displayName: true, email: true } } },
    });
    response.json(serializeTournament(updated));
});
adminRouter.post('/tournaments/:id/live', async (request, response) => {
    const id = z.string().min(1).parse(request.params.id);
    const current = await prisma.tournament.findUnique({ where: { id } });
    if (!current)
        throw new HttpError(404, 'Tournament not found.');
    if (hasTournamentSchedule(current) && getTournamentPhase(current) !== 'LIVE') {
        throw new HttpError(409, 'This tournament will go live at its scheduled time.');
    }
    const updated = await prisma.tournament.updateMany({
        where: { id, status: TournamentStatus.REGISTRATION_OPEN },
        data: { status: TournamentStatus.LIVE },
    });
    if (updated.count !== 1) {
        throw new HttpError(409, 'Only a tournament open for registration can be marked live.');
    }
    const tournament = await prisma.tournament.findUniqueOrThrow({
        where: { id },
        include: { winner: { select: { displayName: true, email: true } } },
    });
    response.json(serializeTournament(tournament));
});
adminRouter.get('/tournaments/:id/registrations', async (request, response) => {
    const id = z.string().min(1).parse(request.params.id);
    const tournament = await prisma.tournament.findUnique({ where: { id }, select: { id: true } });
    if (!tournament)
        throw new HttpError(404, 'Tournament not found.');
    const registrations = await prisma.registration.findMany({
        where: { tournamentId: id },
        include: { user: { select: { displayName: true, email: true } } },
        orderBy: { createdAt: 'asc' },
    });
    response.json(registrations.map((registration) => ({
        id: registration.id,
        displayName: registration.user.displayName,
        email: registration.user.email,
        registeredAt: registration.createdAt.toISOString(),
        paymentStatus: registration.paymentStatus === RegistrationPaymentStatus.NOT_REQUIRED
            ? 'Not required'
            : registration.paymentStatus === RegistrationPaymentStatus.PAID
                ? 'Paid'
                : 'Pending',
    })));
});
adminRouter.post('/tournaments/:id/cancel', async (request, response) => {
    const id = z.string().min(1).parse(request.params.id);
    const result = await prisma.$transaction(async (transaction) => {
        const tournament = await transaction.tournament.findUnique({ where: { id } });
        if (!tournament ||
            (tournament.status !== TournamentStatus.REGISTRATION_OPEN && tournament.status !== TournamentStatus.LIVE)) {
            throw new HttpError(409, 'This tournament cannot be cancelled.');
        }
        const cancelled = await transaction.tournament.updateMany({
            where: {
                id,
                status: { in: [TournamentStatus.REGISTRATION_OPEN, TournamentStatus.LIVE] },
            },
            data: { status: TournamentStatus.CANCELLED },
        });
        if (cancelled.count !== 1)
            throw new HttpError(409, 'This tournament has already changed.');
        if (tournament.entryFee > 0) {
            const registrations = await transaction.registration.findMany({
                where: { tournamentId: id, paymentStatus: RegistrationPaymentStatus.PAID },
                select: { userId: true },
            });
            for (const registration of registrations) {
                await transaction.wallet.update({
                    where: { userId: registration.userId },
                    data: { balance: { increment: tournament.entryFee } },
                });
                await transaction.walletTransaction.create({
                    data: {
                        userId: registration.userId,
                        tournamentId: id,
                        type: TransactionType.ENTRY_REFUND,
                        title: 'Entry fee returned',
                        detail: `${tournament.title} · cancelled`,
                        amount: tournament.entryFee,
                        status: TransactionStatus.COMPLETE,
                    },
                });
            }
        }
        return {
            id,
            refundedPlayers: tournament.entryFee > 0
                ? await transaction.registration.count({
                    where: { tournamentId: id, paymentStatus: RegistrationPaymentStatus.PAID },
                })
                : 0,
        };
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
    response.json(result);
});
adminRouter.post('/tournaments/:id/results', async (request, response) => {
    const id = z.string().min(1).parse(request.params.id);
    const input = resultSchema.parse(request.body);
    const adminId = readUserId(request);
    const result = await prisma.$transaction(async (transaction) => {
        const tournament = await transaction.tournament.findUnique({ where: { id } });
        if (!tournament || tournament.status === TournamentStatus.CANCELLED) {
            throw new HttpError(404, 'Tournament not found or cancelled.');
        }
        if ((hasTournamentSchedule(tournament) && getTournamentPhase(tournament) !== 'LIVE') ||
            (!hasTournamentSchedule(tournament) && tournament.status !== TournamentStatus.LIVE)) {
            throw new HttpError(409, 'Results can only be recorded after the tournament goes live.');
        }
        if (tournament.prizeAwarded)
            throw new HttpError(409, 'The prize has already been recorded.');
        if (input.prizeAmount > tournament.prizePool) {
            throw new HttpError(400, 'Prize amount cannot exceed the tournament prize pool.');
        }
        const winner = await transaction.user.findUnique({
            where: { email: normalizeEmail(input.winnerEmail) },
            select: { id: true, displayName: true },
        });
        const winnerRegistration = winner
            ? await transaction.registration.findUnique({
                where: { userId_tournamentId: { userId: winner.id, tournamentId: id } },
                select: { paymentStatus: true },
            })
            : null;
        if (!winner ||
            !winnerRegistration ||
            winnerRegistration.paymentStatus === RegistrationPaymentStatus.PENDING) {
            throw new HttpError(400, 'Winner must be a player registered for this tournament.');
        }
        await transaction.tournament.update({
            where: { id },
            data: {
                status: TournamentStatus.COMPLETED,
                winnerUserId: winner.id,
                prizeAwarded: true,
            },
        });
        await transaction.wallet.update({
            where: { userId: winner.id },
            data: { balance: { increment: input.prizeAmount } },
        });
        const prizeTransaction = await transaction.walletTransaction.create({
            data: {
                userId: winner.id,
                tournamentId: id,
                type: TransactionType.PRIZE,
                title: 'Tournament prize',
                detail: `${tournament.title} · ${winner.displayName}`,
                amount: input.prizeAmount,
                status: TransactionStatus.COMPLETE,
            },
        });
        return { winner: winner.displayName, prizeAmount: input.prizeAmount, transactionId: prizeTransaction.id, recordedBy: adminId };
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
    response.json(result);
});
adminRouter.get('/withdrawals', async (_request, response) => {
    const withdrawals = await prisma.withdrawal.findMany({
        include: { user: { select: { email: true, displayName: true } } },
        orderBy: { requestedAt: 'desc' },
    });
    response.json(withdrawals.map((item) => ({
        ...serializeWithdrawal(item),
        playerEmail: item.user.email,
        playerDisplayName: item.user.displayName,
    })));
});
adminRouter.patch('/withdrawals/:id', async (request, response) => {
    const id = z.string().min(1).parse(request.params.id);
    const { outcome } = reviewSchema.parse(request.body);
    const reviewedById = readUserId(request);
    const withdrawal = await prisma.$transaction(async (transaction) => {
        const current = await transaction.withdrawal.findUnique({ where: { id } });
        if (!current)
            throw new HttpError(404, 'Withdrawal request not found.');
        if (current.status !== WithdrawalStatus.PENDING) {
            throw new HttpError(409, 'This withdrawal request has already been reviewed.');
        }
        const status = outcome === 'Paid' ? WithdrawalStatus.PAID : WithdrawalStatus.REJECTED;
        const updatedCount = await transaction.withdrawal.updateMany({
            where: { id, status: WithdrawalStatus.PENDING },
            data: { status, reviewedAt: new Date(), reviewedById },
        });
        if (updatedCount.count !== 1)
            throw new HttpError(409, 'This withdrawal request has already been reviewed.');
        await transaction.walletTransaction.updateMany({
            where: { withdrawalId: id, type: TransactionType.WITHDRAWAL_REQUEST },
            data: { status: outcome === 'Paid' ? TransactionStatus.PAID : TransactionStatus.REJECTED },
        });
        if (outcome === 'Rejected') {
            await transaction.wallet.update({
                where: { userId: current.userId },
                data: { balance: { increment: current.amount } },
            });
            await transaction.walletTransaction.create({
                data: {
                    userId: current.userId,
                    type: TransactionType.WITHDRAWAL_REFUND,
                    title: 'Withdrawal returned',
                    detail: 'Request rejected · reserved amount released',
                    amount: current.amount,
                    status: TransactionStatus.COMPLETE,
                },
            });
        }
        return transaction.withdrawal.findUniqueOrThrow({ where: { id } });
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
    response.json(serializeWithdrawal(withdrawal));
});
//# sourceMappingURL=admin.js.map