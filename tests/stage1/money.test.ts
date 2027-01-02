// เรียก handler จริงกับ PostgreSQL จริง (ชั่วคราว) — จำลองเฉพาะ session, Stripe และผู้อ่านภาพ
import test, { beforeEach, after } from 'node:test'
import assert from 'node:assert/strict'
import { AsyncLocalStorage } from 'node:async_hooks'
import { randomUUID } from 'node:crypto'
import { resolve } from 'node:path'
import type { Plan } from '@prisma/client'

// กันรันกับฐานจริงโดยไม่ตั้งใจ
assert.ok(process.env.STAGE1_THROWAWAY === '1' && new URL(process.env.DATABASE_URL!).hostname === '127.0.0.1',
  'ใช้ node tests/stage1/run.mjs')

const ADMIN = 'admin@fixture.invalid'
process.env.ADMIN_EMAIL = ADMIN
process.env.STRIPE_WEBHOOK_SECRET = 'fixture'
process.env.OCR_PROVIDERS = 'haiku'
process.env.ANTHROPIC_API_KEY = 'fixture'

const stub = (path: string, exports: object) => {
  const id = require.resolve(path)
  require.cache[id] = { id, filename: id, loaded: true, exports, children: [], paths: [] } as unknown as NodeJS.Module
}
const src = (p: string) => resolve(__dirname, '../../src', p)

interface Who { id: string; email: string; plan: Plan }
const session = new AsyncLocalStorage<Who>()
const as = <T>(user: Who, work: () => Promise<T>) => session.run(user, work)
stub('next-auth', { getServerSession: async () => { const user = session.getStore(); return user ? { user } : null } })

// Stripe จำลอง: session เปิด/หมดอายุ/จ่ายแล้ว และ subscription
interface FakeSession {
  id: string; status: 'open' | 'expired' | 'complete'; payment_status: 'unpaid' | 'paid'
  mode: string; url: string; metadata: Record<string, string>; subscription: string | null
}
const stripe = { sessions: new Map<string, FakeSession>(), subs: new Map<string, string>(), failCreate: false, failExpire: false, delay: 0 }
const stripeClient = {
  customers: { create: async () => ({ id: 'cus_' + randomUUID() }) },
  checkout: { sessions: {
    create: async (o: { mode: string; metadata: Record<string, string> }) => {
      if (stripe.delay) await new Promise((r) => setTimeout(r, stripe.delay))
      if (stripe.failCreate) throw new Error('fixture create failure')
      const s: FakeSession = { id: 'cs_' + randomUUID(), status: 'open', payment_status: 'unpaid', mode: o.mode, url: 'https://fixture.invalid/pay', metadata: o.metadata, subscription: null }
      stripe.sessions.set(s.id, s)
      return s
    },
    retrieve: async (id: string) => {
      const s = stripe.sessions.get(id)
      if (!s) throw Object.assign(new Error('missing'), { code: 'resource_missing' })
      return s
    },
    expire: async (id: string) => {
      const s = stripe.sessions.get(id)
      if (stripe.failExpire) throw new Error('fixture network failure')
      if (!s || s.status !== 'open') throw new Error('not open')
      s.status = 'expired'
      return s
    },
  } },
  subscriptions: {
    retrieve: async (id: string) => ({ id, status: stripe.subs.get(id) ?? 'active' }),
    cancel:   async (id: string) => { stripe.subs.set(id, 'canceled'); return { id } },
  },
  webhooks: { constructEventAsync: async (body: string) => JSON.parse(body) },
}
stub(src('lib/stripe.ts'), { STRIPE_ENABLED: true, getStripe: () => stripeClient, getBaseUrl: () => 'https://fixture.invalid' })

// ผู้อ่านภาพจำลอง
const vision = { calls: 0, result: async (): Promise<{ text: string }> => ({ text: '{"text":"จ่าย 10 บาท","holderName":null}' }) }
class VisionError extends Error { constructor(public kind: string) { super(kind) } }
stub(src('lib/ocr/vision.ts'), {
  VisionError, providerChain: () => ['haiku'], configured: () => ['haiku'],
  readImage: async () => { vision.calls++; return vision.result() },
})

/* eslint-disable @typescript-eslint/no-require-imports */
const { prisma } = require(src('lib/db/prisma.ts')) as typeof import('../../src/lib/db/prisma')
const ocr = require(src('app/api/parser/ocr/route.ts'))
const checkout = require(src('app/api/stripe/checkout/route.ts'))
const webhook = require(src('app/api/webhooks/stripe/route.ts'))
const adminPayment = require(src('app/api/admin/payments/[id]/route.ts'))
const manual = require(src('app/api/payments/route.ts'))
const payout = require(src('app/api/referral/payout/route.ts'))
const stats = require(src('app/api/referral/stats/route.ts'))
const adminPayout = require(src('app/api/admin/referral/payouts/[id]/route.ts'))
const transactions = require(src('app/api/transactions/route.ts'))
const transaction = require(src('app/api/transactions/[id]/route.ts'))
const transfers = require(src('app/api/transfers/route.ts'))
const debts = require(src('app/api/debts/route.ts'))
const debt = require(src('app/api/debts/[id]/route.ts'))
const summary = require(src('app/api/dashboard/summary/route.ts'))
const exportData = require(src('app/api/user/export/route.ts'))
const { authOptions } = require(src('lib/auth.ts'))
const { hashPassword } = require(src('lib/utils/password.ts')) as typeof import('../../src/lib/utils/password')
const { checkRateLimit } = require(src('lib/ratelimit.ts')) as typeof import('../../src/lib/ratelimit')
/* eslint-enable @typescript-eslint/no-require-imports */

