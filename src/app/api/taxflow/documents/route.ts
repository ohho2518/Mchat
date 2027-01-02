import { randomUUID } from 'node:crypto'
import { getServerSession } from 'next-auth'
import { NextResponse } from 'next/server'
import { z } from 'zod'
import { authOptions } from '@/lib/auth'
import { prisma } from '@/lib/db/prisma'
import { checkRateLimit } from '@/lib/ratelimit'
import { FIELD_NAMES, FIELD_RULES, OCR_IMAGE_TYPES, OcrError, readTaxDocument } from '@/lib/taxOcr'
import { Busy, claimJob, failJob, finishJob, markDelivered, QuotaExceeded, type Job } from '@/lib/taxOcrJob'
import {
  documentsAvailable, fileToken, linkedWorkspace, MAX_DOCUMENT_BYTES, publicUrl, serverUrl,
  signedBody, TICKET_SECONDS, type Linked,
} from '@/lib/taxflowFiles'

const listed = z.object({
  documents: z.array(z.object({
    id: z.string().uuid(),
    name: z.string().nullable(),
    extraction: z.object({
      job: z.string().uuid(),
      fields: z.array(z.object({
        id: z.string().uuid(), name: z.string(), raw: z.string().nullable(),
        value: z.string().nullable(), state: z.string(),
      })).max(20),
    }).nullable().optional(),
    mime: z.string(),
    size: z.number().int().nonnegative(),
    state: z.string(),
    created: z.string().nullable(),
  })).max(100),
})
const readRequest = z.object({ id: z.string().uuid() })
const confirmRequest = z.object({
  id: z.string().uuid(), field: z.string().uuid(),
  name: z.enum(FIELD_NAMES), value: z.string().trim().min(1).max(200),
})
type Action = 'upload' | 'read' | 'ocr' | 'confirm'
const ACTIONS: Action[] = ['upload', 'read', 'ocr', 'confirm']

function reply(data: object, status = 200) {
  return NextResponse.json(data, { status, headers: { 'Cache-Control': 'private, no-store' } })
}

async function linked() {
  const session = await getServerSession(authOptions)
  const userId = session?.user?.id
  if (!userId) return reply({ error: 'unauthorized' }, 401)
  if (!documentsAvailable()) return reply({ error: 'disabled' }, 404)
  const link = await linkedWorkspace(userId)
  if (link === 'pilot') return reply({ error: 'pilot' }, 403)
  if (link === 'upgrade') return reply({ error: 'upgrade' }, 403)
  if (link === 'unlinked') return reply({ error: 'unlinked' }, 409)
  return { ...link, userId }
}

const now = () => Math.floor(Date.now() / 1000)

// Server-to-server JSON call, signed like /entry. Returns the raw response.
function signedPost(path: string, data: object) {
  const { body, signature } = signedBody({ issuer: 'mchat', issued: now(), ...data })
  return fetch(serverUrl(path), {
    method: 'POST', body, redirect: 'error', cache: 'no-store', signal: AbortSignal.timeout(8000),
    headers: { 'Content-Type': 'application/json', 'X-MChat-Signature': signature },
  })
}

// TaxFlow keeps the run id = job id, so a repeated delivery is a no-op there.
async function deliver(link: Linked, documentId: string, job: Job) {
  // Failure leaves the job done but undelivered: the next "ocr" request resends, free.
  const res = await signedPost(`/api/v1/mchat/documents/${documentId}/extraction`, {
    audience: 'taxflow.extraction.v1', subject: link.subject, workspace: link.workspace,
    document: documentId, job: job.id, engine: job.model ?? 'gpt-4o-mini', fields: job.fields,
  }).catch(() => null)
  if (!res?.ok) return false
  await markDelivered(job.id)
  return true
}

