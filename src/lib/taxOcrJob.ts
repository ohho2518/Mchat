import { Prisma } from '@prisma/client'
import { prisma } from '@/lib/db/prisma'
import { getThaiMonth, PLAN_LIMITS, TAX_OCR_CREDIT_COST, type Plan } from '@/lib/features'
import type { Usage } from '@/lib/taxOcr'

// A running job older than this is treated as abandoned (crashed request) and refunded.
export const STALE_MS = 2 * 60 * 1000

export class QuotaExceeded extends Error {}
export class Busy extends Error {}

type Tx = Prisma.TransactionClient
// Stored in TaxOcrJob.charge so a refund returns exactly what was taken, even if the price changes later.
// 'quota' and 'credit' are from before the tax quota was separate: they refund to ocrCount and 1 credit.
type Charge = 'tax-quota' | `credits:${number}` | 'none'

// Conditional updates: two requests cannot both take the last unit.
async function charge(tx: Tx, userId: string, plan: Plan, month: string): Promise<Charge> {
  const limit = PLAN_LIMITS[plan].taxOcrPerMonth
  if (limit === null) return 'none'
  await tx.usageQuota.upsert({
    where: { userId_month: { userId, month } }, create: { userId, month }, update: {},
  })
  const quota = await tx.usageQuota.updateMany({
    where: { userId, month, taxOcrCount: { lt: limit } }, data: { taxOcrCount: { increment: 1 } },
  })
  if (quota.count) return 'tax-quota'
  const cost = TAX_OCR_CREDIT_COST
  const credit = await tx.user.updateMany({
    where: { id: userId, ocrCredits: { gte: cost } }, data: { ocrCredits: { decrement: cost } },
  })
  if (credit.count) return `credits:${cost}`
  throw new QuotaExceeded()
}

async function giveBack(tx: Tx, userId: string, kind: string | null, month: string) {
  if (kind === 'tax-quota') {
    await tx.usageQuota.updateMany({
      where: { userId, month, taxOcrCount: { gt: 0 } }, data: { taxOcrCount: { decrement: 1 } },
    })
  } else if (kind === 'quota') {
    await tx.usageQuota.updateMany({
      where: { userId, month, ocrCount: { gt: 0 } }, data: { ocrCount: { decrement: 1 } },
    })
  } else if (kind === 'credit' || kind?.startsWith('credits:')) {
    const n = kind === 'credit' ? 1 : Number(kind.slice('credits:'.length))
    if (Number.isInteger(n) && n > 0) {
      await tx.user.update({ where: { id: userId }, data: { ocrCredits: { increment: n } } })
    }
  }
}

export type Job = Awaited<ReturnType<typeof prisma.taxOcrJob.findUnique>> & {}

/**
 * Closes an abandoned run and refunds what it took, in its own transaction, so the refund stays
 * even when the new charge below fails (e.g. 1 credit back but a document now costs 2).
 * Only the request that wins the running → failed transition refunds; the old worker can no
 * longer finish the job because finishJob/failJob require status running and the same updatedAt.
 */
async function releaseStale(userId: string, documentId: string) {
  await prisma.$transaction(async (tx) => {
    const job = await tx.taxOcrJob.findUnique({ where: { userId_documentId: { userId, documentId } } })
    if (job?.status !== 'running' || Date.now() - job.updatedAt.getTime() <= STALE_MS) return
    const won = await tx.taxOcrJob.updateMany({
      where: { id: job.id, status: 'running', updatedAt: job.updatedAt }, data: { status: 'failed' },
    })
    if (won.count) await giveBack(tx, userId, job.charge, job.month)
  })
}

/**
 * Returns the finished job without charging, or charges once and returns a running job.
 * Busy if another request is running it now.
 */
