import { NextResponse } from 'next/server'
import { getServerSession } from 'next-auth'
import { authOptions } from '@/lib/auth'
import { prisma } from '@/lib/db/prisma'
import { UpdateTransactionSchema } from '@/lib/validators/transaction'
import { refsAllowed } from '@/lib/ownedRefs'

async function getOwned(id: string, userId: string) {
  return prisma.transaction.findFirst({
    where: { id, userId, status: { not: 'deleted' } },
    include: { transfer: { select: { id: true } } },
  })
}

export async function PUT(req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const session = await getServerSession(authOptions)
    if (!session?.user?.id) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const { id } = await params
    const existing = await getOwned(id, session.user.id)
    if (!existing) {
      return NextResponse.json({ error: 'Not found' }, { status: 404 })
    }

    const body = await req.json()
    const parsed = UpdateTransactionSchema.safeParse(body)
    if (!parsed.success) {
      return NextResponse.json({ error: parsed.error.flatten() }, { status: 400 })
    }

    const { transactionDate, ...rest } = parsed.data

    if (!await refsAllowed(session.user.id, rest, existing)) {
      return NextResponse.json({ error: 'หมวดหมู่หรือบัญชีไม่ถูกต้อง' }, { status: 400 })
    }
    if (existing.transfer && rest.type && rest.type !== 'transfer') {
      return NextResponse.json({ error: 'รายการโอนเปลี่ยนประเภทไม่ได้ กรุณาลบแล้วบันทึกใหม่' }, { status: 400 })
    }

    const date = transactionDate ? new Date(transactionDate) : undefined
    const updated = await prisma.$transaction(async (tx) => {
      const row = await tx.transaction.update({
        where: { id },
        data: { ...rest, ...(date && { transactionDate: date }) },
        include: { category: true },
      })
      // รายการโอนเก็บยอดไว้สองตาราง ต้องแก้พร้อมกัน
      if (existing.transfer) {
        await tx.transfer.update({
          where: { id: existing.transfer.id },
          data: {
            ...(rest.amount !== undefined && { amount: rest.amount }),
            ...(rest.description !== undefined && { description: rest.description }),
            ...(date && { transferDate: date }),
          },
        })
      }
      return row
    })

    return NextResponse.json(updated)
  } catch {
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}

export async function DELETE(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const session = await getServerSession(authOptions)
    if (!session?.user?.id) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const { id } = await params
    const existing = await getOwned(id, session.user.id)
    if (!existing) {
      return NextResponse.json({ error: 'Not found' }, { status: 404 })
    }

    await prisma.transaction.update({
      where: { id },
      data: { status: 'deleted' },
    })

    return NextResponse.json({ success: true })
  } catch {
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}
