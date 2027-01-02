'use client'

import { useCallback, useEffect, useState } from 'react'
import Link from 'next/link'
import { Button } from '@/components/ui/Button'
import { TaxDocuments } from '@/components/tax/TaxDocuments'
import { TaxEvidence } from '@/components/tax/TaxEvidence'
import { TaxMonths } from '@/components/tax/TaxMonths'
import { TaxAnnual } from '@/components/tax/TaxAnnual'

type Action = 'read' | 'connect' | 'disconnect' | 'enable' | 'pause' | 'retry'
type State = 'loading' | 'ready' | 'linked' | 'pilot' | 'upgrade' | 'error' | 'disabled'

export default function TaxPage() {
  const [state, setState] = useState<State>('loading')
  const [sync, setSync] = useState<{ syncing: boolean; pending: number; held: number; review: number; excluded: number } | null>(null)
  const [documents, setDocuments] = useState(0)
  const [confirm, setConfirm] = useState(false)
  const [docVersion, setDocVersion] = useState(0)
  const request = useCallback((action: Action, signal?: AbortSignal) => {
    return fetch('/api/taxflow', {
      method: action === 'read' ? 'GET' : action === 'disconnect' ? 'DELETE' : 'POST',
      cache: 'no-store', headers: { 'X-MChat-Action': action }, signal,
    }).then(async (res) => {
      const data = await res.json()
      if (signal?.aborted) return
      if (data.error === 'disabled') return setState('disabled')
      if (data.error === 'pilot') return setState('pilot')
      if (data.error === 'upgrade') return setState('upgrade')
      if (!res.ok) throw new Error()
      if (action === 'enable' || action === 'pause' || action === 'retry') return true
      setSync(typeof data.syncing === 'boolean' ? data : null)
      setDocuments(data.documents ?? 0)
      setState(data.connected ? 'linked' : 'ready')
    }).catch(() => {
      if (!signal?.aborted) setState('error')
    })
  }, [])

  function submit(action: Action) {
    setState('loading')
    setConfirm(false)
    if (action === 'pause' || action === 'enable' || action === 'retry') {
      void request(action).then((ok) => { if (ok) void request('read') })
    } else {
      void request(action)
    }
  }

  useEffect(() => {
    const controller = new AbortController()
    void request('read', controller.signal)
    return () => controller.abort()
  }, [request])

  return (
    <div className="mx-auto max-w-lg space-y-4 p-4">
      <Link href="/settings" className="text-sm text-blue-700">← ตั้งค่า</Link>
      <h1 className="text-xl font-semibold">เอกสารและภาษี</h1>
      <section aria-live="polite" className="space-y-4 rounded-2xl border border-gray-100 bg-white p-5 text-sm text-gray-700 shadow-sm">
        {state === 'loading' && <p>กำลังตรวจสอบพื้นที่ภาษี…</p>}
        {state === 'disabled' && <p>ยังไม่เปิดบริการในระบบนี้</p>}
        {state === 'error' && <>
          <p>ตรวจสอบพื้นที่ภาษีไม่ได้ในขณะนี้ คุณยังบันทึกเงินได้ตามปกติ</p>
          <Button onClick={() => submit('read')}>ลองอีกครั้ง</Button>
        </>}
        {state === 'pilot' && <>
          <p>ช่วงนี้โมดูลภาษีเปิดให้กลุ่มนำร่องก่อน บัญชีของคุณยังไม่อยู่ในกลุ่มนี้</p>
          <p>คุณยังบันทึกรายรับรายจ่ายได้ตามปกติ ข้อมูลที่เคยส่งเข้าพื้นที่ภาษียังอยู่ครบ</p>
        </>}
        {state === 'upgrade' && <p>รุ่นทดสอบเปิดให้แผน PRO และ MAX</p>}
        {state === 'ready' && <>
          <p>สร้างพื้นที่ส่วนตัวใน TaxFlow หรือกลับเข้าพื้นที่เดิมที่สร้างผ่าน MChat</p>
          <p>เมื่อเชื่อม ระบบจะส่งเฉพาะรหัสเชื่อมโยง ไม่ส่งอีเมล รหัสผ่าน หรือรายการเงิน บัญชี TaxFlow ที่สมัครแยกไว้จะไม่ถูกรวม</p>
          <Button onClick={() => submit('connect')}>เชื่อมพื้นที่ภาษี</Button>
        </>}
        {state === 'linked' && <>
          <p className="font-semibold text-green-700">เชื่อมต่อ TaxFlow แล้ว</p>
          <p>เอกสารในพื้นที่ส่วนตัว <strong>{documents}</strong> รายการ</p>
          {sync && <>
            <p>รอตรวจยอด {sync.review ?? 0} รายการ · โอนและหนี้ {sync.excluded ?? 0} รายการ</p>
            <p>รอส่ง {sync.pending} รายการ</p>
            {sync.held > 0 && (
              <p className="text-amber-800">หยุดส่งอัตโนมัติ {sync.held} รายการ ตรวจสิทธิ์และข้อมูลก่อนกดซิงก์อีกครั้ง</p>
            )}
            {sync.syncing ? <>
              <p>เปิดซิงก์แล้ว ยอดที่ส่งยังไม่ถูกนำไปคำนวณภาษี</p>
              <Button onClick={() => submit('retry')}>ซิงก์ตอนนี้</Button>
              <Button variant="secondary" onClick={() => submit('pause')}>พักการซิงก์</Button>
            </> : <>
              <p>เมื่อเปิดซิงก์ ระบบจะส่งรหัสรายการ วันที่ ประเภท ยอด และสถานะของรายการใหม่ รวมถึงการแก้ไขหรือลบรายการที่เคยเข้าคิว ไม่ส่งข้อความแชทหรือชื่อบัญชี</p>
              <p>เมื่อเปิดอีกครั้ง ระบบจะส่งรายการค้างและการแก้ไขล่าสุดระหว่างที่พักไว้</p>
              <Button onClick={() => submit('enable')}>เปิดซิงก์รายการใหม่</Button>
            </>}
          </>}
        </>}
        {['linked', 'pilot', 'upgrade', 'error'].includes(state) && (confirm ? <>
          <p>ต้องการหยุดการเชื่อมต่อหรือไม่? ข้อมูลในพื้นที่ภาษีจะยังคงอยู่</p>
          <div className="flex gap-2">
            <Button variant="danger" onClick={() => submit('disconnect')}>ยืนยันยกเลิก</Button>
            <Button variant="secondary" onClick={() => setConfirm(false)}>กลับ</Button>
          </div>
        </> : <Button variant="ghost" onClick={() => setConfirm(true)}>ยกเลิกการเชื่อมต่อ</Button>)}
      </section>
      {state === 'linked' && <TaxDocuments onChange={() => { void request('read'); setDocVersion((n) => n + 1) }} />}
      {state === 'linked' && sync?.syncing !== undefined && <TaxEvidence key={docVersion} />}
      {state === 'linked' && sync?.syncing !== undefined && <TaxMonths />}
      {state === 'linked' && sync?.syncing !== undefined && <TaxAnnual key={`annual-${docVersion}`} />}
    </div>
  )
}
