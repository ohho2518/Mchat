import { flushTaxSync } from '@/lib/taxSync'

export const maxDuration = 60
export const dynamic = 'force-dynamic'

export async function GET(req: Request) {
  const secret = process.env.CRON_SECRET
  if (!secret?.trim() || req.headers.get('authorization') !== `Bearer ${secret}`) {
    return Response.json({ ok: false }, { status: 401 })
  }
  await flushTaxSync()
  return Response.json({ ok: true })
}
