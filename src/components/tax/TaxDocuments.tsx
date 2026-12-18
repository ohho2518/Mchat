'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { Button } from '@/components/ui/Button'

type Field = { id: string; name: string; raw: string | null; value: string | null; state: string }
type Doc = {
  id: string; name: string | null; mime: string; size: number; state: string; created: string | null
  extraction?: { job: string; fields: Field[] } | null
}
type View = 'loading' | 'ready' | 'error' | 'hidden'
type Quota = { used: number; limit: number | null; credits: number; cost: number }

const MAX_BYTES = 20 * 1024 * 1024
const OCR_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp'])
const LABELS: Record<string, string> = {
  doc_type: 'ประเภทเอกสาร', issuer_name: 'ผู้ออกเอกสาร', issuer_tax_id: 'เลขผู้เสียภาษี 13 หลัก',
  document_date: 'วันที่ (ค.ศ. YYYY-MM-DD)', gross_amount: 'ยอดก่อนหักภาษี',
  withholding_amount: 'ภาษีหัก ณ ที่จ่าย', net_amount: 'ยอดสุทธิ',
}
const ORDER = Object.keys(LABELS)
const OCR_ERRORS: Record<number, string> = {
  403: 'ใช้ OCR เอกสารภาษีครบโควต้าเดือนนี้ และเครดิตไม่พอ ซื้อเครดิตเพิ่มได้ที่หน้าแพ็กเกจ',
  409: 'กำลังอ่านเอกสารนี้อยู่ กรุณารอสักครู่',
  415: 'OCR รองรับเฉพาะรูป JPG, PNG และ WEBP',
  422: 'อ่านเอกสารไม่ได้ ไม่หักโควต้า ลองถ่ายรูปใหม่ให้ชัดขึ้น',
  429: 'ส่งเร็วเกินไป กรุณารอสักครู่',
  502: 'บริการ OCR ขัดข้อง ไม่หักโควต้า กรุณาลองใหม่',
}
const ACCEPT = 'application/pdf,image/jpeg,image/png,image/webp,image/heic,.heic'

const UPLOAD_ERRORS: Record<number, string> = {
  401: 'ลิงก์อัปโหลดหมดอายุ กรุณาลองใหม่',
  403: 'ไม่มีสิทธิ์อัปโหลดในพื้นที่นี้',
  409: 'อัปโหลดซ้ำด้วยลิงก์เดิม กรุณาลองใหม่',
  413: 'ไฟล์ใหญ่เกิน 20 MB',
  415: 'รองรับเฉพาะ PDF, JPG, PNG, WEBP และ HEIC',
  422: 'ไฟล์ว่างเปล่า',
}