const DAY = 86_400_000
const post = (body: unknown = {}) => new Request('https://fixture.invalid/api', {
  method: 'POST', body: JSON.stringify(body), headers: { 'Content-Type': 'application/json' },
})
const at = (id: string) => ({ params: Promise.resolve({ id }) })
const codes = (rs: Response[]) => rs.map((r) => r.status).sort()
const near = (a: Date | null, b: Date | number, tolerance = 60_000) =>
  assert.ok(a && Math.abs(a.getTime() - Number(b)) < tolerance, `${a?.toISOString()} != ${new Date(Number(b)).toISOString()}`)
const months = (from: Date, n: number) => { const d = new Date(from); d.setUTCMonth(d.getUTCMonth() + n); return d }

async function newUser(data: Partial<Parameters<typeof prisma.user.create>[0]['data']> = {}): Promise<Who> {
  const u = await prisma.user.create({ data: { name: 'fixture', email: randomUUID() + '@fixture.invalid', ...data } as never })
  return { id: u.id, email: u.email, plan: u.plan }
}
const admin: Who = { id: 'admin', email: ADMIN, plan: 'free' }
const readUser = (u: Who) => prisma.user.findUniqueOrThrow({ where: { id: u.id } })
const event = (type: string, object: unknown) => webhook.POST(post({ type, data: { object } })) as Promise<Response>

// จ่ายหน้า Checkout ล่าสุดของผู้ใช้
async function openCheckout(u: Who, body: object) {
  const r: Response = await as(u, () => checkout.POST(post(body)))
  const p = await prisma.payment.findFirst({ where: { userId: u.id, status: 'pending' }, orderBy: { createdAt: 'desc' } })
  return { status: r.status, session: p?.stripeSessionId ? stripe.sessions.get(p.stripeSessionId)! : null }
}
function pay(s: FakeSession, subscription: string | null = null) {
  Object.assign(s, { status: 'complete', payment_status: 'paid', subscription })
  if (subscription) stripe.subs.set(subscription, 'active')
  return s
}
const SUB = { kind: 'plan', plan: 'pro', months: 1, autoRenew: true }

beforeEach(async () => {
  Object.assign(stripe, { failCreate: false, failExpire: false, delay: 0 })
  vision.calls = 0
  vision.result = async () => ({ text: '{"text":"จ่าย 10 บาท","holderName":null}' })
  await prisma.rateLimit.deleteMany()
})
after(() => prisma.$disconnect())

const slip = { imageBase64: 'Zml4dHVyZQ==', mimeType: 'image/png' }
const quota = (u: Who) => prisma.usageQuota.findFirst({ where: { userId: u.id } }).then((q) => q?.ocrCount ?? 0)
const fillQuota = async (u: Who, ocrCount: number) => {
  const { getThaiMonth } = await import('../../src/lib/features')
  await prisma.usageQuota.create({ data: { userId: u.id, month: getThaiMonth(), ocrCount } })
}

test('F03 ส่งสลิปพร้อมกัน ใช้สิทธิ์ได้ไม่เกินที่เหลือ', async () => {
  const u = await newUser({ ocrCredits: 2 })
  await fillQuota(u, 19)   // เหลือโควต้า 1 + เครดิต 2
  const rs = await Promise.all(Array.from({ length: 8 }, () => as(u, () => ocr.POST(post(slip))))) as Response[]
  assert.deepEqual(codes(rs), [200, 200, 200, 429, 429, 429, 429, 429])
  assert.equal(vision.calls, 3)
  assert.equal(await quota(u), 20)
  assert.equal((await readUser(u)).ocrCredits, 0)
})

test('F03 อ่านไม่สำเร็จ คืนสิทธิ์ทุกกรณี', async () => {
  const u = await newUser({ ocrCredits: 1 })
  const fails = [
    async () => { throw new VisionError('unreadable') }, async () => { throw new VisionError('server') },
    async () => { throw new Error('boom') }, async () => ({ text: '{"text":"อ่านไม่ได้","holderName":null}' }),
  ]
  for (const f of fails) { vision.result = f; await as(u, () => ocr.POST(post(slip))) }
  assert.equal(await quota(u), 0)
  await prisma.usageQuota.updateMany({ where: { userId: u.id }, data: { ocrCount: 20 } })
  for (const f of fails) { vision.result = f; await as(u, () => ocr.POST(post(slip))) }
  assert.equal((await readUser(u)).ocrCredits, 1)
  assert.equal(await quota(u), 20)
  const bad: Response = await as(u, () => ocr.POST(post({ imageBase64: 'x', mimeType: 'application/pdf' })))
  assert.equal(bad.status, 400)
  assert.equal((await readUser(u)).ocrCredits, 1)
})

