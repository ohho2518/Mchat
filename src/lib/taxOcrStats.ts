import { Prisma } from '@prisma/client'
import { prisma } from '@/lib/db/prisma'

// TF4 · OCR cost for the admin page, all figures from one snapshot of TaxOcrJob.

export const UNPRICED_PAGE = 1000
const round = (n: number) => Math.round(n * 1e6) / 1e6

type Db = Prisma.TransactionClient
/** Test hook: runs after each page with that page's last id (e.g. to change rows mid-read). */
export type AfterPage = (lastId: string) => Promise<void>

/**
 * Names that had no price, counted once per job over the WHOLE month, read in pages by
 * id > lastId (not cursor + skip: a cursor row that left the month would skip the next row).
 * Order: jobs desc, then name. A job can carry several names: the per-name counts do not add
 * up to unpricedJobs.
 */
export async function unpricedNames(db: Db, month: string, afterPage?: AfterPage) {
  const names = new Map<string, number>()
  let unpricedJobs = 0, truncatedJobs = 0
  for (let lastId: string | undefined; ;) {
    const page = await db.taxOcrJob.findMany({
      where: { month, costUnpriced: true, ...(lastId ? { id: { gt: lastId } } : {}) },
      orderBy: { id: 'asc' }, take: UNPRICED_PAGE,
      select: { id: true, unpricedModels: true, unpricedModelsTruncated: true },
    })
    for (const j of page) {
      unpricedJobs++
      if (j.unpricedModelsTruncated) truncatedJobs++
      for (const n of new Set(j.unpricedModels)) names.set(n, (names.get(n) ?? 0) + 1)
    }
    if (page.length < UNPRICED_PAGE) break
    lastId = page[page.length - 1].id
    await afterPage?.(lastId)
  }
  const ranked = [...names].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0))
  return {
    unpricedJobs, unpricedTruncatedJobs: truncatedJobs,
    unpricedModels: ranked.slice(0, 20).map(([model, jobs]) => ({ model, jobs })),
    unpricedModelNames: ranked.length,   // distinct names this month; > 20 = the list is the top 20
  }
}

/**
 * Month = the quota month the job was charged in (Thai time). Failed runs count in cost.
 * Cost is stored per job when the provider answers (src/lib/ocr/prices.ts, per model).
 * One REPEATABLE READ transaction: totals, per-model rows, unpriced names and assumedJobs
 * describe the same moment even when retries move jobs between months during the read.
 */
export async function ocrStats(month: string, afterPage?: AfterPage) {
  return prisma.$transaction(async (tx) => {
    const groups = await tx.taxOcrJob.groupBy({
      by: ['status', 'delivered', 'model'], where: { month },
      _count: { _all: true }, _sum: { inputTokens: true, outputTokens: true, costMicros: true },
    })
    let jobs = 0, done = 0, failed = 0, success = 0, inputTokens = 0, outputTokens = 0, micros = 0
    // Grouped by each job's LAST model (fallbacks and retries add their cost to that group).
    // model null = no provider answered (e.g. not configured). Keys never collide with a name.
    const models = new Map<string, { model: string | null; jobs: number; success: number; inputTokens: number; outputTokens: number; micros: number }>()
    for (const g of groups) {
      const n = g._count._all
      const ok = g.status === 'done' && g.delivered ? n : 0
      const i = g._sum.inputTokens ?? 0, o = g._sum.outputTokens ?? 0, c = g._sum.costMicros ?? 0
      jobs += n
      if (g.status === 'done') done += n
      if (g.status === 'failed') failed += n
      success += ok
      inputTokens += i; outputTokens += o; micros += c
      const key = g.model === null ? 'null' : 'm:' + g.model
      const m = models.get(key) ?? { model: g.model, jobs: 0, success: 0, inputTokens: 0, outputTokens: 0, micros: 0 }
      m.jobs += n; m.success += ok; m.inputTokens += i; m.outputTokens += o; m.micros += c
      models.set(key, m)
    }
    // Jobs with tokens from a model that has no price yet: costUsd is a lower bound until priced.
    const unpriced = await unpricedNames(tx, month, afterPage)
    // Jobs where some answer did not name its model: priced as the model requested (estimate).
    const assumedJobs = await tx.taxOcrJob.count({ where: { month, modelAssumed: true } })
    const costUsd = round(micros / 1e6)
    return {
      month, jobs, done, failed, success, inputTokens, outputTokens, costUsd, ...unpriced, assumedJobs,
      costPerSuccessUsd: success === 0 ? null : round(costUsd / success),
      byModel: [...models.values()].sort((a, b) => b.jobs - a.jobs).map(({ micros: c, ...m }) => ({
        ...m, costUsd: round(c / 1e6), costPerSuccessUsd: m.success === 0 ? null : round(c / 1e6 / m.success),
      })),
    }
  }, { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead, maxWait: 5000, timeout: 30000 })
}
