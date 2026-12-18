import { getServerSession } from 'next-auth'
import { NextResponse } from 'next/server'
import { z } from 'zod'
import { authOptions } from '@/lib/auth'
import { prisma } from '@/lib/db/prisma'
import { documentsAvailable, linkedWorkspace, taxflowPost } from '@/lib/taxflowFiles'
import { syncAvailable } from '@/lib/taxSync'

// TF3 · Annual tax view. TaxFlow holds the rules, the reviewer gate and the figures; MChat
// adds what only it knows (changes still in its sync queue) and never computes tax itself.
// Years here are ค.ศ.; the page shows พ.ศ.
const SECTIONS = ['40_1', '40_2', '40_3', '40_4', '40_5', '40_6', '40_7', '40_8'] as const
const money = z.string().regex(/^\d{1,12}(\.\d{1,2})?$/)
const year = z.number().int().min(2000).max(2100)
const requests = {
  classify: z.object({ sources: z.array(z.string().uuid()).min(1).max(200), section: z.enum(SECTIONS).nullable() }),
  declare: z.object({ source: z.string().uuid(), revision: z.number().int().positive(), declared: z.boolean() }),
  profile: z.object({
    year,
    profile: z.object({
      spouse_no_income: z.boolean(), children: z.number().int().min(0).max(20), parents: z.number().int().min(0).max(4),
      life_insurance: money, health_insurance: money, ssf: money, rmf: money, social_security: money, mortgage_interest: money,
    }).strict(),
  }),
}
type Action = keyof typeof requests
const audience: Record<Action, string> = {
  classify: 'taxflow.classify.v1', declare: 'taxflow.declare.v1', profile: 'taxflow.profile.v1',
}

const sourceList = z.object({
  truncated: z.boolean(),
  sources: z.array(z.object({
    id: z.string().uuid(), revision: z.number().int().positive(), date: z.string(), cash: z.string(),
    basis: z.enum(['unknown', 'evidence_only', 'confirmed', 'recheck', 'declared']),
    section: z.enum(SECTIONS).nullable(), gross: z.string().nullable(), withholding: z.string().nullable(),
    documents: z.number().int().min(0),
  })).max(200),
})
const summary = z.object({
  year: z.number(), yearBE: z.number(),
  rules: z.object({
    status: z.enum(['unsupported', 'awaiting_review', 'cases_failed', 'approved', 'test_only']),
    version: z.string().nullable(), reviewer: z.string().nullable(), testOnly: z.boolean(),
  }),
  complete: z.boolean(),
}).passthrough()

function reply(data: object, status = 200) {
  return NextResponse.json(data, { status, headers: { 'Cache-Control': 'private, no-store' } })
}

async function linked() {
  const session = await getServerSession(authOptions)
  const userId = session?.user?.id
  if (!userId) return reply({ error: 'unauthorized' }, 401)
  if (!documentsAvailable() || !syncAvailable() || process.env.TAXFLOW_ANNUAL_ENABLED !== 'true') {
    return reply({ error: 'disabled' }, 404)
  }
  const link = await linkedWorkspace(userId)
  if (link === 'pilot') return reply({ error: 'pilot' }, 403)
  if (link === 'upgrade') return reply({ error: 'upgrade' }, 403)
  if (link === 'unlinked') return reply({ error: 'unlinked' }, 409)
  return link
}

export async function GET(req: Request) {
  try {
    const link = await linked()
    if (link instanceof NextResponse) return link
    const params = new URL(req.url).searchParams
    const y = year.safeParse(Number(params.get('year')))
    const m = params.has('month') ? z.number().int().min(1).max(12).safeParse(Number(params.get('month'))) : null
    if (!y.success || (m && !m.success)) return reply({ error: 'invalid' }, 400)
    const base = { audience: 'taxflow.annual.v1', subject: link.subject, workspace: link.workspace, year: y.data }

    if (m?.success) {
      const res = await taxflowPost('/api/v1/mchat/annual/sources', { ...base, month: m.data })
      if (res.status === 404) return reply({ error: 'disabled' }, 404)
      if (!res.ok) return reply({ error: 'unavailable' }, 503)
      return reply(sourceList.parse(await res.json()))
    }

    const res = await taxflowPost('/api/v1/mchat/annual/summary', base)
    if (res.status === 404) return reply({ error: 'disabled' }, 404)
    if (!res.ok) return reply({ error: 'unavailable' }, 503)
    const data = summary.parse(await res.json())
    // Changes not yet in TaxFlow make the year incomplete, whatever TaxFlow says.
    const pendingSync = await prisma.taxSyncOutbox.count({
      where: {
        connectionId: link.subject, pending: true,
        source: { transactionDate: { gte: new Date(Date.UTC(y.data, 0, 1)), lt: new Date(Date.UTC(y.data + 1, 0, 1)) } },
      },
    })
    return reply({ ...data, pendingSync, complete: data.complete && pendingSync === 0 })
  } catch {
    return reply({ error: 'unavailable' }, 503)
  }
}

export async function POST(req: Request) {
  try {
    const action = req.headers.get('X-MChat-Action')
    if (!process.env.NEXTAUTH_URL || req.headers.get('origin') !== new URL(process.env.NEXTAUTH_URL).origin ||
      !action || !(Object.keys(requests) as string[]).includes(action)) return reply({ error: 'forbidden' }, 403)
    const link = await linked()
    if (link instanceof NextResponse) return link
    const p = requests[action as Action].safeParse(await req.json().catch(() => null))
    if (!p.success) return reply({ error: 'invalid' }, 400)
    const res = await taxflowPost(`/api/v1/mchat/annual/${action}`, {
      audience: audience[action as Action], subject: link.subject, workspace: link.workspace, ...p.data,
    })
    if (res.status === 404) return reply({ error: 'not-found' }, 404)
    if (res.status === 409) {
      const detail = z.object({ detail: z.string().max(40) }).safeParse(await res.json().catch(() => null))
      return reply({ error: 'conflict', reason: detail.success ? detail.data.detail : null }, 409)
    }
    if (res.status === 422) return reply({ error: 'invalid' }, 400)
    if (!res.ok) return reply({ error: 'unavailable' }, 503)
    return reply(await res.json())
  } catch {
    return reply({ error: 'unavailable' }, 503)
  }
}