async function withCommissions(amounts: number[]) {
  const u = await newUser(), friend = await newUser()
  const code = await prisma.referralCode.create({ data: { userId: u.id, code: randomUUID().slice(0, 8).toUpperCase() } })
  const referral = await prisma.referral.create({ data: { referrerUserId: u.id, referredUserId: friend.id, referralCodeId: code.id } })
  for (const [i, amount] of amounts.entries()) {
    await prisma.commission.create({ data: {
      referrerUserId: u.id, referredUserId: friend.id, referralId: referral.id, planCode: 'max_yearly', amount,
      status: 'approved', holdUntil: new Date(), approvedAt: new Date(Date.now() - (amounts.length - i) * DAY),
    } })
  }
  return u
}
const ask = (u: Who, amount: number) => as(u, () => payout.POST(post({
  amount, paymentMethod: 'bank_transfer', accountName: 'fixture', accountNumber: '0000000000',
}))) as Promise<Response>
const decide = (id: string, action: string) => as(admin, () => adminPayout.PATCH(post({ action }), at(id))) as Promise<Response>
const balance = async (u: Who) => (await as(u, () => stats.GET()) as Response).json()

test('F05 ขอถอนพร้อมกัน ไม่เกินยอด', async () => {
  const u = await withCommissions([500, 200])
  assert.deepEqual(codes(await Promise.all(Array.from({ length: 5 }, () => ask(u, 300)))), [201, 201, 400, 400, 400])
  assert.equal((await balance(u)).availableForPayout, 100)
})

test('F04 ถอนบางส่วนหลายครั้ง ยอดที่เหลือไม่หายและไม่จ่ายซ้ำ', async () => {
  const u = await withCommissions([200, 500, 300])
  const first = await (await ask(u, 300)).json()
  assert.deepEqual(codes(await Promise.all([1, 2, 3].map(() => decide(first.id, 'pay')))), [200, 409, 409])
  let b = await balance(u)
  assert.deepEqual([b.approvedAmount, b.paidOutAmount, b.availableForPayout], [700, 300, 700])
  const paid = () => prisma.commission.findMany({ where: { referrerUserId: u.id, status: 'paid' } }).then((c) => c.map((x) => Number(x.amount)).sort())
  assert.deepEqual(await paid(), [200])   // 500 จ่ายไปแล้ว 100 ยังไม่ครบแถว

  const rejected = await (await ask(u, 700)).json()
  assert.equal((await ask(u, 300)).status, 400)
  assert.equal((await decide(rejected.id, 'reject')).status, 200)
  assert.equal((await decide(rejected.id, 'pay')).status, 409)

  const rest = await (await ask(u, 700)).json()
  assert.equal((await decide(rest.id, 'pay')).status, 200)
  b = await balance(u)
  assert.deepEqual([b.approvedAmount, b.paidOutAmount, b.availableForPayout], [0, 1000, 0])
  assert.deepEqual(await paid(), [200, 300, 500])
  assert.equal((await ask(u, 300)).status, 400)
})

test('F04 ข้อมูลเก่าที่ถูกติดป้าย paid ทั้งหมดหลังถอน 300 ได้ยอด 700 คืน', async () => {
  const u = await withCommissions([500, 500])
  await prisma.payoutRequest.create({ data: { userId: u.id, amount: 300, accountName: 'fixture', status: 'paid' } })
  await prisma.commission.updateMany({ where: { referrerUserId: u.id }, data: { status: 'paid' } })
  assert.equal((await balance(u)).availableForPayout, 700)
  const p = await (await ask(u, 700)).json()
  assert.equal((await decide(p.id, 'pay')).status, 200)
  assert.equal((await balance(u)).availableForPayout, 0)
})

test('F04 คำขอเก่าที่เกินยอด จ่ายไม่ได้', async () => {
  const u = await withCommissions([300])
  const ids = await Promise.all([1, 2].map(() => prisma.payoutRequest.create({ data: { userId: u.id, amount: 300, accountName: 'fixture' } })))
  assert.deepEqual(codes(await Promise.all(ids.map((p) => decide(p.id, 'pay')))), [200, 409])
})

const openSessions = (u: Who) => [...stripe.sessions.values()].filter((s) => s.metadata.userId === u.id && s.status === 'open').length

