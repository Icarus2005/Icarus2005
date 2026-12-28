BEGIN;

ALTER TABLE "Lead" ADD COLUMN "placePulseDiscovery" JSONB;

CREATE TABLE "PlacePulseIntakeReceipt" (
    "id" UUID NOT NULL,
    "source" TEXT NOT NULL,
    "eventId" UUID NOT NULL,
    "payloadFingerprint" TEXT NOT NULL,
    "schemaVersion" INTEGER NOT NULL,
    "submittedAt" TIMESTAMP(3) NOT NULL,
    "consentVersion" TEXT NOT NULL,
    "consentedAt" TIMESTAMP(3) NOT NULL,
    "leadId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PlacePulseIntakeReceipt_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "PlacePulseIntakeReceipt_source_eventId_key"
    ON "PlacePulseIntakeReceipt"("source", "eventId");

CREATE UNIQUE INDEX "PlacePulseIntakeReceipt_leadId_key"
    ON "PlacePulseIntakeReceipt"("leadId");

-- Preserve replay receipts if staff delete a lead. The receipt holds no copy
-- of the contact details or the commercial summary.
ALTER TABLE "PlacePulseIntakeReceipt" ADD CONSTRAINT "PlacePulseIntakeReceipt_leadId_fkey"
    FOREIGN KEY ("leadId") REFERENCES "Lead"("id") ON DELETE SET NULL ON UPDATE CASCADE;

COMMIT;
