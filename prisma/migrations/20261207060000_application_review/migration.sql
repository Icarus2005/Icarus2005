-- Owner-only application review snapshots. No browser IDs, credentials, or submission state.
CREATE TABLE "ApplicationReview" (
    "id" TEXT NOT NULL,
    "target" TEXT NOT NULL,
    "venture" TEXT NOT NULL,
    "digest" TEXT NOT NULL,
    "ciphertext" TEXT NOT NULL,
    "reviewedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "ApplicationReview_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "ApplicationReview_target_venture_reviewedAt_idx" ON "ApplicationReview"("target", "venture", "reviewedAt");
