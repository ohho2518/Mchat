import { prisma } from '@/lib/db/prisma'

/**
 * Persistent rate limiter backed by DB — works across all Vercel instances.
 * Falls back to allowing the request on DB error.
 */
export async function checkRateLimit(
  key: string,
  max: number,
  windowMs: number,
): Promise<boolean> {
  const now = new Date()
  const resetAt = new Date(now.getTime() + windowMs)
  // นับด้วย update แบบมีเงื่อนไข คำขอพร้อมกันจึงเกิน max ไม่ได้
  const count = async () => (await prisma.rateLimit.updateMany({
    where: { key, resetAt: { gte: now }, count: { lt: max } },
    data:  { count: { increment: 1 } },
  })).count > 0
  try {
    if (await count()) return true
    const restarted = await prisma.rateLimit.updateMany({
      where: { key, resetAt: { lt: now } },
      data:  { count: 1, resetAt },
    })
    if (restarted.count > 0) return true
    const created = await prisma.rateLimit.createMany({ data: [{ key, count: 1, resetAt }], skipDuplicates: true })
    if (created.count > 0) return true
    return await count()   // คำขออื่นเพิ่งเริ่มรอบใหม่
  } catch {
    return true // allow on DB error — don't block users due to rate limit store failure
  }
}

export async function clearRateLimit(key: string): Promise<void> {
  await prisma.rateLimit.deleteMany({ where: { key } }).catch(() => {})
}