export async function claimJob(userId: string, documentId: string, plan: Plan): Promise<{ job: Job; fresh: boolean }> {
  await releaseStale(userId, documentId)
  try {
    return await prisma.$transaction(async (tx) => {
      const job = await tx.taxOcrJob.findUnique({ where: { userId_documentId: { userId, documentId } } })
      if (job?.status === 'done') return { job, fresh: false }
      // Running (fresh, or stale and released by a concurrent request a moment ago): not ours.
      if (job?.status === 'running') throw new Busy()
      const month = getThaiMonth()
      const kind = await charge(tx, userId, plan, month)
      if (!job) {
        return { job: await tx.taxOcrJob.create({ data: { userId, documentId, charge: kind, month } }), fresh: true }
      }
      const retried = await tx.taxOcrJob.updateMany({
        where: { id: job.id, status: 'failed', updatedAt: job.updatedAt },
        data: { status: 'running', charge: kind, month, attempts: { increment: 1 } },
      })
      if (!retried.count) throw new Busy()
      return { job: (await tx.taxOcrJob.findUniqueOrThrow({ where: { id: job.id } })), fresh: true }
    })
  } catch (e) {
    // A concurrent first claim lost the unique race; its charge was rolled back with it.
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') throw new Busy()
    throw e
  }
}

// Distinct model names without a price kept per job (pilot starting point; adjust from real data).
export const MAX_UNPRICED_NAMES_PER_JOB = 20

/**
 * Sums over attempts. model = the last model that ran (shown to TaxFlow as the engine).
 * The name list is merged with the one read at claim time and written whole: every write here is
 * conditioned on the same id + running + updatedAt, so no other writer can have changed it since.
 */
function tokens(job: Job, usage: Usage, model: string | null) {
  const known = job.unpricedModels
  const merged = [...new Set([...known, ...usage.unpricedModels])]
  const kept = merged.slice(0, MAX_UNPRICED_NAMES_PER_JOB)
  return {
    inputTokens: { increment: usage.input }, outputTokens: { increment: usage.output },
    costMicros: { increment: usage.costMicros }, ...(model ? { model } : {}),
    // Sticky: once any attempt could not be priced, the job's cost stays marked incomplete, and
    // the names that had no price are kept (distinct, capped) so they can be checked.
    ...(usage.unpriced ? { costUnpriced: true } : {}),
    // Compare by position too: rows written before the cap (push) may hold duplicates of the same
    // length as the deduplicated list, e.g. [A, A] + B → [A, B].
    ...(kept.length !== known.length || kept.some((n, i) => n !== known[i]) ? { unpricedModels: { set: kept } } : {}),
    ...(merged.length > MAX_UNPRICED_NAMES_PER_JOB ? { unpricedModelsTruncated: true } : {}),
    // Sticky: some answer did not name its model; its cost is priced as the model requested.
    ...(usage.assumed ? { modelAssumed: true } : {}),
  }
}

export async function failJob(job: Job, usage: Usage = { input: 0, output: 0, costMicros: 0, unpriced: false, unpricedModels: [], assumed: false }, model: string | null = null) {
  await prisma.$transaction(async (tx) => {
    const won = await tx.taxOcrJob.updateMany({
      where: { id: job.id, status: 'running', updatedAt: job.updatedAt }, data: { status: 'failed', ...tokens(job, usage, model) },
    })
    if (won.count) await giveBack(tx, job.userId, job.charge, job.month)
  })
}

export async function finishJob(job: Job, fields: object, usage: Usage, model: string) {
  const done = await prisma.taxOcrJob.updateMany({
    where: { id: job.id, status: 'running', updatedAt: job.updatedAt },
    data: { status: 'done', fields, ...tokens(job, usage, model) },
  })
  if (!done.count) throw new Busy()
  return prisma.taxOcrJob.findUniqueOrThrow({ where: { id: job.id } })
}

export async function markDelivered(id: string) {
  // TaxFlow holds the values now. Do not keep a second copy of names and tax ids.
  await prisma.taxOcrJob.update({ where: { id }, data: { delivered: true, fields: Prisma.DbNull } })
}
