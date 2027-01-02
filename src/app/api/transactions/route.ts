import { NextResponse } from 'next/server'
import { getServerSession } from 'next-auth'
import { authOptions } from '@/lib/auth'
import { prisma } from '@/lib/db/prisma'
import { CreateTransactionSchema, TransactionFilterSchema } from '@/lib/validators/transaction'
import { refsAllowed } from '@/lib/ownedRefs'
import { PLAN_LIMITS } from '@/lib/features'
import type { Plan } from '@/lib/features'

export async function GET(req: Request) {
  try {
    const session = await getServerSession(authOptions)
    if (!session?.user?.id) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const { searchParams } = new URL(req.url)
    const parsed = TransactionFilterSchema.safeParse(Object.fromEntries(searchParams))
    if (!parsed.success) {
      return NextResponse.json({ error: parsed.error.flatten() }, { status: 400 })
    }

    const { startDate, endDate, type, categoryId, keyword, page, limit } = parsed.data
    const skip = (page - 1) * limit

    // Enforce history limit for free plan
    const plan        = (session.user.plan ?? 'free') as Plan
    const historyDays = PLAN_LIMITS[plan].historyDays
    const cutoff      = historyDays !== null
      ? new Date(Date.now() - historyDays * 24 * 60 * 60 * 1000)
      : null

    // Merge user-provided startDate with plan cutoff (take the later/more restrictive)
    let effectiveGte: Date | undefined
    if (startDate) {
      const parsed = new Date(startDate)
      effectiveGte = cutoff && cutoff > parsed ? cutoff : parsed
    } else if (cutoff) {
      effectiveGte = cutoff
    }

    const where = {
      userId: session.user.id,
      status: { not: 'deleted' as const },
      ...(type        && { type }),
      ...(categoryId  && { categoryId }),
      ...((effectiveGte || endDate) && {
        transactionDate: {
          ...(effectiveGte && { gte: effectiveGte }),
          ...(endDate      && { lte: new Date(endDate) }),
        },
      }),
      ...(keyword     && {
        OR: [
          { description: { contains: keyword, mode: 'insensitive' as const } },
          { rawText:     { contains: keyword, mode: 'insensitive' as const } },
        ],
      }),
    }

    const [transactions, total] = await Promise.all([
      prisma.transaction.findMany({
        where,
        include: { category: true },
        orderBy: [{ transactionDate: 'desc' }, { createdAt: 'desc' }],
        skip,
        take: limit,
      }),
      prisma.transaction.count({ where }),
    ])

    return NextResponse.json({
      data: transactions,
      pagination: { page, limit, total, totalPages: Math.ceil(total / limit) },
      historyLimitDays: historyDays,
    })
  } catch {
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}

export async function POST(req: Request) {
  try {
    const session = await getServerSession(authOptions)
    if (!session?.user?.id) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const body = await req.json()
    const parsed = CreateTransactionSchema.safeParse(body)
    if (!parsed.success) {
      return NextResponse.json({ error: parsed.error.flatten() }, { status: 400 })
    }

    const { transactionDate, ...rest } = parsed.data
    if (!await refsAllowed(session.user.id, rest)) {
      return NextResponse.json({ error: 'หมวดหมู่หรือบัญชีไม่ถูกต้อง' }, { status: 400 })
    }

    const transaction = await prisma.transaction.create({
      data: {
        ...rest,
        userId: session.user.id,
        transactionDate: new Date(transactionDate),
        status: 'confirmed',
      },
      include: { category: true },
    })

    return NextResponse.json(transaction, { status: 201 })
  } catch {
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}
