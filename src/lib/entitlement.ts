import { addMonths } from 'date-fns'
import { PLAN_PRICES, type Plan } from '@/lib/features'

// คำนวณสิทธิ์หลังได้รับเงิน — สิทธิ์ที่จ่ายไว้แล้วต้องไม่หาย
// planExpiresAt = null บนแผนที่ไม่ใช่ free คือไม่มีวันหมดอายุ (แอดมินตั้งให้)
export interface Entitlement {
  plan:          Plan
  planExpiresAt: Date | null
}
type PaidPlan = Exclude<Plan, 'free'>

const isActive = (e: Entitlement, at: Date) =>
  e.plan !== 'free' && (e.planExpiresAt === null || e.planExpiresAt > at)

// เวลาของแผนหนึ่งคิดเป็นเวลาของอีกแผนตามราคารายเดือน
const convertMs = (ms: number, from: Plan, to: PaidPlan) =>
  ms * PLAN_PRICES[from].monthly / PLAN_PRICES[to].monthly

// ซื้อครั้งเดียว หรือรอบแรกของ subscription: ต่อจากสิทธิ์ที่เหลือ · เปลี่ยนแผน = แปลงเวลาที่เหลือตามราคา
export function addPaidMonths(
  current: Entitlement, plan: PaidPlan, months: number, now = new Date(),
): Entitlement {
  if (!isActive(current, now)) return { plan, planExpiresAt: addMonths(now, months) }
  if (current.planExpiresAt === null) {
    return PLAN_PRICES[current.plan].monthly >= PLAN_PRICES[plan].monthly
      ? current
      : { plan, planExpiresAt: addMonths(now, months) }
  }
  if (current.plan === plan) return { plan, planExpiresAt: addMonths(current.planExpiresAt, months) }
  const left = convertMs(current.planExpiresAt.getTime() - now.getTime(), current.plan, plan)
  return { plan, planExpiresAt: addMonths(new Date(now.getTime() + left), months) }
}

// รอบต่ออายุของ subscription: เวลาที่ซื้อไว้เกินต้นรอบถูกยกไปต่อท้ายรอบใหม่
// ถ้าใช้แผนอื่นที่ซื้อไว้อยู่ คงแผนนั้นแล้วแปลงรอบที่จ่ายเป็นเวลาเพิ่ม
export function addRenewedPeriod(
  current: Entitlement, plan: PaidPlan, start: Date, end: Date,
): Entitlement {
  if (!isActive(current, start)) return { plan, planExpiresAt: end }
  if (current.planExpiresAt === null) return current
  if (current.plan === plan) {
    return { plan, planExpiresAt: new Date(end.getTime() + current.planExpiresAt.getTime() - start.getTime()) }
  }
  const extra = convertMs(end.getTime() - start.getTime(), plan, current.plan as PaidPlan)
  return { plan: current.plan, planExpiresAt: new Date(current.planExpiresAt.getTime() + extra) }
}

// subscription จบแล้ว: เหลือเวลาที่จ่ายไว้ → คงไว้จนหมดอายุ
export function afterSubscriptionEnds(current: Entitlement, now = new Date()): Entitlement {
  return isActive(current, now) ? current : { plan: 'free', planExpiresAt: null }
}

// มี subscription ที่ Stripe ยังอาจตัดเงินได้
export function hasLiveSubscription(
  u: { stripeSubscriptionId: string | null; subscriptionStatus: string | null } | null,
): boolean {
  return Boolean(u?.stripeSubscriptionId)
    && !['canceled', 'incomplete_expired'].includes(u?.subscriptionStatus ?? '')
}
