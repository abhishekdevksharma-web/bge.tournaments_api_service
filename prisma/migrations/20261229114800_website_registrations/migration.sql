CREATE TABLE "WebsiteRegistration" (
    "id" TEXT NOT NULL,
    "tournamentId" TEXT NOT NULL,
    "fullName" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "WebsiteRegistration_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "WebsiteRegistration_tournamentId_email_key"
ON "WebsiteRegistration"("tournamentId", "email");

CREATE INDEX "WebsiteRegistration_tournamentId_createdAt_idx"
ON "WebsiteRegistration"("tournamentId", "createdAt");

ALTER TABLE "WebsiteRegistration"
ADD CONSTRAINT "WebsiteRegistration_tournamentId_fkey"
FOREIGN KEY ("tournamentId") REFERENCES "Tournament"("id")
ON DELETE CASCADE ON UPDATE CASCADE;
