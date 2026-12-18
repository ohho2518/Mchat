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
 * Returns the finished job without charging, or charges once and returns a running job.
 * Busy if another request is running it now.
 */
export async function claimJob(userId: string, documentId: string, plan: Plan): Promise<{ job: Job; fresh: boolean }> {
  try {
    return await prisma.$transaction(async (tx) => {
      const job = await tx.taxOcrJob.findUnique({ where: { userId_documentId: { userId, documentId } } })
      if (job?.status === 'done') return { job, fresh: false }
      const stale = job?.status === 'running' && Date.now() - job.updatedAt.getTime() > STALE_MS
      if (job?.status === 'running' && !stale) throw new Busy()
      if (job && stale) {
        // Abandoned run: refund it, but only if this transaction wins the transition.
        const won = await tx.taxOcrJob.updateMany({
          where: { id: job.id, status: 'running', updatedAt: job.updatedAt }, data: { status: 'failed' },
        })
        if (!won.count) throw new Busy()
        await giveBack(tx, userId, job.charge, job.month)
      }
      const month = getThaiMonth()
      const kind = await charge(tx, userId, plan, month)
      if (!job) {
        return { job: await tx.taxOcrJob.create({ data: { userId, documentId, charge: kind, month } }), fresh: true }
      }
      const retried = await tx.taxOcrJob.updateMany({
        where: { id: job.id, status: 'failed' },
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

// Sums over attempts. model = the last model that ran (shown to TaxFlow as the engine).
const tokens = (usage: Usage, model: string | null) => ({
  inputTokens: { increment: usage.input }, outputTokens: { increment: usage.output },
  costMicros: { increment: usage.costMicros }, ...(model ? { model } : {}),
})

export async function failJob(job: Job, usage: Usage = { input: 0, output: 0, costMicros: 0 }, model: string | null = null) {
  await prisma.$transaction(async (tx) => {
    const won = await tx.taxOcrJob.updateMany({
      where: { id: job.id, status: 'running', updatedAt: job.updatedAt }, data: { status: 'failed', ...tokens(usage, model) },
    })
    if (won.count) await giveBack(tx, job.userId, job.charge, job.month)
  })
}

export async function finishJob(job: Job, fields: object, usage: Usage, model: string) {
  const done = await prisma.taxOcrJob.updateMany({
    where: { id: job.id, status: 'running', updatedAt: job.updatedAt },
    data: { status: 'done', fields, ...tokens(usage, model) },
  })
  if (!done.count) throw new Busy()
  return prisma.taxOcrJob.findUniqueOrThrow({ where: { id: job.id } })
}

export async function markDelivered(id: string) {
  // TaxFlow holds the values now. Do not keep a second copy of names and tax ids.
  await prisma.taxOcrJob.update({ where: { id }, data: { delivered: true, fields: Prisma.DbNull } })
}
