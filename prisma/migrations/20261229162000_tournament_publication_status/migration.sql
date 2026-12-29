CREATE TYPE "TournamentPublicationStatus" AS ENUM ('REVIEW', 'PUBLISHED');

ALTER TABLE "Tournament"
ADD COLUMN "publicationStatus" "TournamentPublicationStatus" NOT NULL DEFAULT 'PUBLISHED';
