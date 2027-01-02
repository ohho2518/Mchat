import { NextResponse } from 'next/server'
import { getServerSession } from 'next-auth'
import { authOptions } from '@/lib/auth'
import { prisma } from '@/lib/db/prisma'
import { createCommission, flagCommissionRisk } from '@/lib/commission'
import { fulfillPayment } from '@/lib/fulfillment'
import { logAudit } from '@/lib/audit'

const ADMIN_EMAIL = process.env.ADMIN_EMAIL

export async function PATCH(
  _req: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const session = await getServerSession(authOptions)
    if (!ADMIN_EMAIL || session?.user?.email !== ADMIN_EMAIL) {
      return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
    }

    const { id } = await params

    // รับรายการ ให้สิทธิ์ และสร้างค่าคอมในธุรกรรมเดียว: ล้มส่วนใด ทุกอย่างย้อนกลับและกดยืนยันใหม่ได้
    const result = await prisma.$transaction(async (tx) => {
      const payment = await fulfillPayment(tx, id, { from: 'pending' })
      if (!payment) return null
      const commission = payment.plan
        ? await createCommission(tx, { id, userId: payment.userId, plan: payment.plan, months: payment.months })
        : null
      return { payment, commission }
    })
    if (!result) {
      const exists = await prisma.payment.findUnique({ where: { id }, select: { id: true } })
      return exists
        ? NextResponse.json({ error: 'รายการนี้ไม่ได้อยู่ในสถานะ pending' }, { status: 409 })
        : NextResponse.json({ error: 'ไม่พบรายการชำระ' }, { status: 404 })
    }
    const { payment, commission } = result
    if (commission) await flagCommissionRisk(commission)

    logAudit({
      actorId:    session.user.id,
      actorEmail: session.user.email!,
      action:     'admin.payment.confirm',
      targetType: 'payment',
      targetId:   id,
      metadata:   payment.credits
        ? { credits: payment.credits }
        : { plan: payment.plan, months: payment.months },
      ip: _req.headers.get('x-forwarded-for')?.split(',')[0]?.trim(),
    })

    return NextResponse.json(payment)
  } catch {
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}

export async function DELETE(
  req: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const session = await getServerSession(authOptions)
    if (!ADMIN_EMAIL || session?.user?.email !== ADMIN_EMAIL) {
      return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
    }

    const { id } = await params
    // ปฏิเสธได้เฉพาะรายการที่ยังรอ — รายการที่จ่ายแล้วให้สิทธิ์ไปแล้ว
    const rejected = await prisma.payment.updateMany({
      where: { id, status: 'pending' },
      data:  { status: 'failed' },
    })
    if (rejected.count === 0) {
      return NextResponse.json({ error: 'รายการนี้ไม่ได้อยู่ในสถานะ pending' }, { status: 409 })
    }

    logAudit({
      actorId:    session.user.id,
      actorEmail: session.user.email!,
      action:     'admin.payment.reject',
      targetType: 'payment',
      targetId:   id,
      ip:         req.headers.get('x-forwarded-for')?.split(',')[0]?.trim(),
    })

    return NextResponse.json({ ok: true })
  } catch {
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}
