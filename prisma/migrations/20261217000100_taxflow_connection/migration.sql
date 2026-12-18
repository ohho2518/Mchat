-- Apply only to a backed-up MChat database. Server-side Prisma access only.
BEGIN;
CREATE TABLE "TaxFlowConnection" (
  "id" TEXT PRIMARY KEY,
  "userId" TEXT NOT NULL UNIQUE REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "taxflowUserId" TEXT UNIQUE,
  "workspaceId" TEXT UNIQUE,
  "connectedAt" TIMESTAMP(3),
  "updatedAt" TIMESTAMP(3) NOT NULL
);
ALTER TABLE "TaxFlowConnection" ENABLE ROW LEVEL SECURITY;
COMMIT;
