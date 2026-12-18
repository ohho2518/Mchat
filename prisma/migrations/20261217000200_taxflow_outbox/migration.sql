-- PostgreSQL. Back up before applying. Both the app and the trigger use UTC.
BEGIN;
ALTER TABLE "TaxFlowConnection" ADD COLUMN "syncEnabled" BOOLEAN NOT NULL DEFAULT false;
CREATE TABLE "TaxSyncOutbox" (
  "sourceId" TEXT PRIMARY KEY REFERENCES "Transaction"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "connectionId" TEXT NOT NULL REFERENCES "TaxFlowConnection"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  revision INTEGER NOT NULL DEFAULT 1,
  pending BOOLEAN NOT NULL DEFAULT true,
  attempts INTEGER NOT NULL DEFAULT 0,
  "availableAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX "TaxSyncOutbox_pending_availableAt_idx" ON "TaxSyncOutbox"(pending, "availableAt");
ALTER TABLE "TaxSyncOutbox" ENABLE ROW LEVEL SECURITY;
COMMIT;
