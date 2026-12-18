import { getServerSession } from 'next-auth'
import { after, NextResponse } from 'next/server'
import { z } from 'zod'
import { authOptions } from '@/lib/auth'
import { prisma } from '@/lib/db/prisma'
import { effectivePlan, getThaiMonth } from '@/lib/features'
import { ocrStats } from '@/lib/taxOcrStats'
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

    return reply({ pilotOnly: pilotOnly(), members, ocr: await ocrStats(month) })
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
