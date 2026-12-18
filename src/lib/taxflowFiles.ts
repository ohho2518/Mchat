import { createHmac } from 'node:crypto'
import { prisma } from '@/lib/db/prisma'
import { effectivePlan, type Plan } from '@/lib/features'
import { inPilot } from '@/lib/taxPilot'

// TF2.1 · Browser uploads straight to TaxFlow with a short ticket signed here.
// The ticket names the document id, so TaxFlow accepts it once only.
export const TICKET_SECONDS = 60
export const MAX_DOCUMENT_BYTES = 20 * 1024 * 1024

export const documentsAvailable = () =>
  process.env.TAXFLOW_ENABLED === 'true' && process.env.TAXFLOW_DOCUMENTS_ENABLED === 'true'

function secret() {
  const key = process.env.TAXFLOW_SHARED_SECRET
  if (!key || key.length < 32) throw new Error('configuration')
  return key
}

// HTTPS only, except a loopback address for local staging.
function checked(base: string | undefined, path: string) {
  const url = new URL(path, base)
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && url.hostname === '127.0.0.1')) {
    throw new Error('configuration')
  }
  return url
}

export const serverUrl = (path: string) => checked(process.env.TAXFLOW_URL, path)
// The address the browser uses. It must also be allowed in connect-src (next.config.ts).
export const publicUrl = (path: string) =>
  checked(process.env.TAXFLOW_PUBLIC_URL || process.env.TAXFLOW_URL, path)

export type Linked = { subject: string; workspace: string; plan: Plan }

// Session user → pilot cohort → paid plan → completed link. Never trust a workspace id from the browser.
export async function linkedWorkspace(userId: string): Promise<Linked | 'pilot' | 'upgrade' | 'unlinked'> {
  if (!(await inPilot(userId))) return 'pilot'
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: {
      plan: true, planExpiresAt: true, stripeSubscriptionId: true, subscriptionStatus: true,
      taxFlowConnection: { select: { id: true, workspaceId: true, connectedAt: true } },
    },
  })
  if (!user) return 'unlinked'
  const plan = effectivePlan(user.plan, user.planExpiresAt, user.stripeSubscriptionId, user.subscriptionStatus) as Plan
  if (plan === 'free') return 'upgrade'
  const link = user.taxFlowConnection
  if (!link?.connectedAt || !link.workspaceId) return 'unlinked'
  return { subject: link.id, workspace: link.workspaceId, plan }
}

type Audience = 'taxflow.upload.v1' | 'taxflow.read.v1'

// base64url(JSON) + "." + hex HMAC of that text. Opaque to the browser, short lived.
export function fileToken(audience: Audience, linked: Linked, document: string) {
  const payload = Buffer.from(JSON.stringify({
    issuer: 'mchat', audience, subject: linked.subject, workspace: linked.workspace,
    document, issued: Math.floor(Date.now() / 1000),
  })).toString('base64url')
  return payload + '.' + createHmac('sha256', secret()).update(payload).digest('hex')
}

export function signedBody(data: object) {
  const body = JSON.stringify(data)
  return { body, signature: createHmac('sha256', secret()).update(body).digest('hex') }
}

// Server-to-server JSON call to TaxFlow, signed like /entry (30 second freshness there).
export function taxflowPost(path: string, data: object) {
  const { body, signature } = signedBody({ issuer: 'mchat', issued: Math.floor(Date.now() / 1000), ...data })
  return fetch(serverUrl(path), {
    method: 'POST', body, redirect: 'error', cache: 'no-store', signal: AbortSignal.timeout(8000),
    headers: { 'Content-Type': 'application/json', 'X-MChat-Signature': signature },
  })
}
