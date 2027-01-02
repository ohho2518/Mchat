import { NextResponse } from 'next/server'
import { getServerSession } from 'next-auth'
import { authOptions } from '@/lib/auth'
import { prisma } from '@/lib/db/prisma'
import { z } from 'zod'
import { logAudit } from '@/lib/audit'
import { lockUser } from '@/lib/db/lockUser'
import { getReferralBalance, settleCommissions } from '@/lib/referralBalance'

const ADMIN_EMAIL = process.env.ADMIN_EMAIL

const schema = z.object({
  action:    z.enum(['pay', 'reject']),
  adminNote: z.string().max(200).optional(),
})

export async function PATCH(
  req: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const session = await getServerSession(authOptions)
  if (!ADMIN_EMAIL || session?.user?.email !== ADMIN_EMAIL) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
  }

  const parsed = schema.safeParse(await req.json())
  if (!parsed.success) return NextResponse.json({ error: 'Invalid action' }, { status: 400 })

  const { id } = await params
  const { action, adminNote } = parsed.data

  try {
    const payout = await prisma.payoutRequest.findUnique({ where: { id } })
    if (!payout) return NextResponse.json({ error: 'Not found' }, { status: 404 })

    // เปลี่ยนสถานะแบบมีเงื่อนไข: กดซ้ำหรือกดพร้อมกันมีผลครั้งเดียว
    const error = await prisma.$transaction(async (tx) => {
      await lockUser(tx, payout.userId)
      if (action === 'pay') {
        const { unpaid } = await getReferralBalance(tx, payout.userId)
        if (Number(payout.amount) > unpaid) return 'ยอดค่าคอมที่อนุมัติไม่พอสำหรับคำขอนี้'
      }
      const claim = await tx.payoutRequest.updateMany({
        where: { id, status: { in: ['requested', 'processing'] } },
        data:  action === 'pay'
          ? { status: 'paid', paidAt: new Date(), adminNote: adminNote ?? null }
          : { status: 'rejected', adminNote: adminNote ?? null },
      })
      if (claim.count === 0) return 'สถานะไม่ถูกต้อง'
      if (action === 'pay') await settleCommissions(tx, payout.userId)
      return null
    })
    if (error) return NextResponse.json({ error }, { status: 409 })

    logAudit({
      actorId:    session.user.id,
      actorEmail: session.user.email!,
      action:     `admin.payout.${action}`,
      targetType: 'payout',
      targetId:   id,
      metadata:   { userId: payout.userId, amount: payout.amount, adminNote },
      ip:         req.headers.get('x-forwarded-for')?.split(',')[0]?.trim(),
    })

    return NextResponse.json({ ok: true })
  } catch {
    return NextResponse.json({ error: 'Server error' }, { status: 500 })
  }
}
