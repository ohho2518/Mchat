import { NextResponse } from 'next/server'
import { getServerSession } from 'next-auth'
import { authOptions } from '@/lib/auth'
import { prisma } from '@/lib/db/prisma'
import { getStripe, getBaseUrl, STRIPE_ENABLED } from '@/lib/stripe'
import { PLAN_LABELS, PLAN_PRICES, computePlanAmount, findCreditPack, VALID_PLAN_MONTHS } from '@/lib/features'
import { completeCheckout } from '@/lib/stripeEvents'
import { hasLiveSubscription } from '@/lib/entitlement'
import { lockUser } from '@/lib/db/lockUser'
import type Stripe from 'stripe'
import { z } from 'zod'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

// รับได้ 2 แบบ: อัปเกรดแผน (plan+months) หรือ ซื้อเครดิต OCR (credits)
// plan รองรับ autoRenew=true → subscription รายเดือน (ต่ออายุอัตโนมัติ)
// ⚠️ ไม่รับ `amount` จาก client — server คำนวณเองเสมอ (กันจ่ายต่ำกว่าราคาจริง)
const schema = z.union([
  z.object({
    kind:      z.literal('plan'),
    plan:      z.enum(['pro', 'max']),
    months:    z.number().int(),
    autoRenew: z.boolean().optional(),   // true = subscription (รายเดือน)
    refCode:   z.string().max(20).optional(),
  }),
  z.object({
    kind:    z.literal('credits'),
    credits: z.number().int(),
    refCode: z.string().max(20).optional(),
  }),
])

const BUSY = 'กำลังเปิดหน้าชำระเงินอยู่ กรุณารอสักครู่แล้วลองใหม่'

const abandon = (id: string) => prisma.payment.updateMany({
  where: { id, status: 'pending' },
  data:  { status: 'failed' },
})

// คำขอที่จองแล้วแต่ยังสร้าง session ไม่เสร็จ · เกินเวลานี้ถือว่าค้าง
const CLAIM_MS = 2 * 60_000

// ปิดหน้าชำระเงินเดิมที่ Stripe ให้จ่ายไม่ได้อีก คืน session ถ้าจ่ายจบไปแล้ว
async function closeSession(stripe: Stripe, id: string): Promise<Stripe.Checkout.Session | null> {
  try {
    await stripe.checkout.sessions.expire(id)
    return null
  } catch {
    try {
      const s = await stripe.checkout.sessions.retrieve(id)
      if (s.status === 'expired') return null
      if (s.status === 'complete') return s
    } catch (err) {
      if (err instanceof Error && 'code' in err && err.code === 'resource_missing') return null
      throw err
    }
    throw new Error('Could not close the previous checkout session')
  }
}

