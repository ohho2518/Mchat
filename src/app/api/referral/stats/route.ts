import { NextResponse } from 'next/server'
import { getServerSession } from 'next-auth'
import { authOptions } from '@/lib/auth'
import { prisma } from '@/lib/db/prisma'
import { generateReferralCode } from '@/lib/referral'
import { getReferralBalance } from '@/lib/referralBalance'

async function getOrCreateReferralCode(userId: string) {
  const existing = await prisma.referralCode.findUnique({ where: { userId } })
  if (existing) return existing
  const user = await prisma.user.findUnique({ where: { id: userId }, select: { name: true } })
  for (let i = 0; i < 10; i++) {
    const code = generateReferralCode(user?.name ?? 'USER')
    const taken = await prisma.referralCode.findUnique({ where: { code } })
    if (!taken) return prisma.referralCode.create({ data: { userId, code } })
  }
  return prisma.referralCode.create({ data: { userId, code: `REF${Date.now().toString(36).toUpperCase().slice(-6)}` } })
}

export async function GET() {
  const session = await getServerSession(authOptions)
  if (!session?.user?.id) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const userId = session.user.id

  try {
    const [referralCode, referrals, pending, balance] = await Promise.all([
      getOrCreateReferralCode(userId),
      prisma.referral.findMany({ where: { referrerUserId: userId } }),
      prisma.commission.aggregate({
        where: { referrerUserId: userId, status: 'pending' },
        _sum:  { amount: true },
      }),
      getReferralBalance(prisma, userId),
    ])

    return NextResponse.json({
      code:               referralCode?.code ?? null,
      partnerLevel:       referralCode?.partnerLevel ?? 'user',
      clicks:             referralCode?.clicks ?? 0,
      signups:            referrals.length,
      paid:               referrals.filter(r => r.status === 'paid').length,
      pendingAmount:      Number(pending._sum.amount ?? 0),
      approvedAmount:     balance.unpaid,
      paidOutAmount:      balance.paidOut,
      availableForPayout: balance.available,
    })
  } catch {
    return NextResponse.json({ error: 'Server error' }, { status: 500 })
  }
}
