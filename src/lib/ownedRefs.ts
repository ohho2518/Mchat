import { prisma } from '@/lib/db/prisma'

// หมวดหมู่ต้องเป็นของผู้ใช้หรือหมวดกลาง และบัญชีต้องเป็นของผู้ใช้ ทั้งคู่ต้องเปิดใช้อยู่
// ค่าที่เท่ากับของเดิมในรายการไม่ตรวจซ้ำ เพื่อให้แก้รายการเก่าที่หมวดถูกปิดไปแล้วได้
export async function refsAllowed(
  userId: string,
  next: { categoryId?: string; accountId?: string },
  current?: { categoryId: string | null; accountId: string | null },
): Promise<boolean> {
  const { categoryId, accountId } = next
  const [category, account] = await Promise.all([
    categoryId === undefined || categoryId === current?.categoryId || prisma.category.findFirst({
      where:  { id: categoryId, isActive: true, OR: [{ userId }, { userId: null }] },
      select: { id: true },
    }),
    accountId === undefined || accountId === current?.accountId || prisma.account.findFirst({
      where:  { id: accountId, userId, isActive: true },
      select: { id: true },
    }),
  ])
  return Boolean(category) && Boolean(account)
}
