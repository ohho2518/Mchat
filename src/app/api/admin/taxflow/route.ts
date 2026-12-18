import { getServerSession } from 'next-auth'
import { after, NextResponse } from 'next/server'
import { z } from 'zod'
import { authOptions } from '@/lib/auth'
import { prisma } from '@/lib/db/prisma'
import { effectivePlan, getThaiMonth } from '@/lib/features'
import { pilotOnly } from '@/lib/taxPilot'
import { flushTaxSync } from '@/lib/taxSync'

// TF4 · Admin: pilot cohort for the tax module + OCR cost per successful item.

function reply(data: object, status = 200) {
  return NextResponse.json(data, { status, headers: { 'Cache-Control': 'private, no-store' } })
}

async function admin() {
  const session = await getServerSession(authOptions)
  const email = process.env.ADMIN_EMAIL
  if (!email || !session?.user?.id || session.user.email !== email) return null
  return session.user.id
}

const monthParam = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/)

const round = (n: number) => Math.round(n * 1e6) / 1e6

export async function GET(req: Request) {
  try {
    if (!(await admin())) return reply({ error: 'forbidden' }, 403)
    const given = new URL(req.url).searchParams.get('month')
    const parsed = monthParam.safeParse(given ?? getThaiMonth())
    if (!parsed.success) return reply({ error: 'invalid' }, 400)
    const month = parsed.data

    const rows = await prisma.taxPilot.findMany({
      orderBy: { addedAt: 'desc' }, take: 500,
      select: {
        userId: true, addedAt: true, removedAt: true,
        user: { select: { email: true, name: true, plan: true, planExpiresAt: true,
          stripeSubscriptionId: true, subscriptionStatus: true } },
      },
    })
    const members = rows.map((r) => ({
      userId: r.userId, email: r.user.email, name: r.user.name,
      plan: effectivePlan(r.user.plan, r.user.planExpiresAt, r.user.stripeSubscriptionId, r.user.subscriptionStatus),
      addedAt: r.addedAt, removedAt: r.removedAt,
    }))

    // Month = the quota month the job was charged in (Thai time). Failed runs count in cost.
    // Cost is stored per job when the provider answers (src/lib/ocr/prices.ts, per model).
    const groups = await prisma.taxOcrJob.groupBy({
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
    // unpricedModels: the names that had no price, counted once per job over the WHOLE month (read
    // in pages, so the most common name cannot fall outside a sample), as recorded when the answer
    // arrived. Order: jobs desc, then name. A job can carry several names: the per-name counts do
    // not add up to unpricedJobs.
    const names = new Map<string, number>()
    let unpricedJobs = 0, truncatedJobs = 0
    for (let cursor: string | undefined; ;) {
      const page = await prisma.taxOcrJob.findMany({
        where: { month, costUnpriced: true }, orderBy: { id: 'asc' }, take: 1000,
        ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
        select: { id: true, unpricedModels: true, unpricedModelsTruncated: true },
      })
      for (const j of page) {
        unpricedJobs++
        if (j.unpricedModelsTruncated) truncatedJobs++
        for (const n of new Set(j.unpricedModels)) names.set(n, (names.get(n) ?? 0) + 1)
      }
      if (page.length < 1000) break
      cursor = page[page.length - 1].id
    }
    const ranked = [...names].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0))
    const unpricedModels = ranked.slice(0, 20).map(([model, jobs]) => ({ model, jobs }))
    const unpricedModelNames = ranked.length   // distinct names this month; > 20 = list is the top 20
    // Jobs where some answer did not name its model: priced as the model requested (estimate).
    const assumedJobs = await prisma.taxOcrJob.count({ where: { month, modelAssumed: true } })
    const costUsd = round(micros / 1e6)
    return reply({
      pilotOnly: pilotOnly(), members,
      ocr: {
        month, jobs, done, failed, success, inputTokens, outputTokens, costUsd,
        unpricedJobs, unpricedModels, unpricedModelNames, unpricedTruncatedJobs: truncatedJobs, assumedJobs,
        costPerSuccessUsd: success === 0 ? null : round(costUsd / success),
        byModel: [...models.values()].sort((a, b) => b.jobs - a.jobs).map(({ micros: c, ...m }) => ({
          ...m, costUsd: round(c / 1e6), costPerSuccessUsd: m.success === 0 ? null : round(c / 1e6 / m.success),
        })),
      },
    })
  } catch {
    return reply({ error: 'unavailable' }, 500)
  }
}

const change = z.discriminatedUnion('action', [
  z.object({ action: z.literal('add'), email: z.string().trim().email().max(100) }).strict(),
  z.object({ action: z.literal('remove'), userId: z.string().min(1).max(64) }).strict(),
])

export async function POST(req: Request) {
  try {
    if (!process.env.NEXTAUTH_URL || req.headers.get('origin') !== new URL(process.env.NEXTAUTH_URL).origin) {
      return reply({ error: 'forbidden' }, 403)
    }
    const adminId = await admin()
    if (!adminId) return reply({ error: 'forbidden' }, 403)
    const parsed = change.safeParse(await req.json().catch(() => null))
    if (!parsed.success) return reply({ error: 'invalid' }, 400)
    const body = parsed.data

    if (body.action === 'add') {
      const user = await prisma.user.findUnique({ where: { email: body.email }, select: { id: true } })
      if (!user) return reply({ error: 'not-found' }, 404)
      await prisma.taxPilot.upsert({
        where: { userId: user.id },
        create: { userId: user.id, addedBy: adminId },
        update: { addedBy: adminId, addedAt: new Date(), removedAt: null, removedBy: null },
      })
      // Items held while outside the pilot go out now (plan is still checked per item).
      after(async () => {
        try { await flushTaxSync(user.id, true) } catch { console.error('TaxFlow queue unavailable') }
      })
      return reply({ ok: true, userId: user.id })
    }

    const removed = await prisma.taxPilot.updateMany({
      where: { userId: body.userId, removedAt: null },
      data: { removedAt: new Date(), removedBy: adminId },
    })
    if (!removed.count) return reply({ error: 'not-found' }, 404)
    return reply({ ok: true })
  } catch {
    return reply({ error: 'unavailable' }, 500)
  }
}