test('F06 เปิด Checkout พร้อมกันหรือซ้ำ เหลือหน้าที่จ่ายได้หน้าเดียว', async () => {
  const u = await newUser()
  stripe.delay = 100
  const rs = await Promise.all([1, 2, 3].map(() => as(u, () => checkout.POST(post(SUB))))) as Response[]
  assert.deepEqual(codes(rs), [200, 409, 409])
  assert.equal(openSessions(u), 1)
  assert.equal((await openCheckout(u, SUB)).status, 200)
  assert.equal((await openCheckout(u, { kind: 'credits', credits: 100 })).status, 200)
  assert.equal(openSessions(u), 1)
  assert.equal(await prisma.payment.count({ where: { userId: u.id, status: 'pending' } }), 1)
  assert.equal([...stripe.sessions.values()].find((s) => s.metadata.userId === u.id)?.metadata.app, 'mchat')
})

test('F06 จ่ายแล้วแต่ webhook มาช้า ไม่เปิดให้จ่ายซ้ำและให้สิทธิ์ครั้งเดียว', async () => {
  const u = await newUser()
  const { session: s } = await openCheckout(u, SUB)
  pay(s!, 'sub_late')
  assert.equal((await openCheckout(u, SUB)).status, 409)
  assert.equal(openSessions(u), 0)
  const a = await readUser(u)
  assert.deepEqual([a.plan, a.stripeSubscriptionId, a.subscriptionStatus], ['pro', 'sub_late', 'active'])
  assert.equal((await event('checkout.session.completed', s)).status, 200)
  assert.deepEqual((await readUser(u)).planExpiresAt, a.planExpiresAt)
  assert.equal((await openCheckout(u, SUB)).status, 409)   // มี subscription แล้ว
})

test('F06 Stripe ล้มตอนปิดหน้าเดิมหรือสร้างหน้าใหม่ ไม่เหลือหน้าที่ระบบไม่รู้จัก และลองใหม่ได้', async () => {
  const u = await newUser()
  await openCheckout(u, SUB)
  stripe.failExpire = true
  assert.equal((await openCheckout(u, SUB)).status, 500)
  assert.equal(openSessions(u), 1)
  Object.assign(stripe, { failExpire: false, failCreate: true })
  assert.equal((await openCheckout(u, SUB)).status, 500)
  assert.equal(openSessions(u), 0)
  stripe.failCreate = false
  assert.equal((await openCheckout(u, SUB)).status, 200)
  assert.equal(openSessions(u), 1)
})

test('F06 จ่าย subscription สองตัวพร้อมกัน เก็บตัวเดียว ยกเลิกตัวซ้ำ และได้ครบสองเดือน', async () => {
  const u = await newUser()
  const pays = await Promise.all([1, 2].map(() => prisma.payment.create({ data: { userId: u.id, plan: 'pro', amount: 99, method: 'stripe', status: 'failed' } })))
  const events = pays.map((p, i) => ({ id: 'cs_dup' + i, mode: 'subscription', payment_status: 'paid', subscription: `sub_dup${i}_${u.id}`, metadata: { paymentId: p.id } }))
  events.forEach((e) => stripe.subs.set(e.subscription, 'active'))
  const rs = await Promise.all([...events, ...events].map((e) => event('checkout.session.completed', e)))
  assert.deepEqual(codes(rs), [200, 200, 200, 200])
  const a = await readUser(u)
  assert.deepEqual(events.map((e) => stripe.subs.get(e.subscription)).sort(), ['active', 'canceled'])
  assert.equal(stripe.subs.get(a.stripeSubscriptionId!), 'active')
  near(a.planExpiresAt, months(new Date(), 2), 4 * DAY)
})

test('F07 ยืนยันพร้อมกันให้สิทธิ์ครั้งเดียว และปฏิเสธรายการที่จ่ายแล้วไม่ได้', async () => {
  const u = await newUser()
  const p = await prisma.payment.create({ data: { userId: u.id, credits: 100, amount: 29, method: 'manual' } })
  const confirm = () => as(admin, () => adminPayment.PATCH(post(), at(p.id))) as Promise<Response>
  const reject = (id: string) => as(admin, () => adminPayment.DELETE(post(), at(id))) as Promise<Response>
  assert.deepEqual(codes(await Promise.all([1, 2, 3, 4].map(confirm))), [200, 409, 409, 409])
  assert.equal((await readUser(u)).ocrCredits, 100)
  assert.equal((await reject(p.id)).status, 409)
  assert.equal((await prisma.payment.findUnique({ where: { id: p.id } }))?.status, 'paid')
  assert.equal((await as(admin, () => adminPayment.PATCH(post(), at(randomUUID()))) as Response).status, 404)
  const q = await prisma.payment.create({ data: { userId: u.id, credits: 100, amount: 29, method: 'manual' } })
  const both = await Promise.all([as(admin, () => adminPayment.PATCH(post(), at(q.id))), reject(q.id)]) as Response[]
  assert.deepEqual(codes(both), [200, 409])
  const won = (await prisma.payment.findUnique({ where: { id: q.id } }))?.status === 'paid'
  assert.equal((await readUser(u)).ocrCredits, won ? 200 : 100)
})

