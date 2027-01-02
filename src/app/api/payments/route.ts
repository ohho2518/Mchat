import { NextResponse } from 'next/server'
import { getServerSession } from 'next-auth'
import { authOptions } from '@/lib/auth'
import { prisma } from '@/lib/db/prisma'
import { lockUser } from '@/lib/db/lockUser'
import { computePlanAmount, findCreditPack, VALID_PLAN_MONTHS } from '@/lib/features'
import { z } from 'zod'

// เดิมมี z.undefined() ซึ่ง Zod 4 นับเป็นฟิลด์บังคับ ทำให้ทุกคำขอตอบ 400
const CreatePaymentSchema = z.union([
  z.object({
    plan:   z.enum(['pro', 'max']),
    months: z.number().int(),
    method: z.enum(['promptpay', 'manual']).default('manual'),
  }),
  z.object({
    credits: z.number().int(),
    method:  z.enum(['promptpay', 'manual']).default('manual'),
  }),
])

export async function GET() {
  try {
    const session = await getServerSession(authOptions)
    if (!session?.user?.id) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const payments = await prisma.payment.findMany({
      where:   { userId: session.user.id },
      orderBy: { createdAt: 'desc' },
      take:    10,
    })

    return NextResponse.json(payments)
  } catch {
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}

export async function POST(req: Request) {
  try {
    const session = await getServerSession(authOptions)
    if (!session?.user?.id) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const body   = await req.json()
    const parsed = CreatePaymentSchema.safeParse(body)
    if (!parsed.success) {
      return NextResponse.json({ error: parsed.error.flatten() }, { status: 400 })
    }

    const { method } = parsed.data
    const plan    = 'plan'    in parsed.data ? parsed.data.plan    : undefined
    const months  = 'months'  in parsed.data ? parsed.data.months  : undefined
    const credits = 'credits' in parsed.data ? parsed.data.credits : undefined

    // ราคาคิดที่เซิร์ฟเวอร์เสมอ ไม่ใช้ amount จาก client
    const amount = plan
      ? (VALID_PLAN_MONTHS.includes(months ?? 0) ? computePlanAmount(plan, months!) : undefined)
      : findCreditPack(credits ?? 0)?.price
    if (amount === undefined) {
      return NextResponse.json({ error: 'แพ็กเกจหรือระยะเวลาไม่ถูกต้อง' }, { status: 400 })
    }

    // มีรายการรอยืนยันได้ทีละรายการ
    const payment = await prisma.$transaction(async (tx) => {
      await lockUser(tx, session.user.id)
      const existing = await tx.payment.findFirst({
        where: { userId: session.user.id, status: 'pending' },
      })
      if (existing) return null
      return tx.payment.create({
        data: {
          userId: session.user.id,
          plan:    plan ?? null,
          months:  months ?? 1,
          credits: credits ?? null,
          amount,
          method,
          status: 'pending',
        },
      })
    })
    if (!payment) {
      return NextResponse.json({
        error: 'คุณมีการแจ้งชำระที่รอการยืนยันอยู่แล้ว กรุณารอ Admin ยืนยันก่อน',
        code:  'PAYMENT_PENDING_EXISTS',
      }, { status: 409 })
    }

    return NextResponse.json(payment, { status: 201 })
  } catch {
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}
