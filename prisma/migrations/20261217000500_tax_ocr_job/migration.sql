-- TF2.2 · PostgreSQL. Additive. Back up before applying.
BEGIN;
CREATE TABLE "TaxOcrJob" (
  "id" TEXT PRIMARY KEY,
  "userId" TEXT NOT NULL REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "documentId" TEXT NOT NULL,
  "status" TEXT NOT NULL DEFAULT 'running',
  "charge" TEXT,
  "month" TEXT NOT NULL,
  "attempts" INTEGER NOT NULL DEFAULT 1,
  "fields" JSONB,
  "delivered" BOOLEAN NOT NULL DEFAULT false,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL
);
CREATE UNIQUE INDEX "TaxOcrJob_userId_documentId_key" ON "TaxOcrJob"("userId", "documentId");
ALTER TABLE "TaxOcrJob" ENABLE ROW LEVEL SECURITY;
COMMIT;
