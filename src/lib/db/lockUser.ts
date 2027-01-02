import type { Prisma } from '@prisma/client'

// จองแถว User จนจบ transaction: คำขออื่นของผู้ใช้คนเดียวกันต้องรอ แล้วจะอ่านเห็นค่าที่ commit แล้ว
// เรียกเป็นคำสั่งแรกของ transaction เสมอ (ล็อก User ก่อนตารางอื่น) เพื่อไม่ให้ค้างรอกันเอง
export async function lockUser(tx: Prisma.TransactionClient, userId: string): Promise<void> {
  await tx.user.update({ where: { id: userId }, data: { updatedAt: new Date() }, select: { id: true } })
}
