import type Stripe from 'stripe'
import { addMonths } from 'date-fns'
import { prisma } from '@/lib/db/prisma'
import { lockUser } from '@/lib/db/lockUser'
import { getStripe } from '@/lib/stripe'
import { createCommissionAfterPayment } from '@/lib/commission'
import { fulfillPayment } from '@/lib/fulfillment'
import { addRenewedPeriod, afterSubscriptionEnds, hasLiveSubscription } from '@/lib/entitlement'

// ทุกฟังก์ชันเรียกซ้ำได้: ถ้าครั้งก่อนล้มกลางทาง Stripe ส่ง event ซ้ำแล้วทำส่วนที่เหลือต่อ

// ดึง subscription id จาก invoice แบบทนต่อความต่างของ API version
// (Stripe ย้าย invoice.subscription ไปหลายที่ตามเวอร์ชัน)
function invoiceSubId(invoice: Stripe.Invoice): string | null {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const inv = invoice as unknown as Record<string, any>
  const s = inv.subscription
  return (typeof s === 'string' ? s : s?.id)
    ?? inv.parent?.subscription_details?.subscription
    ?? inv.lines?.data?.[0]?.subscription
    ?? inv.lines?.data?.[0]?.parent?.subscription_item_details?.subscription
    ?? null
}

function invoicePeriod(invoice: Stripe.Invoice): { start: Date; end: Date } {
  const line = invoice.lines?.data?.[0]?.period
  const end = typeof line?.end === 'number' ? new Date(line.end * 1000) : addMonths(new Date(), 1)
  const start = typeof line?.start === 'number' ? new Date(line.start * 1000) : addMonths(end, -1)
  return { start, end }
}

const sessionPaymentId = (s: Stripe.Checkout.Session) =>
  s.metadata?.paymentId ?? s.client_reference_id ?? undefined

// Checkout สำเร็จและเงินเข้าแล้ว (one-time หรือรอบแรกของ subscription)
export async function completeCheckout(s: Stripe.Checkout.Session): Promise<void> {
  const paymentId = sessionPaymentId(s)
  if (!paymentId) return
  const subId = s.mode === 'subscription'
    ? (typeof s.subscription === 'string' ? s.subscription : s.subscription?.id)
    : undefined
  if (s.mode === 'subscription' && !subId) return

  await prisma.$transaction((tx) => fulfillPayment(tx, paymentId, { from: 'unpaid', subscriptionId: subId }))

  const payment = await prisma.payment.findUnique({ where: { id: paymentId } })
  if (payment?.status !== 'paid' || !payment.plan) return

  if (subId) await cancelIfDuplicate(payment.userId, subId)

  // ทำทุกครั้งรวมถึง event ซ้ำ — ล้มแล้ว throw เพื่อให้ Stripe ส่งใหม่ · มีค่าคอมแล้วจะไม่สร้างเพิ่ม
  await createCommissionAfterPayment(
    { id: payment.id, userId: payment.userId, plan: payment.plan, months: payment.months },
    s.metadata?.refCode ?? null,
  )
}

// ผู้ใช้จ่าย subscription สองตัว: เดือนที่จ่ายถูกบวกเป็นสิทธิ์แล้ว เหลือหยุดตัวที่ซ้ำไม่ให้ตัดเงินรอบต่อไป
async function cancelIfDuplicate(userId: string, subId: string): Promise<void> {
  const user = await prisma.user.findUnique({
    where:  { id: userId },
    select: { stripeSubscriptionId: true, subscriptionStatus: true },
  })
  if (!hasLiveSubscription(user) || user?.stripeSubscriptionId === subId) return
  const stripe = getStripe()
  const sub = await stripe.subscriptions.retrieve(subId)
  if (['canceled', 'incomplete_expired'].includes(sub.status)) return
  await stripe.subscriptions.cancel(subId)
  console.error('[stripe] canceled duplicate subscription', subId)
}

