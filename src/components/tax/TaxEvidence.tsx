'use client'

import { useCallback, useEffect, useState } from 'react'
import { Button } from '@/components/ui/Button'

type Source = {
  id: string; revision: number; date: string; kind: 'income' | 'expense'; cash: string; basis: string
  gross: string | null; withholding: string | null; documents: string[]
}
type Doc = {
  id: string; name: string | null; source: string | null; docType?: string | null
  gross?: string | null; withholding?: string | null; net?: string | null
}
type View = 'loading' | 'ready' | 'error' | 'hidden'

const REASONS: Record<string, string> = {
  'gross-minus-withholding-differs-from-cash': 'ยอดก่อนหักลบภาษีหัก ณ ที่จ่าย ไม่เท่ากับยอดเงินของรายการ',
  'net-differs-from-cash': 'ยอดสุทธิในหลักฐานไม่เท่ากับยอดเงินของรายการ',
  'certificate-without-gross': 'หนังสือรับรองยังไม่มียอดก่อนหักที่ยืนยันแล้ว',
  'document-used-by-another-source': 'เอกสารนี้จับคู่กับรายการอื่นอยู่แล้ว',
  'source-changed': 'รายการถูกแก้ไขระหว่างนี้ โหลดใหม่แล้วตรวจอีกครั้ง',
  'source-not-matchable': 'รายการนี้จับคู่หลักฐานไม่ได้',
}
const BASIS: Record<string, string> = {
  unknown: 'ยังไม่มีหลักฐาน', evidence_only: 'มีหลักฐาน ยังไม่ทราบยอดก่อนหัก',
  confirmed: 'ตรวจยอดตรงกันแล้ว', recheck: 'รายการเปลี่ยน ต้องตรวจหลักฐานใหม่',
}
function thisMonth() {
  const th = new Date(Date.now() + 7 * 3600 * 1000)
  return `${th.getUTCFullYear()}-${String(th.getUTCMonth() + 1).padStart(2, '0')}`
}
const baht = (v: string) => Number(v).toLocaleString('th-TH', { minimumFractionDigits: 2 })

