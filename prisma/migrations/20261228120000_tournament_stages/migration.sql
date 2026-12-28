CREATE TYPE "RegistrationPaymentStatus" AS ENUM ('PENDING', 'PAID', 'NOT_REQUIRED');

ALTER TABLE "Tournament"
ADD COLUMN "registrationStartsAt" TIMESTAMP(3),
ADD COLUMN "registrationEndsAt" TIMESTAMP(3),
ADD COLUMN "paymentStartsAt" TIMESTAMP(3),
ADD COLUMN "paymentEndsAt" TIMESTAMP(3),
ADD COLUMN "liveAt" TIMESTAMP(3);

ALTER TABLE "Registration"
ADD COLUMN "paymentStatus" "RegistrationPaymentStatus" NOT NULL DEFAULT 'PAID',
ADD COLUMN "paidAt" TIMESTAMP(3);

UPDATE "Registration"
SET "paidAt" = "createdAt"
WHERE "paymentStatus" = 'PAID';