// ทำให้ตาราง Commission เขียนไม่ได้จริงระหว่างทำงาน
async function withoutCommissionTable<T>(work: () => Promise<T>): Promise<T> {
  await prisma.$executeRawUnsafe('ALTER TABLE "Commission" RENAME TO "CommissionHidden"')
  try { return await work() } finally { await prisma.$executeRawUnsafe('ALTER TABLE "CommissionHidden" RENAME TO "Commission"') }
}

test('F08 ค่าคอมล้มครั้งแรก event ซ้ำสร้างให้ และไม่สร้างเกินหนึ่ง', async () => {
  const referrer = await newUser(), u = await newUser()
  const { code } = await prisma.referralCode.create({ data: { userId: referrer.id, code: randomUUID().slice(0, 8).toUpperCase() } })
  const { session: s } = await openCheckout(u, { kind: 'plan', plan: 'pro', months: 1, refCode: code.toLowerCase() })
  pay(s!)
  assert.equal((await withoutCommissionTable(() => event('checkout.session.completed', s))).status, 500)
  const granted = await readUser(u)
  assert.equal(granted.plan, 'pro')   // ค่าคอมล้ม ผู้จ่ายยังได้สิทธิ์
  const rs = await Promise.all([1, 2, 3].map(() => event('checkout.session.completed', s)))
  assert.deepEqual(codes(rs), [200, 200, 200])
  const rows = await prisma.commission.findMany({ where: { referredUserId: u.id } })
  assert.equal(rows.length, 1)
  assert.deepEqual([rows[0].referrerUserId, Number(rows[0].amount)], [referrer.id, 20])
  assert.deepEqual((await readUser(u)).planExpiresAt, granted.planExpiresAt)
})

test('F08 แอดมินยืนยันแล้วค่าคอมล้ม ทุกอย่างย้อนกลับและกดใหม่ได้', async () => {
  const referrer = await newUser(), u = await newUser()
  const code = await prisma.referralCode.create({ data: { userId: referrer.id, code: randomUUID().slice(0, 8).toUpperCase() } })
  await prisma.referral.create({ data: { referrerUserId: referrer.id, referredUserId: u.id, referralCodeId: code.id } })
  const p = await prisma.payment.create({ data: { userId: u.id, plan: 'max', months: 12, amount: 2480, method: 'manual' } })
  const confirm = () => as(admin, () => adminPayment.PATCH(post(), at(p.id))) as Promise<Response>
  assert.equal((await withoutCommissionTable(confirm)).status, 500)
  assert.equal((await readUser(u)).plan, 'free')
  assert.equal((await confirm()).status, 200)
  assert.equal(await prisma.commission.count({ where: { paymentId: p.id } }), 1)
})

const buy = async (u: Who, plan: Plan, n: number) => {
  const p = await prisma.payment.create({ data: { userId: u.id, plan, months: n, amount: 1, method: 'stripe' } })
  return event('checkout.session.completed', { id: 'cs', mode: 'payment', payment_status: 'paid', metadata: { paymentId: p.id } })
}
const invoice = (sub: string, start: Date, end: Date, id = 'in_' + randomUUID()) => ({
  id, subscription: sub, billing_reason: 'subscription_cycle', amount_paid: 9900,
  lines: { data: [{ period: { start: start.getTime() / 1000, end: end.getTime() / 1000 } }] },
})

test('F09 ซื้อเพิ่มต่อจากวันหมดอายุเดิม รวมถึงซื้อพร้อมกัน', async () => {
  const exp = new Date(Date.now() + 100 * DAY)
  const u = await newUser({ plan: 'pro', planExpiresAt: exp })
  await Promise.all([buy(u, 'pro', 1), buy(u, 'pro', 3)])
  near((await readUser(u)).planExpiresAt, months(exp, 4), 4 * DAY)
  const late = await newUser({ plan: 'pro', planExpiresAt: new Date(Date.now() - DAY) })
  await buy(late, 'pro', 1)
  near((await readUser(late)).planExpiresAt, months(new Date(), 1), 4 * DAY)
})

test('F09 เปลี่ยนแผน แปลงเวลาที่เหลือตามราคา', async () => {
  const u = await newUser({ plan: 'pro', planExpiresAt: new Date(Date.now() + 249 * DAY) })
  await buy(u, 'max', 1)
  const a = await readUser(u)
  assert.equal(a.plan, 'max')
  near(a.planExpiresAt, months(new Date(Date.now() + 99 * DAY), 1), 4 * DAY)
})

