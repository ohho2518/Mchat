'use client'

import { Fragment, useCallback, useEffect, useState } from 'react'

// TF4 · Admin: who is in the tax pilot, and what OCR costs per successful item.

type Member = {
  userId: string; email: string; name: string; plan: 'free' | 'pro' | 'max'
  addedAt: string; removedAt: string | null
}
type Ocr = {
  month: string; jobs: number; done: number; failed: number; success: number
  inputTokens: number; outputTokens: number; costUsd: number; costPerSuccessUsd: number | null
  unpricedJobs: number
  unpricedModels: { model: string; jobs: number }[]
  unpricedModelNames: number
  unpricedTruncatedJobs: number
  assumedJobs: number
  byModel: ModelRow[]
}
type ModelRow = { model: string | null; jobs: number; success: number; costUsd: number; costPerSuccessUsd: number | null }
type Data = { pilotOnly: boolean; members: Member[]; ocr: Ocr }

const ERRORS: Record<string, string> = {
  'not-found': 'ไม่พบผู้ใช้อีเมลนี้',
  invalid: 'อีเมลไม่ถูกต้อง',
  forbidden: 'ไม่มีสิทธิ์',
}

function thaiMonth() {
  const d = new Date(Date.now() + 7 * 3600_000)
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`
}

const usd = (n: number | null) => (n === null ? '—' : `$${n.toFixed(4)}`)

/**
 * Cost rows per model (the job's last model). Names come from providers, so they are shown as
 * text only, never used as object keys: "__proto__" or "constructor" print as themselves.
 */
export function ModelRows({ rows }: { rows: ModelRow[] }) {
  return rows.map((m, i) => (
    <Fragment key={i}>
      <dt className="truncate pl-2 text-gray-500">{m.model === null ? 'ไม่มีผู้ให้บริการตอบ' : m.model} ({m.success}/{m.jobs})</dt>
      <dd className="text-right text-gray-500">{usd(m.costUsd)} · ต่อรายการ {usd(m.costPerSuccessUsd)}</dd>
    </Fragment>
  ))
}

/** Model names that had no price this month, with how many jobs met each (top 20 of the month). */
export function UnpricedNote({ jobs, models, names = models.length, truncatedJobs = 0 }: {
  jobs: number; models: { model: string; jobs: number }[]; names?: number; truncatedJobs?: number
}) {
  if (jobs <= 0) return null
  return (
    <div className="text-xs text-amber-700">
      <p>ต้นทุนยังไม่ครบ: {jobs} งานใช้รุ่นที่ยังไม่มีราคาใน src/lib/ocr/prices.ts (ยอดด้านบนต่ำกว่าจริง)</p>
      {models.length > 0 && (
        <ul className="list-disc pl-5">
          {models.map((m, i) => <li key={i}><span className="font-mono">{m.model}</span> · {m.jobs} งาน</li>)}
        </ul>
      )}
      {names > models.length && <p>แสดง {models.length} จาก {names} ชื่อที่พบในเดือนนี้ (เรียงตามจำนวนงาน)</p>}
      {truncatedJobs > 0 && <p>{truncatedJobs} งานพบชื่อรุ่นเกิน 20 ชื่อ เก็บไว้เพียง 20 ชื่อแรก</p>}
    </div>
  )
}

export function TaxPilotAdmin() {
  const [month, setMonth] = useState(thaiMonth)
  const [data, setData] = useState<Data | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [email, setEmail] = useState('')
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState<string | null>(null)

  // State is set only in callbacks; callers mark loading before they ask again.
  const load = useCallback((signal?: AbortSignal) => {
    return fetch(`/api/admin/taxflow?month=${month}`, { cache: 'no-store', signal })
      .then(async (res) => {
        if (!res.ok) throw new Error()
        setData(await res.json())
        setError(null)
      })
      .catch(() => { if (!signal?.aborted) setError('โหลดข้อมูลนำร่องไม่ได้') })
      .finally(() => { if (!signal?.aborted) setLoading(false) })
  }, [month])

  useEffect(() => {
    const c = new AbortController()
    void load(c.signal)
    return () => c.abort()
  }, [load])

  async function change(body: object) {
    setBusy(true)
    setNotice(null)
    try {
      const res = await fetch('/api/admin/taxflow', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
      })
      const out = await res.json().catch(() => ({}))
      if (!res.ok) { setNotice(ERRORS[out.error] ?? 'บันทึกไม่ได้ ลองอีกครั้ง'); return }
      setEmail('')
      await load()
    } catch {
      setNotice('บันทึกไม่ได้ ลองอีกครั้ง')
    } finally {
      setBusy(false)
    }
  }

  const active = data?.members.filter((m) => !m.removedAt) ?? []
  const removed = data?.members.filter((m) => m.removedAt) ?? []

  return (
    <section>
      <h2 className="text-sm font-semibold text-gray-600 mb-3">โมดูลภาษี · กลุ่มนำร่อง</h2>
      <div className="space-y-3 rounded-xl border border-gray-200 bg-white p-4 text-sm">
        {loading && <p className="text-xs text-gray-500">กำลังโหลด…</p>}
        {error && (
          <div className="flex items-center justify-between gap-2">
            <p className="text-red-600">{error}</p>
            <button onClick={() => { setLoading(true); void load() }} className="text-xs text-blue-600">ลองอีกครั้ง</button>
          </div>
        )}
        {data && <>
          <p className="text-xs text-gray-500">
            {data.pilotOnly
              ? 'เปิดเฉพาะกลุ่มนำร่อง ผู้ใช้ต้องอยู่ในรายชื่อและมีแผน PRO หรือ MAX'
              : 'ปิดการจำกัดกลุ่มนำร่องแล้ว (TAXFLOW_PILOT_ONLY=false) ทุกคนที่มีแผน PRO หรือ MAX ใช้ได้'}
          </p>
          <form
            className="flex gap-2"
            onSubmit={(e) => { e.preventDefault(); if (email.trim()) void change({ action: 'add', email: email.trim() }) }}
          >
            <input
              type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="อีเมลผู้ใช้"
              aria-label="อีเมลผู้ใช้ที่จะเพิ่มเข้ากลุ่มนำร่อง"
              className="min-w-0 flex-1 rounded-lg border border-gray-200 px-3 py-1.5 text-sm"
            />
            <button disabled={busy || !email.trim()} className="rounded-lg bg-blue-600 px-3 py-1.5 text-xs text-white disabled:opacity-40">
              เพิ่ม
            </button>
          </form>
          {notice && <p className="text-xs text-red-600">{notice}</p>}
          {active.length === 0 ? (
            <p className="py-2 text-center text-xs text-gray-400">ยังไม่มีผู้ใช้ในกลุ่มนำร่อง</p>
          ) : (
            <ul className="divide-y divide-gray-100">
              {active.map((m) => (
                <li key={m.userId} className="flex items-center justify-between gap-2 py-2">
                  <div className="min-w-0">
                    <p className="truncate text-gray-800">{m.name} · {m.email}</p>
                    <p className="text-xs text-gray-500">
                      แผน {m.plan.toUpperCase()}{m.plan === 'free' && ' (ยังใช้ไม่ได้จนกว่าจะอัปเกรด)'}
                      {' · '}เพิ่มเมื่อ {new Date(m.addedAt).toLocaleDateString('th-TH')}
                    </p>
                  </div>
                  <button
                    disabled={busy} onClick={() => void change({ action: 'remove', userId: m.userId })}
                    className="shrink-0 rounded-lg border border-red-200 px-2 py-1 text-xs text-red-600 disabled:opacity-40"
                  >
                    ถอดออก
                  </button>
                </li>
              ))}
            </ul>
          )}
          {removed.length > 0 && (
            <p className="text-xs text-gray-400">ถอดออกแล้ว {removed.length} คน (เก็บประวัติไว้)</p>
          )}

          <div className="space-y-1 border-t border-gray-100 pt-3">
            <div className="flex items-center justify-between gap-2">
              <p className="font-medium text-gray-700">ต้นทุน OCR เอกสารภาษี</p>
              <input
                type="month" value={month} onChange={(e) => { if (e.target.value) { setLoading(true); setMonth(e.target.value) } }}
                aria-label="เดือน" className="rounded-lg border border-gray-200 px-2 py-1 text-xs"
              />
            </div>
            {data.ocr.jobs === 0 ? (
              <p className="py-1 text-xs text-gray-400">เดือนนี้ยังไม่มีงาน OCR</p>
            ) : (
              <dl className="grid grid-cols-2 gap-x-3 gap-y-1 text-xs text-gray-600">
                <dt>งานทั้งหมด</dt><dd className="text-right">{data.ocr.jobs}</dd>
                <dt>สำเร็จและส่งถึง TaxFlow</dt><dd className="text-right">{data.ocr.success}</dd>
                <dt>ล้มเหลว (คืนโควต้าแล้ว)</dt><dd className="text-right">{data.ocr.failed}</dd>
                <dt>Token เข้า / ออก</dt>
                <dd className="text-right">{data.ocr.inputTokens.toLocaleString()} / {data.ocr.outputTokens.toLocaleString()}</dd>
                <dt>ต้นทุนรวม</dt><dd className="text-right">{usd(data.ocr.costUsd)}</dd>
                <dt className="font-medium text-gray-800">ต้นทุนต่อรายการสำเร็จ</dt>
                <dd className="text-right font-medium text-gray-800">
                  {data.ocr.success === 0 ? '—' : usd(data.ocr.costPerSuccessUsd)}
                </dd>
                {(data.ocr.byModel.length > 1 || data.ocr.unpricedJobs > 0) && <ModelRows rows={data.ocr.byModel} />}
              </dl>
            )}
            {data?.ocr && <UnpricedNote jobs={data.ocr.unpricedJobs} models={data.ocr.unpricedModels}
              names={data.ocr.unpricedModelNames} truncatedJobs={data.ocr.unpricedTruncatedJobs} />}
            {data?.ocr && data.ocr.assumedJobs > 0 && (
              <p className="text-xs text-gray-500">
                ราคาประมาณการ: {data.ocr.assumedJobs} งานมีคำตอบที่ผู้ให้บริการไม่ระบุชื่อรุ่น จึงคิดตามรุ่นที่ขอ
              </p>
            )}
            <p className="text-[11px] text-gray-400">
              รวมต้นทุนของงานที่ล้มเหลวด้วย · คิดราคาตามรุ่นที่ตอบแต่ละครั้ง (src/lib/ocr/prices.ts) ·
              แถวรายรุ่นจัดตามรุ่นสุดท้ายของงาน ต้นทุนจาก fallback หรือ retry รวมอยู่ในแถวนั้น
            </p>
          </div>
        </>}
      </div>
    </section>
  )
}
