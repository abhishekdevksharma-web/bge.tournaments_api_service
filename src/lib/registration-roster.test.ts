import assert from 'node:assert/strict';
import test from 'node:test';
import {
  hasUniqueRosterUids,
  joinTournamentBodySchema,
  toRegistrationMembers,
  updateTournamentRosterBodySchema,
} from './registration-roster.js';

const roster = {
  captain: { name: ' Captain ', uid: '1001' },
  teammates: [
    { name: 'Player Two', uid: '1002' },
    { name: 'Player Three', uid: '1003' },
    { name: 'Player Four', uid: '1004' },
  ],
};

test('accepts and normalizes one captain with three teammates', () => {
  const parsed = joinTournamentBodySchema.parse({ roster });
  assert.ok(parsed.roster);

  assert.equal(parsed.roster?.captain.name, 'Captain');
  assert.equal(parsed.roster?.teammates.length, 3);
  assert.deepEqual(
    toRegistrationMembers(parsed.roster).map(({ name, isCaptain }) => ({ name, isCaptain })),
    [
      { name: 'Captain', isCaptain: true },
      { name: 'Player Two', isCaptain: false },
      { name: 'Player Three', isCaptain: false },
      { name: 'Player Four', isCaptain: false },
    ],
  );
});

test('keeps roster optional for clients that have not added roster UI yet', () => {
  assert.deepEqual(joinTournamentBodySchema.parse({}), {});
  assert.equal(joinTournamentBodySchema.parse({ roster, saveTeam: true }).saveTeam, true);
  assert.throws(() => joinTournamentBodySchema.parse({ saveTeam: true }));
  assert.throws(() => updateTournamentRosterBodySchema.parse({}));
});

test('rejects a roster with the wrong size or duplicate BGMI UIDs', () => {
  assert.throws(() =>
    joinTournamentBodySchema.parse({
      roster: { captain: roster.captain, teammates: roster.teammates.slice(0, 2) },
    }),
  );

  const duplicateUidRoster = joinTournamentBodySchema.parse({
    roster: {
      ...roster,
      teammates: [{ ...roster.teammates[0], uid: roster.captain.uid }, ...roster.teammates.slice(1)],
    },
  }).roster;

  assert.ok(duplicateUidRoster);
  assert.equal(hasUniqueRosterUids(duplicateUidRoster), false);
});