test('F09 subscription จบ สิทธิ์ที่ซื้อขาดยังอยู่ · ไม่มีสิทธิ์เหลือกลับเป็น free', async () => {
  const sub = 'sub_' + randomUUID(), start = new Date(Math.floor(Date.now() / 1000) * 1000), end = months(start, 1)
  const u = await newUser({ plan: 'pro', planExpiresAt: start, stripeSubscriptionId: sub, subscriptionStatus: 'active' })
  await prisma.payment.create({ data: { userId: u.id, plan: 'pro', amount: 99, method: 'stripe', status: 'paid', stripeSubscriptionId: sub } })
  const inv = invoice(sub, start, end)
  assert.deepEqual(codes(await Promise.all([1, 2, 3].map(() => event('invoice.paid', inv)))), [200, 200, 200])
  near((await readUser(u)).planExpiresAt, end)
  await buy(u, 'pro', 12)
  near((await readUser(u)).planExpiresAt, months(end, 12), 4 * DAY)
  await event('invoice.paid', invoice(sub, end, months(end, 1)))   // จ่ายอีกรอบ ได้เพิ่มอีกหนึ่งเดือน
  const before = await readUser(u)
  near(before.planExpiresAt, months(end, 13), 4 * DAY)
  await event('customer.subscription.deleted', { id: sub })
  await event('customer.subscription.deleted', { id: sub })
  const a = await readUser(u)
  assert.deepEqual([a.plan, a.stripeSubscriptionId, a.subscriptionStatus], ['pro', null, 'canceled'])
  assert.deepEqual(a.planExpiresAt, before.planExpiresAt)

  const s2 = 'sub_' + randomUUID()
  const v = await newUser({ plan: 'pro', planExpiresAt: new Date(Date.now() - DAY), stripeSubscriptionId: s2, subscriptionStatus: 'past_due' })
  await event('customer.subscription.deleted', { id: s2 })
  const b = await readUser(v)
  assert.deepEqual([b.plan, b.planExpiresAt], ['free', null])
})

test('F09 ซื้อ Max ระหว่างมี subscription Pro: หมดเวลา Max แล้วกลับเป็น Pro ไม่ได้ Max ฟรี', async () => {
  const sub = 'sub_' + randomUUID(), start = new Date(Math.floor(Date.now() / 1000) * 1000), end = new Date(start.getTime() + 30 * DAY)
  const u = await newUser({ plan: 'max', planExpiresAt: new Date(start.getTime() + 10 * DAY), stripeSubscriptionId: sub, subscriptionStatus: 'active' })
  await prisma.payment.create({ data: { userId: u.id, plan: 'pro', amount: 99, method: 'stripe', status: 'paid', stripeSubscriptionId: sub } })
  await event('invoice.paid', invoice(sub, start, end))
  let a = await readUser(u)
  assert.equal(a.plan, 'max')
  near(a.planExpiresAt, start.getTime() + 10 * DAY + 30 * DAY * 99 / 249)
  await event('invoice.paid', invoice(sub, end, new Date(end.getTime() + 30 * DAY)))
  a = await readUser(u)
  assert.equal(a.plan, 'pro')
  near(a.planExpiresAt, end.getTime() + 30 * DAY)
})

test('F11 แจ้งโอนเอง ใช้ราคาของเซิร์ฟเวอร์ และส่งพร้อมกันได้รายการเดียว', async () => {
  const u = await newUser()
  const send = (body: object) => as(u, () => manual.POST(post(body))) as Promise<Response>
  assert.equal((await send({ credits: 99999, amount: 1 })).status, 400)
  assert.equal((await send({ plan: 'max', months: 5, amount: 1 })).status, 400)
  assert.deepEqual(codes(await Promise.all([1, 2, 3].map(() => send({ plan: 'max', months: 12, amount: 1 })))), [201, 409, 409])
  const p = await prisma.payment.findFirstOrThrow({ where: { userId: u.id } })
  assert.equal(Number(p.amount), 2480)
  const c = await newUser()
  const sent: Response = await as(c, () => manual.POST(post({ credits: 300, amount: 1, method: 'manual' })))
  assert.equal(sent.status, 201)
  const row = await sent.json()
  assert.deepEqual([row.credits, row.plan, Number(row.amount)], [300, null, 79])
})

const TXN = { type: 'expense', amount: 100, transactionDate: '2027-01-02' }

