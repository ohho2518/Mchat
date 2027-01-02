import { NextResponse } from 'next/server'
import { getServerSession } from 'next-auth'
import { authOptions } from '@/lib/auth'
import { prisma } from '@/lib/db/prisma'
import { lockUser } from '@/lib/db/lockUser'
import { getReferralBalance } from '@/lib/referralBalance'
import { z } from 'zod'

const schema = z.object({
  amount:         z.number().min(300),
  paymentMethod:  z.enum(['promptpay', 'bank_transfer']),
  accountName:    z.string().min(1).max(100),
  promptpayNumber: z.string().max(20).optional(),
  accountNumber:  z.string().max(30).optional(),
})

function maskEnd(s: string, keep = 4): string {
  if (s.length <= keep) return s
  return '*'.repeat(s.length - keep) + s.slice(-keep)
}

export async function POST(req: Request) {
  const session = await getServerSession(authOptions)
  if (!session?.user?.id) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const parsed = schema.safeParse(await req.json())
  if (!parsed.success) return NextResponse.json({ error: 'ข้อมูลไม่ถูกต้อง' }, { status: 400 })

  const { paymentMethod, accountName, promptpayNumber, accountNumber } = parsed.data
  const amount = Math.round(parsed.data.amount * 100) / 100
  const userId = session.user.id

  try {
    // ตรวจยอดและจองในธุรกรรมเดียว คำขอพร้อมกันของผู้ใช้คนเดียวกันต้องรอกัน
    const { payout, available } = await prisma.$transaction(async (tx) => {
      await lockUser(tx, userId)
      const { available } = await getReferralBalance(tx, userId)
      if (available < amount) return { payout: null, available }
      const payout = await tx.payoutRequest.create({
        data: {
          userId,
          amount,
          paymentMethod,
          accountName,
          promptpayNumber: promptpayNumber ? maskEnd(promptpayNumber) : null,
          accountNumber:   accountNumber   ? maskEnd(accountNumber)   : null,
        },
      })
      return { payout, available }
    })

    if (!payout) {
      return NextResponse.json(
        { error: `ยอดที่ถอนได้ ${available.toFixed(2)} บาท (ต่ำกว่าที่ขอ ${amount} บาท)` },
        { status: 400 }
      )
    }

    return NextResponse.json(payout, { status: 201 })
  } catch {
    return NextResponse.json({ error: 'Server error' }, { status: 500 })
  }
}

export async function GET() {
  const session = await getServerSession(authOptions)
  if (!session?.user?.id) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  try {
    const payouts = await prisma.payoutRequest.findMany({
      where:   { userId: session.user.id },
      orderBy: { createdAt: 'desc' },
      take:    20,
    })
    return NextResponse.json(payouts)
  } catch {
    return NextResponse.json({ error: 'Server error' }, { status: 500 })
  }
}
