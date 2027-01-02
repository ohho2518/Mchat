import 'next-auth'
import 'next-auth/jwt'
import type { Plan } from '@/lib/features'

declare module 'next-auth' {
  interface Session {
    user: {
      id: string
      name?: string | null
      email?: string | null
      plan: Plan
    }
  }
  interface User {
    id: string
    plan: Plan
    pwd?: string   // ลายนิ้วมือรหัสผ่าน (ดู lib/auth.ts)
  }
}

declare module 'next-auth/jwt' {
  interface JWT {
    userId?: string
    plan?: Plan
    pwd?: string
    planSyncedAt?: number   // epoch ms ครั้งล่าสุดที่ refresh plan จาก DB (throttle)
  }
}