test('F01 ใช้ได้เฉพาะหมวดกลางและหมวด/บัญชีของตัวเองที่เปิดอยู่', async () => {
  const [u, other] = [await newUser(), await newUser()]
  const cat = (userId: string | null, isActive = true) => prisma.category.create({ data: { userId, name: 'fixture', type: 'expense', isActive } })
  const acc = (userId: string, isActive = true) => prisma.account.create({ data: { userId, name: 'fixture', type: 'cash', isActive } })
  const [mine, shared, foreign, closed] = await Promise.all([cat(u.id), cat(null), cat(other.id), cat(u.id, false)])
  const [myAcc, foreignAcc, closedAcc] = await Promise.all([acc(u.id), acc(other.id), acc(u.id, false)])
  const create = (x: object) => as(u, () => transactions.POST(post({ ...TXN, ...x }))) as Promise<Response>
  const ok = [{}, { categoryId: mine.id, accountId: myAcc.id }, { categoryId: shared.id }]
  const bad = [{ categoryId: foreign.id }, { categoryId: closed.id }, { accountId: foreignAcc.id }, { accountId: closedAcc.id }, { categoryId: '' }, { categoryId: 'none' }]
  for (const x of ok) assert.equal((await create(x)).status, 201)
  for (const x of bad) assert.equal((await create(x)).status, 400, JSON.stringify(x))
  assert.equal(await prisma.transaction.count({ where: { userId: u.id } }), ok.length)

  const row = await prisma.transaction.create({ data: { ...TXN, transactionDate: new Date(), userId: u.id, categoryId: closed.id } })
  const put = (x: object) => as(u, () => transaction.PUT(post(x), at(row.id))) as Promise<Response>
  assert.equal((await put({ categoryId: closed.id, amount: 5 })).status, 200)   // หมวดเดิมที่ปิดไปแล้ว
  for (const x of bad.filter((b) => b.categoryId !== closed.id)) assert.equal((await put(x)).status, 400, JSON.stringify(x))
  assert.equal((await prisma.transaction.findUnique({ where: { id: row.id } }))?.categoryId, closed.id)
})

test('F02 แก้รายการโอน สองตารางตรงกันเสมอ', async () => {
  const u = await newUser({ plan: 'pro' })
  const [a, b] = await Promise.all(['a', 'b'].map((name) => prisma.account.create({ data: { userId: u.id, name, type: 'bank' } })))
  const made: Response = await as(u, () => transfers.POST(post({ fromAccountId: a.id, toAccountId: b.id, amount: 100, transferDate: '2027-01-02' })))
  assert.equal(made.status, 201)
  const { transactionId } = await made.json()
  const put = (x: object) => as(u, () => transaction.PUT(post(x), at(transactionId))) as Promise<Response>
  const same = async () => {
    const t = await prisma.transaction.findUniqueOrThrow({ where: { id: transactionId }, include: { transfer: true } })
    assert.deepEqual([String(t.amount), t.transactionDate, t.type], [String(t.transfer!.amount), t.transfer!.transferDate, 'transfer'])
    return t
  }
  assert.equal((await put({ type: 'transfer', amount: 900, transactionDate: '2027-01-05', description: 'ใหม่' })).status, 200)
  const t = await same()
  assert.deepEqual([Number(t.amount), t.transfer!.description], [900, 'ใหม่'])
  assert.equal((await put({ type: 'income', amount: 1 })).status, 400)
  await Promise.all([10, 20, 30, 40].map((amount) => put({ amount })))
  await same()
})

test('F10 แผน Free สร้างหรือแก้โอน/หนี้ผ่าน API ไม่ได้ แต่ดูและลบของเดิมได้', async () => {
  const u = await newUser(), pro: Who = { ...u, plan: 'pro' }
  const body = { debtType: 'payable', amount: 10 }
  assert.equal((await as(u, () => transfers.POST(post({}))) as Response).status, 403)
  assert.equal((await as(u, () => debts.POST(post(body))) as Response).status, 403)
  const made: Response = await as(pro, () => debts.POST(post(body)))
  assert.equal(made.status, 201)
  const { id } = await made.json()
  assert.equal((await as(u, () => debt.PUT(post({ remainingAmount: 0 }), at(id))) as Response).status, 403)
  assert.equal((await as(pro, () => debt.PUT(post({ remainingAmount: 0 }), at(id))) as Response).status, 200)
  assert.equal((await (await as(u, () => debts.GET(new Request('https://fixture.invalid/api'))) as Response).json()).length, 1)
  assert.equal((await as(u, () => debt.DELETE(post(), at(id))) as Response).status, 200)
})

test('F13 ตัวจำกัดคำขอนับถูกเมื่อส่งพร้อมกัน และเริ่มรอบใหม่ได้', async () => {
  const hit = (n: number, max: number) => Promise.all(Array.from({ length: n }, () => checkRateLimit('fixture', max, 60_000)))
  assert.equal((await hit(12, 5)).filter(Boolean).length, 5)
  await prisma.rateLimit.updateMany({ data: { resetAt: new Date(Date.now() - 1) } })
  assert.equal((await hit(12, 5)).filter(Boolean).length, 5)
})

const login = (email: string, password: string, ip: string) =>
  authOptions.providers[0].options.authorize({ email, password }, { headers: { 'x-forwarded-for': ip } })