async function runOcr(link: Linked & { userId: string }, documentId: string) {
  if (!(await checkRateLimit(`taxocr:${link.userId}`, 10, 60_000))) return reply({ error: 'slow-down' }, 429)
  const before = await prisma.taxOcrJob.findUnique({
    where: { userId_documentId: { userId: link.userId, documentId } },
  })
  if (before?.status === 'done') {
    // Finished before: no new charge, no new provider call. Finish a missed delivery.
    const delivered = before.delivered || await deliver(link, documentId, before)
    return reply({ job: before.id, status: 'done', delivered }, delivered ? 200 : 202)
  }
  // Fetch the file before charging. Unsupported or foreign documents cost nothing.
  const file = await fetch(serverUrl('/api/v1/mchat/documents/' + documentId + '?token=' +
    encodeURIComponent(fileToken('taxflow.read.v1', link, documentId))), {
    redirect: 'error', cache: 'no-store', signal: AbortSignal.timeout(15_000),
  })
  if (file.status === 403) return reply({ error: 'forbidden' }, 403)
  if (!file.ok) return reply({ error: 'not-found' }, 404)
  const mime = (file.headers.get('content-type') ?? '').split(';')[0]
  if (!OCR_IMAGE_TYPES.has(mime)) return reply({ error: 'unsupported' }, 415)
  const image = Buffer.from(await file.arrayBuffer())
  const claimed = await claimJob(link.userId, documentId, link.plan)
  let job = claimed.job
  if (!claimed.fresh) return reply({ job: job.id, status: 'done', delivered: job.delivered }, 200)
  let read
  try {
    read = await readTaxDocument(image, mime)
  } catch (e) {
    await failJob(job, e instanceof OcrError ? e.usage : undefined, e instanceof OcrError ? e.model : null)   // refunds the charge exactly once
    const kind = e instanceof OcrError ? e.kind : 'provider'
    return reply({ error: kind === 'unreadable' ? 'unreadable' : 'ocr-unavailable' }, kind === 'unreadable' ? 422 : 502)
  }
  job = await finishJob(job, read.fields, read.usage, read.model)
  const delivered = await deliver(link, documentId, job)
  return reply({ job: job.id, status: 'done', delivered }, delivered ? 200 : 202)
}

export async function GET() {
  try {
    const link = await linked()
    if (link instanceof NextResponse) return link
    const { body, signature } = signedBody({
      issuer: 'mchat', audience: 'taxflow.documents.v1', subject: link.subject,
      workspace: link.workspace, issued: Math.floor(Date.now() / 1000),
    })
    const res = await fetch(serverUrl('/api/v1/mchat/documents/list'), {
      method: 'POST', body, redirect: 'error', cache: 'no-store', signal: AbortSignal.timeout(6000),
      headers: { 'Content-Type': 'application/json', 'X-MChat-Signature': signature },
    })
    if (res.status === 403) return reply({ error: 'forbidden' }, 403)
    if (!res.ok) return reply({ error: 'unavailable' }, 503)
    return reply(listed.parse(await res.json()))
  } catch {
    return reply({ error: 'unavailable' }, 503)
  }
}

// upload → one-time ticket · read → 60 s link · ocr → charge once, read, send for review · confirm → one field
export async function POST(req: Request) {
  try {
    const action = req.headers.get('X-MChat-Action')
    if (!process.env.NEXTAUTH_URL || req.headers.get('origin') !== new URL(process.env.NEXTAUTH_URL).origin ||
      !ACTIONS.includes(action as Action)) return reply({ error: 'forbidden' }, 403)
    const link = await linked()
    if (link instanceof NextResponse) return link
    if (action === 'upload') {
      const id = randomUUID()
      return reply({
        id, url: publicUrl('/api/v1/mchat/documents/' + id).toString(),
        ticket: fileToken('taxflow.upload.v1', link, id),
        maxBytes: MAX_DOCUMENT_BYTES, expiresIn: TICKET_SECONDS,
      })
    }
    const json = await req.json().catch(() => null)
    if (action === 'confirm') {
      const c = confirmRequest.safeParse(json)
      if (!c.success) return reply({ error: 'invalid' }, 400)
      const value = c.data.name.endsWith('_amount') ? c.data.value.replace(/,/g, '') : c.data.value
      if (!FIELD_RULES[c.data.name](value)) return reply({ error: 'invalid' }, 400)
      const res = await signedPost(`/api/v1/mchat/documents/${c.data.id}/fields/${c.data.field}`, {
        audience: 'taxflow.field.v1', subject: link.subject, workspace: link.workspace,
        document: c.data.id, field: c.data.field, name: c.data.name, value,
      })
      if (res.status === 403 || res.status === 404 || res.status === 409) return reply({ error: 'not-found' }, res.status)
      if (!res.ok) return reply({ error: 'unavailable' }, 503)
      return reply(await res.json())
    }
    const parsed = readRequest.safeParse(json)
    if (!parsed.success) return reply({ error: 'invalid' }, 400)
    if (action === 'ocr') return await runOcr(link, parsed.data.id)
    // TaxFlow checks that the document belongs to this subject's workspace.
    const url = publicUrl('/api/v1/mchat/documents/' + parsed.data.id)
    url.searchParams.set('token', fileToken('taxflow.read.v1', link, parsed.data.id))
    return reply({ url: url.toString(), expiresIn: TICKET_SECONDS })
  } catch (e) {
    if (e instanceof QuotaExceeded) return reply({ error: 'quota', code: 'OCR_QUOTA_EXCEEDED' }, 403)
    if (e instanceof Busy) return reply({ error: 'busy' }, 409)
    return reply({ error: 'unavailable' }, 503)
  }
}
