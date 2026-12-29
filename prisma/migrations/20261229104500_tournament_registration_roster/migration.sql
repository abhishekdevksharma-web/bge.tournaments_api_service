CREATE TABLE "TournamentRegistrationMember" (
    "id" TEXT NOT NULL,
    "registrationId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "uid" TEXT NOT NULL,
    "isCaptain" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "TournamentRegistrationMember_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "TournamentRegistrationMember_registrationId_uid_key"
ON "TournamentRegistrationMember"("registrationId", "uid");

CREATE INDEX "TournamentRegistrationMember_registrationId_idx"
ON "TournamentRegistrationMember"("registrationId");

ALTER TABLE "TournamentRegistrationMember"
ADD CONSTRAINT "TournamentRegistrationMember_registrationId_fkey"
FOREIGN KEY ("registrationId") REFERENCES "Registration"("id")
ON DELETE CASCADE ON UPDATE CASCADE;