// Checkout หมดอายุหรือจ่ายไม่สำเร็จ
export async function failCheckout(s: Stripe.Checkout.Session): Promise<void> {
  const paymentId = sessionPaymentId(s)
  if (!paymentId) return
  await prisma.payment.updateMany({ where: { id: paymentId, status: 'pending' }, data: { status: 'failed' } })
}

// รอบต่ออายุ (invoice.paid) — ไม่ทำซ้ำเพราะ stripeInvoiceId เป็น unique
export async function renewSubscription(invoice: Stripe.Invoice): Promise<void> {
  if (invoice.billing_reason === 'subscription_create') return   // รอบแรกทำใน completeCheckout แล้ว
  const subId = invoiceSubId(invoice)
  const invoiceId = invoice.id
  if (!subId || !invoiceId) return

  const owner = await prisma.user.findFirst({ where: { stripeSubscriptionId: subId }, select: { id: true } })
  if (!owner) return   // subscription ของแอปอื่น หรือยังไม่ได้ผูก

  const { start, end } = invoicePeriod(invoice)
  try {
    await prisma.$transaction(async (tx) => {
      await lockUser(tx, owner.id)
      const user = await tx.user.findUniqueOrThrow({
        where:  { id: owner.id },
        select: { plan: true, planExpiresAt: true, stripeSubscriptionId: true },
      })
      // แผนที่ subscription นี้ขาย ดูจากการจ่ายครั้งแรก เพราะ User.plan อาจเป็นแผนที่ซื้อเพิ่มภายหลัง
      const first = await tx.payment.findFirst({
        where:   { stripeSubscriptionId: subId, status: 'paid', plan: { not: null } },
        orderBy: { createdAt: 'asc' },
        select:  { plan: true },
      })
      const plan = first?.plan ?? user.plan
      await tx.payment.create({
        data: {
          userId:               owner.id,
          plan:                 plan === 'free' ? null : plan,
          months:               1,
          amount:               (invoice.amount_paid ?? 0) / 100,
          method:               'stripe',
          status:               'paid',
          paidAt:               new Date(),
          stripeSubscriptionId: subId,
          stripeInvoiceId:      invoiceId,
        },
      })
      await tx.user.update({
        where: { id: owner.id },
        data:  {
          ...(plan !== 'free' && addRenewedPeriod(user, plan, start, end)),
          ...(user.stripeSubscriptionId === subId && { subscriptionStatus: 'active' }),
        },
      })
    })
  } catch (err: unknown) {
    if (err && typeof err === 'object' && 'code' in err && err.code === 'P2002') return   // invoice เดิม
    throw err
  }
}

export async function setSubscriptionStatus(subId: string, status: string): Promise<void> {
  await prisma.user.updateMany({ where: { stripeSubscriptionId: subId }, data: { subscriptionStatus: status } })
}

export async function markPastDue(invoice: Stripe.Invoice): Promise<void> {
  const subId = invoiceSubId(invoice)
  if (subId) await setSubscriptionStatus(subId, 'past_due')
}

// subscription จบจริง — จับคู่ด้วย sub.id กัน event เก่าล้าง subscription ใหม่
export async function endSubscription(subId: string): Promise<void> {
  const owner = await prisma.user.findFirst({ where: { stripeSubscriptionId: subId }, select: { id: true } })
  if (!owner) return
  await prisma.$transaction(async (tx) => {
    await lockUser(tx, owner.id)
    const user = await tx.user.findUniqueOrThrow({
      where:  { id: owner.id },
      select: { plan: true, planExpiresAt: true, stripeSubscriptionId: true },
    })
    if (user.stripeSubscriptionId !== subId) return
    await tx.user.update({
      where: { id: owner.id },
      data:  {
        ...afterSubscriptionEnds({ plan: user.plan, planExpiresAt: user.planExpiresAt }),
        stripeSubscriptionId: null,
        subscriptionStatus:   'canceled',
      },
    })
  })
}
