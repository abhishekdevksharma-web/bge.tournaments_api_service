CREATE TYPE "TeamInvitationStatus" AS ENUM ('PENDING', 'ACCEPTED', 'DECLINED', 'CANCELLED');

ALTER TABLE "User"
  ALTER COLUMN "email" DROP NOT NULL,
  ALTER COLUMN "passwordHash" DROP NOT NULL,
  ADD COLUMN "phone" TEXT,
  ADD COLUMN "phoneVerifiedAt" TIMESTAMP(3);

CREATE UNIQUE INDEX "User_phone_key" ON "User"("phone");

CREATE TABLE "TeamInvitation" (
  "id" TEXT NOT NULL,
  "senderUserId" TEXT NOT NULL,
  "targetUserId" TEXT NOT NULL,
  "status" "TeamInvitationStatus" NOT NULL DEFAULT 'PENDING',
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "TeamInvitation_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "TeamInvitation_senderUserId_fkey" FOREIGN KEY ("senderUserId")
    REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "TeamInvitation_targetUserId_fkey" FOREIGN KEY ("targetUserId")
    REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE INDEX "TeamInvitation_senderUserId_status_createdAt_idx"
  ON "TeamInvitation"("senderUserId", "status", "createdAt");
CREATE INDEX "TeamInvitation_targetUserId_status_createdAt_idx"
  ON "TeamInvitation"("targetUserId", "status", "createdAt");
CREATE UNIQUE INDEX "TeamInvitation_one_pending_pair_key"
  ON "TeamInvitation"("senderUserId", "targetUserId")
  WHERE "status" = 'PENDING';
