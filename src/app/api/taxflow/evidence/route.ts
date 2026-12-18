import { getServerSession } from 'next-auth'
import { NextResponse } from 'next/server'
import { z } from 'zod'
import { authOptions } from '@/lib/auth'
import { documentsAvailable, linkedWorkspace, taxflowPost } from '@/lib/taxflowFiles'
import { syncAvailable } from '@/lib/taxSync'

// TF2.3 · Attach verified TaxFlow documents to one synced transaction. TaxFlow does the
// arithmetic from its own confirmed values; the browser only sends ids.
const money = z.string().nullable()
const listed = z.object({
  truncated: z.boolean(),
  sources: z.array(z.object({
    id: z.string().uuid(), revision: z.number().int().positive(), date: z.string(),
    kind: z.enum(['income', 'expense']), cash: z.string(), basis: z.string(),
    gross: money, withholding: money, documents: z.array(z.string().uuid()).max(5),
  })).max(200),
  documents: z.array(z.object({
    id: z.string().uuid(), name: z.string().nullable(), source: z.string().uuid().nullable(),
    docType: z.string().nullable().optional(), gross: money.optional(),
    withholding: money.optional(), net: money.optional(),
  })).max(100),
})
const matchRequest = z.object({
  source: z.string().uuid(), revision: z.number().int().positive(),
  documents: z.array(z.string().uuid()).max(5),
})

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

const monthParam = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/)

export async function GET(req: Request) {
  try {
    const link = await linked()
    if (link instanceof NextResponse) return link
    const month = monthParam.safeParse(new URL(req.url).searchParams.get('month'))
    if (!month.success) return reply({ error: 'invalid' }, 400)
    const [year, m] = month.data.split('-').map(Number)
    const res = await taxflowPost('/api/v1/mchat/evidence/list', {
      audience: 'taxflow.evidence.v1', subject: link.subject, workspace: link.workspace, year, month: m,
    })
    if (res.status === 403) return reply({ error: 'forbidden' }, 403)
    if (!res.ok) return reply({ error: 'unavailable' }, 503)
    return reply(listed.parse(await res.json()))
  } catch {
    return reply({ error: 'unavailable' }, 503)
  }
}

export async function POST(req: Request) {
  try {
    if (!process.env.NEXTAUTH_URL || req.headers.get('origin') !== new URL(process.env.NEXTAUTH_URL).origin ||
      req.headers.get('X-MChat-Action') !== 'match') return reply({ error: 'forbidden' }, 403)
    const link = await linked()
    if (link instanceof NextResponse) return link
    const parsed = matchRequest.safeParse(await req.json().catch(() => null))
    if (!parsed.success) return reply({ error: 'invalid' }, 400)
    const res = await taxflowPost('/api/v1/mchat/evidence/match', {
      audience: 'taxflow.match.v1', subject: link.subject, workspace: link.workspace, ...parsed.data,
    })
    if (res.status === 409) {
      // Reason codes only, e.g. gross-minus-withholding-differs-from-cash, source-changed.
      const reason = z.object({ detail: z.string().max(60) }).safeParse(await res.json().catch(() => null))
      return reply({ error: 'mismatch', reason: reason.success ? reason.data.detail : 'conflict' }, 409)
    }
    if (res.status === 403 || res.status === 404) return reply({ error: 'not-found' }, res.status)
    if (!res.ok) return reply({ error: 'unavailable' }, 503)
    return reply(await res.json())
  } catch {
    return reply({ error: 'unavailable' }, 503)
  }
}
