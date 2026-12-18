import { createHmac } from 'node:crypto'
import { getServerSession } from 'next-auth'
import { NextResponse } from 'next/server'
import { z } from 'zod'
import { authOptions } from '@/lib/auth'
import { prisma } from '@/lib/db/prisma'
import { flushTaxSync, MAX_SYNC_ATTEMPTS, syncAvailable } from '@/lib/taxSync'
import { effectivePlan } from '@/lib/features'
import { inPilot } from '@/lib/taxPilot'

const workspace = z.object({
  subject: z.string().uuid(),
  owner: z.string().uuid(),
  workspace: z.string().uuid(),
  documents: z.number().int().nonnegative(),
  review: z.number().int().nonnegative().optional(),
  excluded: z.number().int().nonnegative().optional(),
})

function reply(data: object, status = 200) {
  return NextResponse.json(data, { status, headers: { 'Cache-Control': 'private, no-store' } })
}

type Change = 'connect' | 'disconnect' | 'enable' | 'pause' | 'retry'

async function handle(action: 'read' | Change) {
  try {
    const session = await getServerSession(authOptions)
    const userId = session?.user?.id
    if (!userId) return reply({ error: 'unauthorized' }, 401)
    if (process.env.TAXFLOW_ENABLED !== 'true') return reply({ error: 'disabled' }, 404)
    const user = await prisma.user.findUnique({
      where: { id: userId },
      select: { plan: true, planExpiresAt: true, stripeSubscriptionId: true, subscriptionStatus: true },
    })
    if (!user) return reply({ error: 'unauthorized' }, 401)
    if (action === 'disconnect') {
      await prisma.taxFlowConnection.updateMany({ where: { userId }, data: { connectedAt: null, syncEnabled: false } })
      return reply({ connected: false })
    }
    if (action === 'pause') {
      await prisma.taxFlowConnection.updateMany({ where: { userId }, data: { syncEnabled: false } })
      return reply({ paused: true })
    }
    // Leaving (pause/disconnect) stays open to everyone. Everything else needs the pilot cohort.
    if (!(await inPilot(userId))) return reply({ error: 'pilot' }, 403)
    const plan = effectivePlan(user.plan, user.planExpiresAt, user.stripeSubscriptionId, user.subscriptionStatus)
    if (plan === 'free') return reply({ error: 'upgrade' }, 403)
    const key = process.env.TAXFLOW_SHARED_SECRET
    const endpoint = new URL('/api/v1/mchat/workspace', process.env.TAXFLOW_URL)
    if (!key || key.length < 32 || (endpoint.protocol !== 'https:' &&
      !(endpoint.protocol === 'http:' && endpoint.hostname === '127.0.0.1'))) {
      return reply({ error: 'unavailable' }, 503)
    }
    // Reserve an opaque subject before the remote call. Retries reuse it.
    const link = action === 'connect'
      ? await prisma.taxFlowConnection.upsert({ where: { userId }, create: { userId }, update: {} })
      : await prisma.taxFlowConnection.findUnique({ where: { userId } })
    if (!link || (action !== 'connect' && !link.connectedAt)) return reply({ connected: false })
    const body = JSON.stringify({
      issuer: 'mchat', audience: 'taxflow.workspace.v1', subject: link.id,
      action: link.workspaceId ? 'read' : 'connect', issued: Math.floor(Date.now() / 1000),
    })
    const response = await fetch(endpoint, {
      method: 'POST', body, redirect: 'error', cache: 'no-store', signal: AbortSignal.timeout(6000),
      headers: {
        'Content-Type': 'application/json',
        'X-MChat-Signature': createHmac('sha256', key).update(body).digest('hex'),
      },
    })
    if (!response.ok) return reply({ error: 'unavailable' }, 503)
    const data = workspace.parse(await response.json())
    if (link.id !== data.subject || (link.workspaceId && link.workspaceId !== data.workspace) ||
      (link.taxflowUserId && link.taxflowUserId !== data.owner)) return reply({ error: 'conflict' }, 409)
    if (action === 'connect' && !link.connectedAt) {
      const saved = await prisma.taxFlowConnection.updateMany({
        where: { id: link.id, updatedAt: link.updatedAt },
        data: { workspaceId: data.workspace, taxflowUserId: data.owner, connectedAt: new Date() },
      })
      if (!saved.count) return reply({ error: 'retry' }, 409)
    }
    if (!syncAvailable()) return reply({ connected: true, documents: data.documents })
    if (action === 'enable') {
      const result = await prisma.taxFlowConnection.updateMany({
        where: { id: link.id, connectedAt: { not: null }, updatedAt: link.updatedAt },
        data: { syncEnabled: true },
      })
      if (!result.count) return reply({ error: 'retry' }, 409)
    }
    if (action === 'retry' || action === 'enable') {
      await flushTaxSync(userId, true)
      return reply({ ok: true })
    }
    const pending = await prisma.taxSyncOutbox.count({ where: { connectionId: link.id, pending: true } })
    const held = await prisma.taxSyncOutbox.count({
      where: { connectionId: link.id, pending: true, attempts: { gte: MAX_SYNC_ATTEMPTS } },
    })
    return reply({ connected: true, documents: data.documents, pending, held,
      syncing: link.syncEnabled,
      review: data.review, excluded: data.excluded })

  } catch {
    return reply({ error: 'unavailable' }, 503)
  }
}

export function GET() { return handle('read') }

function change(req: Request, action: Change) {
  if (!process.env.NEXTAUTH_URL || req.headers.get('origin') !== new URL(process.env.NEXTAUTH_URL).origin ||
    req.headers.get('X-MChat-Action') !== action) return reply({ error: 'forbidden' }, 403)
  return handle(action)
}

export function POST(req: Request) {
  const action = req.headers.get('X-MChat-Action')
  if (action === 'enable' || action === 'pause' || action === 'retry') return change(req, action)
  return change(req, 'connect')
}
export function DELETE(req: Request) { return change(req, 'disconnect') }
