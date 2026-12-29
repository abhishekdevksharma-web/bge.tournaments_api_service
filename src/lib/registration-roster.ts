import { z } from 'zod';

const registrationMemberSchema = z.object({
  name: z.string().trim().min(2).max(60),
  uid: z.string().trim().min(1).max(100),
});

export const tournamentRosterSchema = z.object({
  captain: registrationMemberSchema,
  teammates: z.array(registrationMemberSchema).length(3),
});

export const joinTournamentBodySchema = z.object({
  roster: tournamentRosterSchema.optional(),
  saveTeam: z.boolean().optional(),
}).refine(({ roster, saveTeam }) => !saveTeam || Boolean(roster), {
  path: ['roster'],
  message: 'A squad roster is required when saving team changes.',
});

export const updateTournamentRosterBodySchema = z.object({
  roster: tournamentRosterSchema,
});

export type TournamentRoster = NonNullable<
  z.infer<typeof joinTournamentBodySchema>['roster']
>;

export function hasUniqueRosterUids(roster: TournamentRoster): boolean {
  const uids = [roster.captain, ...roster.teammates].map((member) => member.uid);
  return new Set(uids).size === uids.length;
}

export function toRegistrationMembers(roster: TournamentRoster) {
  return [
    { ...roster.captain, isCaptain: true },
    ...roster.teammates.map((member) => ({ ...member, isCaptain: false })),
  ];
}