export async function POST(req: Request) {
  if (!STRIPE_ENABLED) {
    return NextResponse.json({ error: 'Stripe not configured' }, { status: 503 })
  }

  const session = await getServerSession(authOptions)
  if (!session?.user?.id) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const parsed = schema.safeParse(await req.json())
  if (!parsed.success) {
    return NextResponse.json({ error: 'Invalid input' }, { status: 400 })
  }

  const data = parsed.data
  const userId = session.user.id

  // subscription รองรับเฉพาะ plan + รายเดือน (auto-renew = รายเดือนอย่างเดียว)
  const isSubscription = data.kind === 'plan' && data.autoRenew === true

  // ── คำนวณราคาฝั่ง server (source of truth) — ไม่เชื่อ client ──────────────────
  let amount: number
  let productName: string
  let months = 1
  if (data.kind === 'plan') {
    if (isSubscription) {
      months = 1 // subscription = รายเดือนเสมอ
      amount = PLAN_PRICES[data.plan].monthly
      productName = `MChat ${PLAN_LABELS[data.plan]} — รายเดือน (ต่ออายุอัตโนมัติ)`
    } else {
      if (!VALID_PLAN_MONTHS.includes(data.months)) {
        return NextResponse.json({ error: 'Invalid plan period' }, { status: 400 })
      }
      months = data.months
      amount = computePlanAmount(data.plan, data.months)
      productName = `MChat ${PLAN_LABELS[data.plan]} — ${data.months} เดือน`
    }
  } else {
    const pack = findCreditPack(data.credits)
    if (!pack) {
      return NextResponse.json({ error: 'Invalid credit pack' }, { status: 400 })
    }
    amount = pack.price
    productName = `MChat เครดิต OCR — ${data.credits} ครั้ง`
  }
  const amountSatang = Math.round(amount * 100)

  let pendingId: string | undefined
  try {
    const stripe = getStripe()

    // ── จองคำขอชำระก่อน (ได้ id ไว้ผูกกับ metadata) ─────────────────────────────
    // ผู้ใช้หนึ่งคนมีหน้าชำระเงินที่จ่ายได้ทีละหน้า และมี subscription ได้ตัวเดียว
    // (User.stripeSubscriptionId เก็บได้ตัวเดียว — ตัวที่สองจะตัดบัตรต่อโดยยกเลิกในแอปไม่ได้)
    const claim = await prisma.$transaction(async (tx) => {
      await lockUser(tx, userId)
      if (isSubscription) {
        const user = await tx.user.findUnique({
          where:  { id: userId },
          select: { stripeSubscriptionId: true, subscriptionStatus: true },
        })
        if (hasLiveSubscription(user)) {
          return { error: 'คุณมีการต่ออายุอัตโนมัติอยู่แล้ว — จัดการหรือยกเลิกได้ที่หน้าตั้งค่าก่อน' }
        }
      }
      const previous = await tx.payment.findMany({
        where:  { userId, status: 'pending', method: 'stripe' },
        select: { id: true, stripeSessionId: true, createdAt: true },
      })
      if (previous.some((p) => !p.stripeSessionId && Date.now() - p.createdAt.getTime() < CLAIM_MS)) {
        return { error: BUSY }
      }
      const payment = await tx.payment.create({
        data: {
          userId,
          plan:    data.kind === 'plan' ? data.plan : null,
          months,
          credits: data.kind === 'plan' ? null : data.credits,
          amount,
          method:  'stripe',
          status:  'pending',
        },
      })
      return { payment, previous }
    })
    if (!claim.payment) return NextResponse.json({ error: claim.error }, { status: 409 })
    const { payment, previous } = claim
    pendingId = payment.id

    // ── ปิดหน้าชำระเงินเดิมที่ค้าง ก่อนเปิดหน้าใหม่ ──────────────────────────────
    for (const old of previous) {
      const done = old.stripeSessionId ? await closeSession(stripe, old.stripeSessionId) : null
      if (!done) {
        await abandon(old.id)
        continue
      }
      // จ่ายไปแล้วแต่ webhook ยังมาไม่ถึง → ให้สิทธิ์จากผลของ Stripe และไม่เปิดให้จ่ายซ้ำ
      await abandon(payment.id)
      const paid = done.payment_status === 'paid'
      if (paid) await completeCheckout(done)
      return NextResponse.json({
        error: paid
          ? 'การชำระเงินก่อนหน้าสำเร็จแล้ว กรุณาโหลดหน้านี้ใหม่'
          : 'การชำระเงินก่อนหน้ากำลังรอผลจากธนาคาร กรุณารอสักครู่',
      }, { status: 409 })
    }

    // ── metadata ผูกกับทั้ง session, subscription, invoice ─────────────────────
    const metadata: Record<string, string> = {
      app:       'mchat',   // บัญชี Stripe ใช้ร่วมหลายแอป (PROTOCOL-006 §4.2)
      paymentId: payment.id,
      userId,
      kind:      data.kind,
    }
    if (data.kind === 'plan') {
      metadata.plan      = data.plan
      metadata.months    = String(months)
      metadata.autoRenew = String(isSubscription)
    } else {
      metadata.credits = String(data.credits)
    }
    if (data.refCode?.trim()) metadata.refCode = data.refCode.trim()

    const baseUrl = getBaseUrl(req)
    const successUrl = `${baseUrl}/pricing?stripe=success&session_id={CHECKOUT_SESSION_ID}`
    const cancelUrl  = `${baseUrl}/pricing?stripe=cancel`

    let checkout: Stripe.Checkout.Session

    if (isSubscription) {
      // ── SUBSCRIPTION (auto-renew รายเดือน) ────────────────────────────────
      // PromptPay ไม่รองรับ recurring → card อย่างเดียว
      // ผูก/สร้าง Stripe customer เพื่อให้ subscription เกาะกับ user เดิม
      const user = await prisma.user.findUnique({
        where:  { id: userId },
        select: { stripeCustomerId: true, email: true, name: true },
      })
      let customerId = user?.stripeCustomerId ?? null
      if (!customerId) {
        const customer = await stripe.customers.create({
          email:    user?.email ?? undefined,
          name:     user?.name ?? undefined,
          metadata: { userId },
        })
        customerId = customer.id
        await prisma.user.update({ where: { id: userId }, data: { stripeCustomerId: customerId } })
      }

      checkout = await stripe.checkout.sessions.create({
        mode:                 'subscription',
        payment_method_types: ['card'],
        customer:             customerId,
        line_items: [
          {
            price_data: {
              currency:     'thb',
              product_data: { name: productName },
              unit_amount:  amountSatang,
              recurring:    { interval: 'month' },
            },
            quantity: 1,
          },
        ],
        client_reference_id: payment.id,
        metadata,
        // ให้ subscription (และ invoice ของรอบต่อ ๆ ไป) พก metadata ไปด้วย → webhook หา user ได้
        subscription_data: { metadata },
        success_url: successUrl,
        cancel_url:  cancelUrl,
      })
    } else {
      // ── ONE-TIME (จ่ายครั้งเดียว) — card + promptpay ──────────────────────
      checkout = await stripe.checkout.sessions.create({
        mode:                 'payment',
        payment_method_types: ['card', 'promptpay'],
        line_items: [
          {
            price_data: {
              currency:     'thb',
              product_data: { name: productName },
              unit_amount:  amountSatang,
            },
            quantity: 1,
          },
        ],
        client_reference_id: payment.id,
        metadata,
        success_url: successUrl,
        cancel_url:  cancelUrl,
        // หมดอายุใน 60 นาที — เผื่อ margin จากขั้นต่ำ 30 นาทีของ Stripe
        expires_at:  Math.floor(Date.now() / 1000) + 60 * 60,
      })
    }

    const saved = await prisma.payment.updateMany({
      where: { id: payment.id, status: 'pending' },
      data:  { stripeSessionId: checkout.id },
    })
    if (saved.count === 0) {
      // ช้าจนคำขอใหม่กว่ามาแทนแล้ว → ปิดหน้านี้ ไม่ให้เหลือหน้าจ่ายเงินสองหน้า
      await closeSession(stripe, checkout.id)
      return NextResponse.json({ error: BUSY }, { status: 409 })
    }
    return NextResponse.json({ url: checkout.url })
  } catch (err: unknown) {
    if (pendingId) await abandon(pendingId).catch(() => console.error('Could not mark failed checkout'))
    console.error('Stripe checkout error:', err)
    return NextResponse.json({ error: 'ไม่สามารถเริ่มชำระเงินได้ กรุณาลองใหม่ภายหลัง' }, { status: 500 })
  }
}
