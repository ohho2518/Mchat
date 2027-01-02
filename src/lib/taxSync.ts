import { createHmac } from 'node:crypto'
import { after } from 'next/server'
import { prisma } from '@/lib/db/prisma'
import { effectivePlan } from '@/lib/features'
import { pilotOnly } from '@/lib/taxPilot'

export const syncAvailable = () =>
  process.env.TAXFLOW_ENABLED === 'true' && process.env.TAXFLOW_SYNC_ENABLED === 'true'

export const MAX_SYNC_ATTEMPTS = 6

type Snapshot = {
  sourceId: string; subject: string; workspace: string; revision: number
  date: string; amount: string; type: string; status: string; attempts: number
  plan: 'free' | 'pro' | 'max'; planExpiresAt: Date | null
  stripeSubscriptionId: string | null; subscriptionStatus: string | null
  pilot: boolean
}

type Lease = { sourceId: string; revision: number; leaseUntil: Date }

async function deliver(job: Lease, userId?: string) {
  const { sourceId, revision, leaseUntil } = job
  const where = { sourceId, revision, leaseUntil, pending: true }
  const release = { leaseUntil: null, leaseRevision: null }
  // leaseUntil is a UTC timestamp without zone. A bound Date is timestamptz and
  // would be shifted by the session TimeZone, so compare via an explicit UTC cast.
  const leaseUtc = leaseUntil.toISOString()
  // One statement reads an atomic revision + value pair. Never join by email.
  const [row] = await prisma.$queryRaw<Snapshot[]>`
    SELECT q."sourceId", q.revision, q.attempts, c.id AS subject, c."workspaceId" AS workspace,
           t.amount::text, t.type, t.status, to_char(t."transactionDate",'YYYY-MM-DD') AS date,
           u.plan::text, u."planExpiresAt", u."stripeSubscriptionId", u."subscriptionStatus",
           EXISTS (SELECT 1 FROM "TaxPilot" p WHERE p."userId"=u.id AND p."removedAt" IS NULL) AS pilot
    FROM "TaxSyncOutbox" q JOIN "Transaction" t ON t.id=q."sourceId"
    JOIN "TaxFlowConnection" c ON c.id=q."connectionId" AND c."userId"=t."userId"
    JOIN "User" u ON u.id=c."userId"
    WHERE q."sourceId"=${sourceId} AND q.revision=${revision}
      AND q."leaseUntil"=(${leaseUtc}::timestamptz AT TIME ZONE 'UTC') AND q."leaseUntil" > (NOW() AT TIME ZONE 'UTC')
      AND q.pending AND c."syncEnabled" AND c."connectedAt" IS NOT NULL
      AND (${userId ?? null}::text IS NULL OR u.id=${userId ?? null})
  `
  if (!row) {
    // A disconnect or new revision can invalidate a job while the batch is running.
    await prisma.taxSyncOutbox.updateMany({ where, data: release })
    return
  }
  let hold = false
  try {
    // Lapsed plan or removed from the pilot: hold (not counted as a failure) until resumed.
    if (effectivePlan(row.plan, row.planExpiresAt, row.stripeSubscriptionId, row.subscriptionStatus) === 'free' ||
        (pilotOnly() && !row.pilot)) {
      hold = true
      throw new Error('paused')
    }
    const key = process.env.TAXFLOW_SHARED_SECRET
    const url = new URL('/api/v1/mchat/entry', process.env.TAXFLOW_URL)
    if (!key || key.length < 32 || (url.protocol !== 'https:' &&
      !(url.protocol === 'http:' && url.hostname === '127.0.0.1'))) throw new Error('configuration')
    const body = JSON.stringify({
      issuer: 'mchat', audience: 'taxflow.entry.v1', issued: Math.floor(Date.now() / 1000),
      subject: row.subject, workspace: row.workspace, sourceId, revision: row.revision,
      date: row.date, type: row.type, amount: row.amount, status: row.status,
      amountBasis: 'unknown', currency: 'THB',
    })
    const res = await fetch(url, {
      method: 'POST', body, redirect: 'error', cache: 'no-store', signal: AbortSignal.timeout(4000),
      headers: { 'Content-Type': 'application/json',
        'X-MChat-Signature': createHmac('sha256', key).update(body).digest('hex') },
    })
    hold = res.status < 500 && res.status !== 429 && res.status !== 408
    if (!res.ok) throw new Error('rejected')
    const ack = await res.json()
    if (ack.sourceId !== sourceId || ack.revision !== row.revision ||
        !['applied', 'duplicate'].includes(ack.result)) throw new Error('unconfirmed')
    await prisma.taxSyncOutbox.updateMany({ where, data: { ...release, pending: false } })
  } catch {
    const delay = Math.min(3600, 30 * 2 ** Math.min(row.attempts, 7))
    await prisma.taxSyncOutbox.updateMany({ where, data: {
      ...release, attempts: hold ? MAX_SYNC_ATTEMPTS : { increment: 1 }, availableAt: new Date(Date.now() + delay * 1000),
    } })
  }
}

export async function flushTaxSync(userId?: string, force = false) {
  if (!syncAvailable()) return
  // Claim and return in one statement. No database locks are held over HTTP.
  // A newer revision can supersede an in-flight lease without waiting 30 seconds.
  const jobs = await prisma.$queryRaw<Lease[]>`
    WITH candidates AS (
      SELECT q."sourceId" FROM "TaxSyncOutbox" q
      JOIN "TaxFlowConnection" c ON c.id=q."connectionId"
      WHERE q.pending AND c."syncEnabled" AND c."connectedAt" IS NOT NULL
        AND (${userId ?? null}::text IS NULL OR c."userId"=${userId ?? null})
        AND (${force} OR (q.attempts < ${MAX_SYNC_ATTEMPTS}
          AND q."availableAt" <= (NOW() AT TIME ZONE 'UTC')))
        AND (q."leaseRevision" IS DISTINCT FROM q.revision OR q."leaseUntil" IS NULL
          OR q."leaseUntil" <= (NOW() AT TIME ZONE 'UTC'))
      ORDER BY q."availableAt", q."sourceId"
      LIMIT 12 FOR UPDATE OF q SKIP LOCKED
    )
    UPDATE "TaxSyncOutbox" q SET "leaseRevision"=q.revision,
      "leaseUntil"=(NOW() AT TIME ZONE 'UTC') + interval '30 seconds'
    FROM candidates WHERE q."sourceId"=candidates."sourceId"
    RETURNING q."sourceId", q.revision, q."leaseUntil"
  `
  for (let i = 0; i < jobs.length; i += 3) {
    await Promise.all(jobs.slice(i, i + 3).map(job => deliver(job, userId)))
  }
}

export function scheduleTaxSync(userId: string) {
  if (syncAvailable()) after(async () => {
    try { await flushTaxSync(userId) } catch { console.error('TaxFlow queue unavailable') }
  })
}
