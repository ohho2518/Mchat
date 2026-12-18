import { getServerSession } from 'next-auth'
import { NextResponse } from 'next/server'
import { z } from 'zod'
import { authOptions } from '@/lib/auth'
import { prisma } from '@/lib/db/prisma'
import { documentsAvailable, linkedWorkspace, taxflowPost } from '@/lib/taxflowFiles'
import { syncAvailable } from '@/lib/taxSync'

// TF2.4 · Month close. TaxFlow keeps the snapshot; MChat first makes sure every change
// to that month has left its own sync queue, so the snapshot is not missing anything.
const period = z.object({ year: z.number().int().min(2000).max(2100), month: z.number().int().min(1).max(12) })
const exportRequest = period.extend({ version: z.number().int().positive() })
type Action = 'close' | 'export'

function reply(data: object, status = 200) {
  return NextResponse.json(data, { status, headers: { 'Cache-Control': 'private, no-store' } })
}

async function linked() {
  const session = await getServerSession(authOptions)
  const userId = session?.user?.id
  if (!userId) return reply({ error: 'unauthorized' }, 401)
  if (!documentsAvailable() || !syncAvailable()) return reply({ error: 'disabled' }, 404)
  const link = await linkedWorkspace(userId)
  if (link === 'pilot') return reply({ error: 'pilot' }, 403)
  if (link === 'upgrade') return reply({ error: 'upgrade' }, 403)
  if (link === 'unlinked') return reply({ error: 'unlinked' }, 409)
  return link
}

const base = (link: { subject: string; workspace: string }) => ({ subject: link.subject, workspace: link.workspace })

export async function GET() {
  try {
    const link = await linked()
    if (link instanceof NextResponse) return link
    const res = await taxflowPost('/api/v1/mchat/months/list', { audience: 'taxflow.months.v1', ...base(link) })
    if (res.status === 403) return reply({ error: 'forbidden' }, 403)
    if (!res.ok) return reply({ error: 'unavailable' }, 503)
    return reply(await res.json())
  } catch {
    return reply({ error: 'unavailable' }, 503)
  }
}

export async function POST(req: Request) {
  try {
    const action = req.headers.get('X-MChat-Action') as Action | null
    if (!process.env.NEXTAUTH_URL || req.headers.get('origin') !== new URL(process.env.NEXTAUTH_URL).origin ||
      (action !== 'close' && action !== 'export')) return reply({ error: 'forbidden' }, 403)
    const link = await linked()
    if (link instanceof NextResponse) return link
    const json = await req.json().catch(() => null)

    if (action === 'export') {
      const p = exportRequest.safeParse(json)
      if (!p.success) return reply({ error: 'invalid' }, 400)
      const res = await taxflowPost('/api/v1/mchat/months/export', { audience: 'taxflow.export.v1', ...base(link), ...p.data })
      if (res.status === 404) return reply({ error: 'not-found' }, 404)
      if (!res.ok) return reply({ error: 'unavailable' }, 503)
      return new NextResponse(await res.text(), { headers: {
        'Content-Type': 'text/csv; charset=utf-8', 'Cache-Control': 'private, no-store',
        'Content-Disposition': res.headers.get('content-disposition') ?? 'attachment; filename="mchat-month.csv"',
      } })
    }

    const p = period.safeParse(json)
    if (!p.success) return reply({ error: 'invalid' }, 400)
    const { year, month } = p.data
    // Any change still waiting to be sent (including held ones) blocks the close, whatever its
    // current date: a transaction moved out of this month is still counted here at TaxFlow until
    // the move is synced, and the queue does not keep the month it came from.
    const pending = await prisma.taxSyncOutbox.count({ where: { connectionId: link.subject, pending: true } })
    if (pending) return reply({ error: 'blocked', reason: 'pending-sync', count: pending }, 409)
    const res = await taxflowPost('/api/v1/mchat/months/close', { audience: 'taxflow.close.v1', ...base(link), year, month })
    if (res.status === 409) {
      const detail = z.object({ detail: z.string().regex(/^recheck:\d+$/) }).safeParse(await res.json().catch(() => null))
      return reply({ error: 'blocked', reason: 'recheck', count: detail.success ? Number(detail.data.detail.split(':')[1]) : null }, 409)
    }
    if (!res.ok) return reply({ error: 'unavailable' }, 503)
    return reply(await res.json())
  } catch {
    return reply({ error: 'unavailable' }, 503)
  }
}
