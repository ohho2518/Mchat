import { prisma } from '@/lib/db/prisma'

// จองสิทธิ์อ่านสลิป 1 ครั้งก่อนเรียกผู้ให้บริการ แล้วคืนเมื่ออ่านไม่สำเร็จ
// ใช้ update แบบมีเงื่อนไข ฐานข้อมูลจึงให้สิทธิ์ไม่เกินที่เหลือแม้ส่งมาพร้อมกัน
export type OcrCharge = { userId: string; month: string; kind: 'quota' | 'credit' | 'none' }

export async function reserveOcr(userId: string, month: string, limit: number | null): Promise<OcrCharge | null> {
  if (limit === null) return { userId, month, kind: 'none' }
  await prisma.usageQuota.createMany({ data: [{ userId, month }], skipDuplicates: true })
  const quota = await prisma.usageQuota.updateMany({
    where: { userId, month, ocrCount: { lt: limit } },
    data:  { ocrCount: { increment: 1 } },
  })
  if (quota.count > 0) return { userId, month, kind: 'quota' }
  const credit = await prisma.user.updateMany({
    where: { id: userId, ocrCredits: { gt: 0 } },
    data:  { ocrCredits: { decrement: 1 } },
  })
  return credit.count > 0 ? { userId, month, kind: 'credit' } : null
}

export async function refundOcr({ userId, month, kind }: OcrCharge): Promise<void> {
  if (kind === 'quota') {
    await prisma.usageQuota.updateMany({
      where: { userId, month, ocrCount: { gt: 0 } },
      data:  { ocrCount: { decrement: 1 } },
    })
  } else if (kind === 'credit') {
    await prisma.user.update({ where: { id: userId }, data: { ocrCredits: { increment: 1 } } })
  }
}