function action(name: 'upload' | 'read' | 'ocr' | 'confirm', body?: object) {
  return fetch('/api/taxflow/documents', {
    method: 'POST', cache: 'no-store',
    headers: { 'X-MChat-Action': name, ...(body ? { 'Content-Type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  })
}

const sizeText = (n: number) => n >= 1024 * 1024 ? (n / 1024 / 1024).toFixed(1) + ' MB' : Math.max(1, Math.round(n / 1024)) + ' KB'

export function TaxDocuments({ onChange }: { onChange?: () => void }) {
  const [view, setView] = useState<View>('loading')
  const [docs, setDocs] = useState<Doc[]>([])
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState<string | null>(null)
  const [quota, setQuota] = useState<Quota | null>(null)
  const input = useRef<HTMLInputElement>(null)

  const load = useCallback((signal?: AbortSignal) => {
    return fetch('/api/taxflow/documents', { cache: 'no-store', signal }).then(async (res) => {
      if (res.status === 404) return setView('hidden')
      if (!res.ok) throw new Error()
      const data = await res.json()
      if (signal?.aborted) return
      setDocs(data.documents)
      setView('ready')
    }).catch(() => {
      if (!signal?.aborted) setView('error')
    })
  }, [])

  // Display only: the server charges and decides. A failed fetch just hides the line.
  const loadQuota = useCallback((signal?: AbortSignal) => {
    return fetch('/api/user/quota', { cache: 'no-store', signal }).then(async (res) => {
      if (!res.ok) return
      const q = await res.json()
      if (!signal?.aborted && typeof q.taxOcrCount === 'number') {
        setQuota({ used: q.taxOcrCount, limit: q.taxOcrLimit, credits: q.ocrCredits, cost: q.taxOcrCreditCost })
      }
    }).catch(() => {})
  }, [])

  useEffect(() => {
    const controller = new AbortController()
    void load(controller.signal)
    void loadQuota(controller.signal)
    return () => controller.abort()
  }, [load, loadQuota])

  async function upload(file: File) {
    setMessage(null)
    if (file.size > MAX_BYTES) return setMessage(UPLOAD_ERRORS[413])
    if (file.size === 0) return setMessage(UPLOAD_ERRORS[422])
    setBusy(true)
    try {
      const ticketRes = await action('upload')
      if (!ticketRes.ok) throw new Error()
      const ticket = await ticketRes.json()
      // Direct to TaxFlow: the file does not pass through MChat's server.
      const res = await fetch(ticket.url, {
        method: 'PUT', body: file, credentials: 'omit', cache: 'no-store',
        headers: {
          'Content-Type': 'application/octet-stream',
          'X-MChat-Ticket': ticket.ticket,
          'X-File-Name': encodeURIComponent(file.name),
        },
      })
      if (!res.ok) return setMessage(UPLOAD_ERRORS[res.status] ?? 'อัปโหลดไม่สำเร็จ กรุณาลองใหม่')
      const data = await res.json()
      setMessage(data.result === 'duplicate' ? 'ไฟล์นี้มีอยู่ในพื้นที่แล้ว ไม่ได้เพิ่มซ้ำ' : 'อัปโหลดแล้ว')
      await load()
      onChange?.()
    } catch {
      setMessage('อัปโหลดไม่สำเร็จ กรุณาลองใหม่')
    } finally {
      setBusy(false)
      if (input.current) input.current.value = ''
    }
  }

  async function open(id: string) {
    // Open synchronously so the popup is not blocked, then point it at the short link.
    const tab = window.open('', '_blank')
    try {
      const res = await action('read', { id })
      if (!res.ok) throw new Error()
      const { url } = await res.json()
      if (!tab) return setMessage('เบราว์เซอร์บล็อกหน้าต่างใหม่')
      tab.opener = null
      tab.location.href = url
    } catch {
      tab?.close()
      setMessage('เปิดเอกสารไม่ได้ กรุณาลองใหม่')
    }
  }

  async function ocr(id: string) {
    setMessage(null)
    setBusy(true)
    try {
      const res = await action('ocr', { id })
      if (res.status === 202) setMessage('อ่านแล้ว แต่ยังส่งเข้า TaxFlow ไม่ได้ กดอ่านอีกครั้งได้โดยไม่หักโควต้าเพิ่ม')
      else if (!res.ok) setMessage(OCR_ERRORS[res.status] ?? 'อ่านเอกสารไม่สำเร็จ กรุณาลองใหม่')
      else setMessage('อ่านแล้ว ตรวจและยืนยันค่าด้านล่างก่อนนำไปใช้')
      await Promise.all([load(), loadQuota()])
    } catch {
      setMessage('อ่านเอกสารไม่สำเร็จ กรุณาลองใหม่')
    } finally {
      setBusy(false)
    }
  }

  async function confirm(doc: string, field: Field, value: string) {
    setMessage(null)
    const res = await action('confirm', { id: doc, field: field.id, name: field.name, value }).catch(() => null)
    if (!res?.ok) return setMessage(res?.status === 400 ? `รูปแบบ${LABELS[field.name] ?? ''}ไม่ถูกต้อง` : 'บันทึกไม่สำเร็จ กรุณาลองใหม่')
    await load()
    onChange?.()
  }

  if (view === 'hidden') return null
  return (
    <section aria-live="polite" className="space-y-3 rounded-2xl border border-gray-100 bg-white p-5 text-sm text-gray-700 shadow-sm">
      <h2 className="font-semibold">เอกสารหลักฐาน</h2>
      <p className="text-gray-500">เก็บแบบส่วนตัวในพื้นที่ภาษีของคุณ ลิงก์เปิดดูมีอายุ 1 นาที อ่านด้วย OCR ได้เฉพาะรูป ค่าที่อ่านต้องยืนยันก่อนใช้</p>
      {view === 'loading' && <p>กำลังโหลดเอกสาร…</p>}
      {view === 'error' && <>
        <p>โหลดรายการเอกสารไม่ได้</p>
        <Button variant="secondary" onClick={() => { setView('loading'); void load() }}>ลองอีกครั้ง</Button>
      </>}
      {view === 'ready' && <>
        <input ref={input} type="file" accept={ACCEPT} className="hidden" aria-label="เลือกไฟล์เอกสาร"
          onChange={(e) => { const f = e.target.files?.[0]; if (f) void upload(f) }} />
        <Button disabled={busy} onClick={() => input.current?.click()}>
          {busy ? 'กำลังอัปโหลด…' : 'แนบเอกสาร (PDF หรือรูป ไม่เกิน 20 MB)'}
        </Button>
        {quota && quota.limit !== null && (
          <p className="text-xs text-gray-500">
            OCR เอกสารภาษีเดือนนี้ {quota.used} / {quota.limit} ครั้ง
            {quota.used >= quota.limit && ` · ครบแล้ว ใช้เครดิต ${quota.cost} ครั้งต่อเอกสาร (เหลือ ${quota.credits})`}
          </p>
        )}
        {message && <p className="text-gray-800">{message}</p>}
        {docs.length === 0 ? <p className="text-gray-500">ยังไม่มีเอกสาร</p> : (
          <ul className="divide-y divide-gray-100">
            {docs.map((d) => (
              <li key={d.id} className="space-y-2 py-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="min-w-0 truncate">{d.name ?? 'เอกสาร'} · {sizeText(d.size)}</span>
                  <Button variant="ghost" onClick={() => void open(d.id)}>เปิดดู</Button>
                </div>
                {!d.extraction && OCR_TYPES.has(d.mime) && (
                  <Button variant="secondary" size="sm" disabled={busy} onClick={() => void ocr(d.id)}>
                    {quota && quota.limit !== null && quota.used >= quota.limit
                      ? `อ่านด้วย OCR (ใช้เครดิต ${quota.cost} ครั้ง)`
                      : 'อ่านด้วย OCR (ใช้โควต้าเอกสารภาษี 1 ครั้ง)'}
                  </Button>
                )}
                {d.extraction && <>
                  <p className={d.state === 'verified' ? 'text-green-700' : 'text-amber-800'}>
                    {d.state === 'verified' ? 'ตรวจครบแล้ว' : 'รอตรวจค่าที่อ่านได้ ยังไม่ถูกนำไปคำนวณภาษี'}
                  </p>
                  {[...d.extraction.fields].sort((a, b) => ORDER.indexOf(a.name) - ORDER.indexOf(b.name)).map((f) => (
                    <FieldRow key={`${f.id}:${f.value ?? ''}`} field={f} onConfirm={(v) => confirm(d.id, f, v)} />
                  ))}
                </>}
              </li>
            ))}
          </ul>
        )}
      </>}
    </section>
  )
}

function FieldRow({ field, onConfirm }: { field: Field; onConfirm: (value: string) => Promise<void> }) {
  const [value, setValue] = useState(field.value ?? field.raw ?? '')
  const [saving, setSaving] = useState(false)
  const done = field.state === 'user_confirmed'
  return (
    <form className="flex items-end gap-2" onSubmit={async (e) => {
      e.preventDefault()
      setSaving(true)
      try { await onConfirm(value.trim()) } finally { setSaving(false) }
    }}>
      <label className="min-w-0 flex-1 text-xs text-gray-500">
        {LABELS[field.name] ?? field.name}{field.raw === null && ' (อ่านไม่พบ)'}
        <input value={value} maxLength={200} onChange={(e) => setValue(e.target.value)}
          className="mt-1 block w-full rounded-lg border border-gray-200 px-2 py-1 text-sm text-gray-900" />
      </label>
      <Button type="submit" size="sm" variant={done ? 'ghost' : 'primary'} disabled={saving || !value.trim()}>
        {done ? 'ยืนยันแล้ว' : 'ยืนยัน'}
      </Button>
    </form>
  )
}