export function TaxEvidence() {
  const [view, setView] = useState<View>('loading')
  const [sources, setSources] = useState<Source[]>([])
  const [docs, setDocs] = useState<Doc[]>([])
  const [message, setMessage] = useState<string | null>(null)
  const [period, setPeriod] = useState(thisMonth)
  const [truncated, setTruncated] = useState(false)

  const load = useCallback((signal?: AbortSignal) => {
    return fetch('/api/taxflow/evidence?month=' + encodeURIComponent(period), { cache: 'no-store', signal }).then(async (res) => {
      if (res.status === 404) return setView('hidden')
      if (!res.ok) throw new Error()
      const data = await res.json()
      if (signal?.aborted) return
      setSources(data.sources)
      setDocs(data.documents)
      setTruncated(data.truncated)
      setView('ready')
    }).catch(() => {
      if (!signal?.aborted) setView('error')
    })
  }, [period])

  useEffect(() => {
    const controller = new AbortController()
    void load(controller.signal)
    return () => controller.abort()
  }, [load])

  async function save(source: Source, documents: string[]) {
    setMessage(null)
    const res = await fetch('/api/taxflow/evidence', {
      method: 'POST', cache: 'no-store',
      headers: { 'X-MChat-Action': 'match', 'Content-Type': 'application/json' },
      body: JSON.stringify({ source: source.id, revision: source.revision, documents }),
    }).catch(() => null)
    const data = await res?.json().catch(() => null)
    if (!res?.ok) {
      setMessage(res?.status === 409 ? REASONS[data?.reason] ?? 'ข้อมูลไม่ตรงกัน กรุณาตรวจอีกครั้ง' : 'บันทึกไม่สำเร็จ กรุณาลองใหม่')
    } else {
      setMessage(data.basis === 'confirmed'
        ? `ตรวจแล้ว: เงินเข้า ${baht(data.cash)} · ก่อนหัก ${baht(data.gross)} · หัก ณ ที่จ่าย ${baht(data.withholding)}`
        : 'บันทึกการจับคู่แล้ว')
    }
    await load()
  }

  if (view === 'hidden') return null
  return (
    <section aria-live="polite" className="space-y-3 rounded-2xl border border-gray-100 bg-white p-5 text-sm text-gray-700 shadow-sm">
      <h2 className="font-semibold">จับคู่หลักฐานกับรายการ</h2>
      <p className="text-gray-500">ใช้เอกสารที่ตรวจครบแล้วเท่านั้น หนึ่งเอกสารใช้กับหนึ่งรายการ ไม่สร้างรายการเงินเพิ่ม</p>
      {view === 'loading' && <p>กำลังโหลดรายการ…</p>}
      {view === 'error' && <>
        <p>โหลดรายการไม่ได้</p>
        <Button variant="secondary" onClick={() => { setView('loading'); void load() }}>ลองอีกครั้ง</Button>
      </>}
      {view === 'ready' && <>
        <label className="block text-xs text-gray-500">เดือนของรายการ
          <input type="month" value={period} onChange={(e) => { if (e.target.value) setPeriod(e.target.value) }}
            className="mt-1 block rounded-lg border border-gray-200 px-2 py-1 text-sm text-gray-900" />
        </label>
        {message && <p className="text-gray-800">{message}</p>}
        {truncated && <p className="text-amber-800">แสดง 200 รายการล่าสุดของเดือน</p>}
        {sources.length === 0 ? <p className="text-gray-500">ยังไม่มีรายการรอตรวจในเดือนนี้</p> : (
          <ul className="divide-y divide-gray-100">
            {sources.map((s) => (
              <SourceRow key={`${s.id}:${s.revision}:${s.documents.join(',')}`} source={s}
                docs={docs.filter((d) => !d.source || d.source === s.id)} onSave={save} />
            ))}
          </ul>
        )}
      </>}
    </section>
  )
}

function SourceRow({ source, docs, onSave }: {
  source: Source; docs: Doc[]; onSave: (s: Source, ids: string[]) => Promise<void>
}) {
  const [picked, setPicked] = useState<string[]>(source.documents)
  const [saving, setSaving] = useState(false)
  const tone = source.basis === 'confirmed' ? 'text-green-700' : source.basis === 'recheck' ? 'text-red-600' : 'text-gray-500'
  return (
    <li className="space-y-2 py-3">
      <div className="flex justify-between gap-2">
        <span>{source.date} · {source.kind === 'income' ? 'รายรับ' : 'รายจ่าย'}</span>
        <strong className={source.kind === 'income' ? 'text-green-600' : 'text-red-600'}>{baht(source.cash)}</strong>
      </div>
      <p className={tone}>
        {BASIS[source.basis] ?? source.basis}
        {source.basis === 'confirmed' && source.gross && source.withholding &&
          ` · ก่อนหัก ${baht(source.gross)} · หัก ${baht(source.withholding)}`}
      </p>
      {docs.length === 0 ? <p className="text-gray-500">ยังไม่มีเอกสารที่ตรวจครบ</p> : docs.map((d) => (
        <label key={d.id} className="flex items-center gap-2">
          <input type="checkbox" checked={picked.includes(d.id)}
            onChange={(e) => setPicked(e.target.checked ? [...picked, d.id] : picked.filter((x) => x !== d.id))} />
          <span className="min-w-0 truncate">
            {d.name ?? 'เอกสาร'}{d.gross ? ` · ก่อนหัก ${baht(d.gross)}` : ''}{d.net ? ` · สุทธิ ${baht(d.net)}` : ''}
          </span>
        </label>
      ))}
      <Button size="sm" disabled={saving || picked.length > 5} onClick={async () => {
        setSaving(true)
        try { await onSave(source, picked) } finally { setSaving(false) }
      }}>บันทึกการจับคู่</Button>
    </li>
  )
}
