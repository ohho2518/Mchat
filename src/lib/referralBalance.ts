import type { Prisma } from '@prisma/client'

// ยอดค่าคอมคิดเป็นสมุดบัญชี: ค่าคอมที่ได้ (approved + paid) ลบคำขอถอนที่จ่ายแล้วและที่รออยู่
// จึงถอนบางส่วนได้โดยยอดที่เหลือไม่หาย · สถานะ paid ของ Commission เป็นเพียงป้ายบอกว่าจ่ายครบแถวแล้ว
const num = (d: { toString(): string } | null | undefined) => Math.round(Number(d ?? 0) * 100) / 100

export interface ReferralBalance {
  earned:    number   // อนุมัติแล้วทั้งหมด
  paidOut:   number   // จ่ายให้แล้ว
  queued:    number   // ขอถอนอยู่
  unpaid:    number   // อนุมัติแล้วแต่ยังไม่จ่าย
  available: number   // ขอถอนเพิ่มได้
}

export async function getReferralBalance(
  db: Prisma.TransactionClient, userId: string,
): Promise<ReferralBalance> {
  const commissions = await db.commission.aggregate({
    where: { referrerUserId: userId, status: { in: ['approved', 'paid'] } },
    _sum:  { amount: true },
  })
  const payouts = await db.payoutRequest.groupBy({
    by:    ['status'],
    where: { userId, status: { in: ['requested', 'processing', 'paid'] } },
    _sum:  { amount: true },
  })
  const sum = (paid: boolean) =>
    num(payouts.filter((p) => (p.status === 'paid') === paid).reduce((t, p) => t + num(p._sum.amount), 0))
  const earned = num(commissions._sum.amount), paidOut = sum(true), queued = sum(false)
  const unpaid = num(Math.max(0, earned - paidOut))
  return { earned, paidOut, queued, unpaid, available: num(Math.max(0, unpaid - queued)) }
}

// หลังจ่ายคำขอถอน: ติดป้าย paid ให้ค่าคอมที่อนุมัติก่อน ตามยอดที่จ่ายจริงสะสม (แถวที่จ่ายไม่ครบยังเป็น approved)
export async function settleCommissions(db: Prisma.TransactionClient, userId: string): Promise<void> {
  const { paidOut } = await getReferralBalance(db, userId)
  const settled = await db.commission.aggregate({
    where: { referrerUserId: userId, status: 'paid' },
    _sum:  { amount: true },
  })
  const approved = await db.commission.findMany({
    where:   { referrerUserId: userId, status: 'approved' },
    orderBy: [{ approvedAt: 'asc' }, { id: 'asc' }],
    select:  { id: true, amount: true },
  })
  let left = num(paidOut - num(settled._sum.amount))
  const ids: string[] = []
  for (const c of approved) {
    left = num(left - num(c.amount))
    if (left < 0) break
    ids.push(c.id)
  }
  if (ids.length) {
    await db.commission.updateMany({ where: { id: { in: ids } }, data: { status: 'paid', paidAt: new Date() } })
  }
}