test('F13 ลองรหัสผ่านผิดเกินกำหนดถูกหยุด และเข้าสู่ระบบถูกล้างตัวนับ', async () => {
  const u = await newUser({ passwordHash: await hashPassword('correct-password') })
  for (let i = 0; i < 9; i++) assert.equal(await login(u.email, 'wrong', '192.0.2.1'), null)
  assert.equal((await login(u.email, 'correct-password', '192.0.2.1')).id, u.id)
  for (let i = 0; i < 10; i++) assert.equal(await login(u.email.toUpperCase(), 'wrong', '192.0.2.1'), null)
  await assert.rejects(login(u.email, 'correct-password', '192.0.2.1'), /TOO_MANY_ATTEMPTS/)
  assert.equal((await login(u.email, 'correct-password', '192.0.2.2')).id, u.id)   // เจ้าของจากเครื่องอื่นยังเข้าได้
})

test('F13 เปลี่ยนรหัสผ่านแล้ว session เดิมใช้ไม่ได้ session ใหม่ใช้ได้', async () => {
  const u = await newUser({ passwordHash: await hashPassword('old-password') })
  const jwt = (token: object, user?: object) => authOptions.callbacks.jwt({ token, user })
  const stale = (t: object) => jwt({ ...t, planSyncedAt: 0 })
  const before = await jwt({}, await login(u.email, 'old-password', '192.0.2.3'))
  const legacy = await stale({ userId: u.id, plan: 'free' })   // token ที่ออกก่อนรุ่นนี้
  assert.equal((await stale(before)).userId, u.id)
  assert.equal(legacy.userId, u.id)
  await prisma.user.update({ where: { id: u.id }, data: { passwordHash: await hashPassword('new-password') } })
  for (const t of [before, legacy]) {
    const revoked = await stale(t)
    assert.equal(revoked.userId, undefined)
    assert.equal((await authOptions.callbacks.session({ session: { user: {} }, token: revoked })).user.id, undefined)
  }
  assert.equal((await stale(await jwt({}, await login(u.email, 'new-password', '192.0.2.3')))).userId, u.id)
})

test('F14 CSV คงจำนวนคอลัมน์ และไม่ให้ข้อความกลายเป็นสูตร', async () => {
  const u = await newUser()
  const at1 = new Date('2027-01-02')
  await prisma.transaction.create({ data: { ...TXN, transactionDate: at1, userId: u.id, description: 'a,"b"\nc', holderName: '=HYPERLINK("x"),ร้าน' } })
  const res: Response = await as(u, () => exportData.GET(new Request('https://fixture.invalid/api?format=csv')))
  const bytes = new Uint8Array(await res.arrayBuffer())
  assert.deepEqual([...bytes.slice(0, 3)], [0xef, 0xbb, 0xbf])
  const { parse } = await import('papaparse').then((m) => m.default ?? m)
  const [head, row] = parse<string[]>(new TextDecoder().decode(bytes)).data
  assert.equal(head.length, 7)
  assert.deepEqual(row.slice(1), ['expense', '100', '', 'a,"b"\nc', '', `'=HYPERLINK("x"),ร้าน`])
  const empty: Response = await as(await newUser(), () => exportData.GET(new Request('https://fixture.invalid/api?format=csv')))
  assert.match(await empty.text(), /^วันที่,ประเภท,จำนวนเงิน/)
})

test('N2 ไฟล์ Excel อ่านได้ ตัวเลขเป็นตัวเลข ข้อความที่ขึ้นต้นด้วย = ไม่เป็นสูตร', async () => {
  const { buildExcel } = await import('../../src/lib/export/exportExcel')
  const { unzipSync, strFromU8 } = await import('fflate')
  const row = { วันที่: '2027-01-02', ประเภท: 'รายจ่าย', จำนวนเงิน: 1234.5, หมวดหมู่: '', รายละเอียด: '=1+1 <ก&ข>', วิธีชำระ: 'เงินสด' }
  const files = unzipSync(new Uint8Array(await (await buildExcel([row])).arrayBuffer()))
  const sheet = strFromU8(files['xl/worksheets/sheet1.xml'])
  const all = Object.values(files).map((f) => strFromU8(f)).join('')
  assert.match(sheet, /<v>1234\.5<\/v>/)
  assert.doesNotMatch(sheet, /<f[ >]/)
  assert.ok(all.includes('=1+1 &lt;ก&amp;ข&gt;'))
  for (const name of Object.keys(row)) assert.ok(all.includes(name), name)
  assert.ok((await buildExcel([])).size > 0)
})

test('F16 สรุปยอดเปลี่ยนทันทีหลังเพิ่ม แก้ และลบ', async () => {
  const u = await newUser()
  const today = new Date(Date.now() + 7 * 3_600_000).toISOString().slice(0, 10)
  const spent = async () => (await (await as(u, () => summary.GET()) as Response).json()).expenseToday
  assert.equal(await spent(), 0)
  const { id } = await (await as(u, () => transactions.POST(post({ ...TXN, transactionDate: today }))) as Response).json()
  assert.equal(await spent(), 100)
  await as(u, () => transaction.PUT(post({ amount: 250 }), at(id)))
  assert.equal(await spent(), 250)
  await as(u, () => transaction.DELETE(post(), at(id)))
  assert.equal(await spent(), 0)
})
