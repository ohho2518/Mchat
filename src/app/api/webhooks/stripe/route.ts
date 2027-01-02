import { NextResponse } from 'next/server'
import type Stripe from 'stripe'
import { getStripe, STRIPE_ENABLED } from '@/lib/stripe'
import {
  completeCheckout, endSubscription, failCheckout, markPastDue, renewSubscription, setSubscriptionStatus,
} from '@/lib/stripeEvents'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

export async function POST(req: Request) {
  if (!STRIPE_ENABLED) return NextResponse.json({ ok: true })

  // .trim() สำคัญ — whsec ที่ copy มาใส่ Vercel มักมีช่องว่าง/newline ติดท้าย
  const webhookSecret = process.env.STRIPE_WEBHOOK_SECRET?.trim()
  if (!webhookSecret) {
    console.error('[stripe webhook] STRIPE_WEBHOOK_SECRET not set — rejecting')
    return NextResponse.json({ error: 'Webhook not configured' }, { status: 503 })
  }

  const rawBody   = await req.text()
  const signature = req.headers.get('stripe-signature') ?? ''

  let event: Stripe.Event
  try {
    event = await getStripe().webhooks.constructEventAsync(rawBody, signature, webhookSecret)
  } catch (err) {
    console.error('[stripe webhook] signature verification failed:', err)
    return NextResponse.json({ error: 'Invalid signature' }, { status: 401 })
  }

  try {
    switch (event.type) {
      case 'checkout.session.completed': {
        const s = event.data.object as Stripe.Checkout.Session
        // one-time ที่ยังไม่ paid (PromptPay) รอ async_payment_succeeded
        if (s.mode === 'subscription' || s.payment_status === 'paid') await completeCheckout(s)
        break
      }
      case 'checkout.session.async_payment_succeeded':
        await completeCheckout(event.data.object as Stripe.Checkout.Session)
        break
      case 'checkout.session.async_payment_failed':
      case 'checkout.session.expired':
        await failCheckout(event.data.object as Stripe.Checkout.Session)
        break
      case 'invoice.paid':
        await renewSubscription(event.data.object as Stripe.Invoice)
        break
      case 'invoice.payment_failed':
        await markPastDue(event.data.object as Stripe.Invoice)
        break
      case 'customer.subscription.updated': {
        const sub = event.data.object as Stripe.Subscription
        await setSubscriptionStatus(sub.id, sub.status)
        break
      }
      case 'customer.subscription.deleted':
        await endSubscription((event.data.object as Stripe.Subscription).id)
        break
    }

    return NextResponse.json({ ok: true })
  } catch (err) {
    console.error('[stripe webhook] handler error:', err)
    return NextResponse.json({ error: 'Webhook error' }, { status: 500 })
  }
}
