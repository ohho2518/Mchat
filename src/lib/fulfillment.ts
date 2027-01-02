import type { Payment, Prisma } from '@prisma/client'
import { lockUser } from '@/lib/db/lockUser'
import { addPaidMonths, hasLiveSubscription } from '@/lib/entitlement'

interface Options {
  // pending = ผู้ดูแลยืนยัน · unpaid = เงินเข้าจริงแล้ว แม้รายการเคยถูกปิดเป็น failed
  from:            'pending' | 'unpaid'
  subscriptionId?: string
}

// เปลี่ยน payment เป็น paid แล้วให้สิทธิ์ใน transaction เดียวกัน
// คืน null ถ้าไม่มีรายการ หรือมีคำขออื่นรับไปแล้ว (ให้สิทธิ์ครั้งเดียวเสมอ)
export async function fulfillPayment(
  tx: Prisma.TransactionClient, paymentId: string, { from, subscriptionId }: Options,
): Promise<Payment | null> {
  const payment = await tx.payment.findUnique({ where: { id: paymentId } })
  if (!payment) return null
  await lockUser(tx, payment.userId)

  const claim = await tx.payment.updateMany({
    where: { id: paymentId, status: from === 'pending' ? 'pending' : { not: 'paid' } },
    data:  { status: 'paid', paidAt: new Date(), ...(subscriptionId && { stripeSubscriptionId: subscriptionId }) },
  })
  if (claim.count === 0) return null

  if (payment.plan && payment.plan !== 'free') {
    const user = await tx.user.findUniqueOrThrow({
      where:  { id: payment.userId },
      select: { plan: true, planExpiresAt: true, stripeSubscriptionId: true, subscriptionStatus: true },
    })
    // มี subscription อื่นเดินอยู่แล้ว → ไม่ทับ ID เดิม (ตัวที่ซ้ำถูกยกเลิกใน stripeEvents)
    const link = subscriptionId
      && (user.stripeSubscriptionId === subscriptionId || !hasLiveSubscription(user))
    await tx.user.update({
      where: { id: payment.userId },
      data:  {
        ...addPaidMonths(user, payment.plan, payment.months),
        ...(link && { stripeSubscriptionId: subscriptionId, subscriptionStatus: 'active' }),
      },
    })
  } else if (payment.credits) {
    await tx.user.update({
      where: { id: payment.userId },
      data:  { ocrCredits: { increment: payment.credits } },
    })
  }
  return tx.payment.findUniqueOrThrow({ where: { id: paymentId } })
}
