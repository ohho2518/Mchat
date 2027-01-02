import { NextAuthOptions } from 'next-auth'
import CredentialsProvider from 'next-auth/providers/credentials'
import { prisma } from '@/lib/db/prisma'
import { createHash } from 'crypto'
import { verifyPassword } from '@/lib/utils/password'
import { checkRateLimit, clearRateLimit } from '@/lib/ratelimit'
import type { Plan } from '@/lib/features'
import { effectivePlan } from '@/lib/features'

// refresh plan จาก DB อย่างมากทุก 60 วินาที (กัน DB read ทุก request)
const PLAN_SYNC_INTERVAL_MS = 60_000

const LOGIN_WINDOW_MS = 15 * 60_000

// ลายนิ้วมือของรหัสผ่านปัจจุบัน เก็บใน token เพื่อรู้ว่ารหัสผ่านเปลี่ยนหลังเข้าสู่ระบบ
const passwordMark = (passwordHash: string | null) =>
  createHash('sha256').update(passwordHash ?? '').digest('hex').slice(0, 16)

export const authOptions: NextAuthOptions = {
  session: { strategy: 'jwt' },
  providers: [
    CredentialsProvider({
      name: 'credentials',
      credentials: {
        email:    { label: 'อีเมล', type: 'email' },
        password: { label: 'รหัสผ่าน', type: 'password' },
      },
      async authorize(credentials, req) {
        if (!credentials?.email || !credentials?.password) return null

        // จำกัดการลองรหัสผ่านก่อนคำนวณ hash: ต่อบัญชีจากเครื่องเดียว · ต่อ IP (เผื่อ IP ร่วมของค่ายมือถือ) · ต่อบัญชีจากทุกที่
        const email = credentials.email.trim().toLowerCase().slice(0, 100)
        const forwarded = req?.headers?.['x-forwarded-for']
        const ip = String(forwarded ?? '').split(',')[0].trim() || 'unknown'
        const pairKey = `login:${email}:${ip}`
        const allowed = await checkRateLimit(pairKey, 10, LOGIN_WINDOW_MS)
          && await checkRateLimit(`login-ip:${ip}`, 200, LOGIN_WINDOW_MS)
          && await checkRateLimit(`login-email:${email}`, 100, LOGIN_WINDOW_MS)
        if (!allowed) throw new Error('TOO_MANY_ATTEMPTS')

        const user = await prisma.user.findUnique({
          where: { email: credentials.email },
          select: { id: true, name: true, email: true, passwordHash: true, plan: true },
        })
        if (!user?.passwordHash) return null

        const valid = await verifyPassword(credentials.password, user.passwordHash)
        if (!valid) return null

        await clearRateLimit(pairKey)
        return { id: user.id, name: user.name, email: user.email, plan: user.plan as Plan, pwd: passwordMark(user.passwordHash) }
      },
    }),
  ],
  callbacks: {
    async jwt({ token, user, trigger, session: updateData }) {
      if (user) {
        token.userId = user.id
        token.plan   = user.plan as Plan
        token.pwd    = user.pwd
      }
      if (trigger === 'update' && typeof updateData?.name === 'string') {
        token.name = updateData.name.trim().slice(0, 50)
      }

      // read-time plan refresh — คำนวณ effective plan จาก DB (ลด plan ที่หมดอายุ + สะท้อนการอัปเกรด)
      // throttle 60s + login (user) เพื่อไม่ query ทุก request · DB ล่ม → คงค่าเดิมไว้
      const now = Date.now()
      const stale = now - (token.planSyncedAt ?? 0) > PLAN_SYNC_INTERVAL_MS
      if (token.userId && (user || stale)) {
        try {
          const u = await prisma.user.findUnique({
            where:  { id: token.userId as string },
            select: { plan: true, planExpiresAt: true, stripeSubscriptionId: true, subscriptionStatus: true, passwordHash: true },
          })
          // บัญชีถูกลบ หรือรหัสผ่านเปลี่ยนหลัง token นี้ออก → token ว่าง = ออกจากระบบ
          // (token ที่ออกก่อนมี pwd รับค่าปัจจุบันไปก่อน)
          if (!u) return {}
          const pwd = passwordMark(u.passwordHash)
          if (token.pwd && token.pwd !== pwd) return {}
          token.pwd = pwd
          token.plan = effectivePlan(u.plan as Plan, u.planExpiresAt, u.stripeSubscriptionId, u.subscriptionStatus)
          token.planSyncedAt = now
        } catch { /* DB blip — คงค่า token.plan เดิมไว้ */ }
      }
      return token
    },
    session({ session, token }) {
      if (token.userId) session.user.id   = token.userId as string
      if (token.name)   session.user.name = token.name as string
      session.user.plan = (token.plan ?? 'free') as Plan
      return session
    },
  },
  pages: {
    signIn: '/login',
  },
}
