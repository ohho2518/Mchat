-- Additive. Existing jobs are immediately eligible.
BEGIN;
ALTER TABLE "TaxSyncOutbox"
  ADD COLUMN "leaseUntil" TIMESTAMP(3),
  ADD COLUMN "leaseRevision" INTEGER;
COMMIT;
