ALTER TABLE "WebsiteRegistration"
ADD COLUMN "registrationId" TEXT;

CREATE UNIQUE INDEX "WebsiteRegistration_registrationId_key"
ON "WebsiteRegistration"("registrationId");

ALTER TABLE "WebsiteRegistration"
ADD CONSTRAINT "WebsiteRegistration_registrationId_fkey"
FOREIGN KEY ("registrationId") REFERENCES "Registration"("id")
ON DELETE SET NULL ON UPDATE CASCADE;
