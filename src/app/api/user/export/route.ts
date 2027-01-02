import { NextResponse } from 'next/server'
import { getServerSession } from 'next-auth'
import { authOptions } from '@/lib/auth'
import { prisma } from '@/lib/db/prisma'
import { toCsv } from '@/lib/export/csv'

export async function GET(req: Request) {
  try {
    const session = await getServerSession(authOptions)
    if (!session?.user?.id) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const { searchParams } = new URL(req.url)
    const format = searchParams.get('format') === 'csv' ? 'csv' : 'json'

    const [user, transactions, accounts] = await Promise.all([
      prisma.user.findUnique({
        where:  { id: session.user.id },
        select: { name: true, email: true, plan: true, createdAt: true },
      }),
      prisma.transaction.findMany({
        where:   { userId: session.user.id, status: { not: 'deleted' } },
        include: { category: { select: { name: true } } },
        orderBy: { transactionDate: 'desc' },
      }),
      prisma.account.findMany({
        where:  { userId: session.user.id, isActive: true },
        select: { name: true, type: true, openingBalance: true },
      }),
    ])

    if (format === 'csv') {
      const csv = toCsv(transactions.map(t => ({
        'วันที่':      new Date(t.transactionDate).toLocaleDateString('th-TH'),
        'ประเภท':     t.type,
        'จำนวนเงิน':   Number(t.amount),
        'หมวดหมู่':    t.category?.name ?? '',
        'รายละเอียด':  t.description ?? '',
        'วิธีชำระ':    t.paymentMethod ?? '',
        'ชื่อคู่ค้า':    t.holderName ?? '',
      })), ['วันที่', 'ประเภท', 'จำนวนเงิน', 'หมวดหมู่', 'รายละเอียด', 'วิธีชำระ', 'ชื่อคู่ค้า'])

      return new Response(csv, {
        headers: {
          'Content-Type':        'text/csv; charset=utf-8',
          'Content-Disposition': `attachment; filename="mchat-export-${Date.now()}.csv"`,
        },
      })
    }

    return NextResponse.json({
      exportedAt: new Date().toISOString(),
      user,
      accounts,
      transactions: transactions.map(t => ({
        date:          t.transactionDate,
        type:          t.type,
        amount:        t.amount,
        category:      t.category?.name ?? null,
        description:   t.description,
        paymentMethod: t.paymentMethod,
        holderName:    t.holderName,
        createdAt:     t.createdAt,
      })),
    })
  } catch {
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}
