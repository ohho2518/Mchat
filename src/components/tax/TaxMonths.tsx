'use client'

import { useCallback, useEffect, useState } from 'react'
import { Button } from '@/components/ui/Button'

type Close = {
  year: number; month: number; version: number; hash: string; closedAt: string | null
  totals: Record<string, string>; counts: Record<string, number>; current?: 'same' | 'changed'
}
type View = 'loading' | 'ready' | 'error' | 'hidden'

const baht = (v: string | undefined) => Number(v ?? 0).toLocaleString('th-TH', { minimumFractionDigits: 2 })
function thisMonth() {
  const th = new Date(Date.now() + 7 * 3600 * 1000)
  return `${th.getUTCFullYear()}-${String(th.getUTCMonth() + 1).padStart(2, '0')}`
}

function post(action: 'close' | 'export', body: object) {
  return fetch('/api/taxflow/months', {
    method: 'POST', cache: 'no-store',
    headers: { 'X-MChat-Action': action, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
}

export function TaxMonths() {
  const [view, setView] = useState<View>('loading')
  const [closes, setCloses] = useState<Close[]>([])
  const [period, setPeriod] = useState(thisMonth)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState<string | null>(null)

  const load = useCallback((signal?: AbortSignal) => {
    return fetch('/api/taxflow/months', { cache: 'no-store', signal }).then(async (res) => {
      if (res.status === 404) return setView('hidden')
      if (!res.ok) throw new Error()
      const data = await res.json()
      if (signal?.aborted) return
      setCloses(data.closes)
      setView('ready')
    }).catch(() => {
      if (!signal?.aborted) setView('error')
    })
  }, [])

  useEffect(() => {
    const controller = new AbortController()
    void load(controller.signal)
    return () => controller.abort()
  }, [load])

  async function close() {
    const [year, month] = period.split('-').map(Number)
    if (!year || !month) return
    setBusy(true)
    setMessage(null)
    try {
      const res = await post('close', { year, month })
      const data = await res.json().catch(() => null)
      if (res.status === 409 && data?.reason === 'pending-sync') {
        setMessage(`ยังมี ${data.count} รายการรอส่งเข้า TaxFlow (นับทุกเดือน เพราะรายการที่ย้ายเดือนกระทบทั้งสองเดือน) กดซิงก์หรือรอสักครู่แล้วปิดใหม่`)
      } else if (res.status === 409 && data?.reason === 'recheck') {
        setMessage(`มี ${data.count ?? ''} รายการที่เปลี่ยนหลังจับคู่หลักฐาน ตรวจและจับคู่ใหม่ก่อนปิดเดือน`)
      } else if (!res.ok) {
        setMessage('ปิดเดือนไม่สำเร็จ กรุณาลองใหม่')
      } else {
        setMessage(data.result === 'unchanged'
          ? `ข้อมูลไม่เปลี่ยนจากครั้งที่ ${data.version} ไม่ได้สร้างรุ่นใหม่`
          : `ปิดเดือนแล้ว ครั้งที่ ${data.version}`)
        await load()
      }
    } catch {
      setMessage('ปิดเดือนไม่สำเร็จ กรุณาลองใหม่')
    } finally {
      setBusy(false)
    }
  }

  async function download(c: Close) {
    setMessage(null)
    const res = await post('export', { year: c.year, month: c.month, version: c.version }).catch(() => null)
    if (!res?.ok) return setMessage('ส่งออกไม่สำเร็จ กรุณาลองใหม่')
    const url = URL.createObjectURL(await res.blob())
    const a = document.createElement('a')
    a.href = url
    a.download = `mchat-${c.year}-${String(c.month).padStart(2, '0')}-v${c.version}.csv`
    a.click()
    URL.revokeObjectURL(url)
  }

  if (view === 'hidden') return null
  return (
    <section aria-live="polite" className="space-y-3 rounded-2xl border border-gray-100 bg-white p-5 text-sm text-gray-700 shadow-sm">
      <h2 className="font-semibold">ปิดเดือน</h2>
      <p className="text-gray-500">เก็บภาพข้อมูลของเดือนไว้ตรวจย้อนหลังและส่งออก แก้รายการภายหลังได้ แล้วปิดใหม่เป็นครั้งถัดไป ยังไม่ใช่การคำนวณหรือยื่นภาษี</p>
      {view === 'loading' && <p>กำลังโหลด…</p>}
      {view === 'error' && <>
        <p>โหลดข้อมูลปิดเดือนไม่ได้</p>
        <Button variant="secondary" onClick={() => { setView('loading'); void load() }}>ลองอีกครั้ง</Button>
      </>}
      {view === 'ready' && <>
        <div className="flex items-end gap-2">
          <label className="text-xs text-gray-500">เดือน
            <input type="month" value={period} onChange={(e) => setPeriod(e.target.value)}
              className="mt-1 block rounded-lg border border-gray-200 px-2 py-1 text-sm text-gray-900" />
          </label>
          <Button disabled={busy || !period} onClick={() => void close()}>{busy ? 'กำลังปิด…' : 'ปิดเดือน'}</Button>
        </div>
        {message && <p className="text-gray-800">{message}</p>}
        {closes.length === 0 ? <p className="text-gray-500">ยังไม่เคยปิดเดือน</p> : (
          <ul className="divide-y divide-gray-100">
            {closes.map((c) => (
              <li key={`${c.year}-${c.month}-${c.version}`} className="space-y-1 py-2">
                <div className="flex items-center justify-between gap-2">
                  <span>{c.year}-{String(c.month).padStart(2, '0')} · ครั้งที่ {c.version}</span>
                  <Button variant="ghost" size="sm" onClick={() => void download(c)}>ส่งออก CSV</Button>
                </div>
                <p>
                  รับ <span className="text-green-600">{baht(c.totals.income_cash)}</span> ·
                  จ่าย <span className="text-red-600">{baht(c.totals.expense_cash)}</span> ·
                  ขาดหลักฐาน {c.counts.without_evidence} รายการ
                </p>
                {c.current === 'changed' && <p className="text-amber-800">ข้อมูลเปลี่ยนหลังปิด ผลนี้ยังเปิดดูได้ ควรตรวจและปิดใหม่</p>}
                {c.current === 'same' && <p className="text-green-700">ตรงกับข้อมูลปัจจุบัน</p>}
              </li>
            ))}
          </ul>
        )}
      </>}
    </section>
  )
}
