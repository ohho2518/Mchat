'use client'

import { useCallback, useEffect, useState } from 'react'
import { Button } from '@/components/ui/Button'

// TF3 · Annual view. Figures come only from TaxFlow and only under an approved rule file;
// this component never computes tax. Years are sent as ค.ศ. and shown as พ.ศ.
const SECTIONS = ['40_1', '40_2', '40_3', '40_4', '40_5', '40_6', '40_7', '40_8'] as const
type Section = typeof SECTIONS[number]
const SECTION_LABEL: Record<Section, string> = {
  '40_1': '40(1) เงินเดือน ค่าจ้าง', '40_2': '40(2) ค่าบริการ ค่านายหน้า', '40_3': '40(3) ค่าลิขสิทธิ์',
  '40_4': '40(4) ดอกเบี้ย เงินปันผล', '40_5': '40(5) ค่าเช่าทรัพย์สิน', '40_6': '40(6) วิชาชีพอิสระ',
  '40_7': '40(7) รับเหมา', '40_8': '40(8) เงินได้อื่น ค้าขาย',
}
type Basis = 'unknown' | 'evidence_only' | 'confirmed' | 'recheck' | 'declared'
const BASIS_LABEL: Record<Basis, string> = {
  unknown: 'ยังไม่รู้ยอดก่อนหัก', evidence_only: 'มีหลักฐาน ไม่ระบุยอดก่อนหัก', confirmed: '50 ทวิ ยืนยันแล้ว',
  recheck: 'ต้องตรวจหลักฐานใหม่', declared: 'ยืนยันว่าไม่ถูกหัก ณ ที่จ่าย',
}
type RuleStatus = 'unsupported' | 'awaiting_review' | 'cases_failed' | 'approved' | 'test_only'
type Bucket = { count: number; cash: string }
type Step = { key: string; label: string; formula: string; amount: string }
type Profile = {
  spouse_no_income: boolean; children: number; parents: number; life_insurance: string; health_insurance: string
  ssf: string; rmf: string; social_security: string; mortgage_interest: string
}
type Summary = {
  year: number; yearBE: number; complete: boolean; pendingSync: number
  rules: { status: RuleStatus; version: string | null; reviewer: string | null; testOnly: boolean }
  profile: Profile | null
  income: { count: number; cash: string; ready: number }
  expense: { count: number; cash: string }
  sections: Partial<Record<Section, { count: number; gross: string; withholding: string }>>
  missing: { noSection: Bucket; noGross: Bucket; recheck: Bucket; profile: boolean; certificatesUnlinked: number; certificateYearMismatch: number }
  calculation: { steps: Step[]; payable: string; filing: 'likely_required' | 'likely_not_required'; filing_threshold: string } | null
}
type Source = {
  id: string; revision: number; date: string; cash: string; basis: Basis; section: Section | null
  gross: string | null; withholding: string | null; documents: number
}
type View = 'loading' | 'ready' | 'error' | 'hidden'

const EMPTY: Profile = {
  spouse_no_income: false, children: 0, parents: 0, life_insurance: '0', health_insurance: '0',
  ssf: '0', rmf: '0', social_security: '0', mortgage_interest: '0',
}
const MONEY_FIELDS: [keyof Profile, string][] = [
  ['life_insurance', 'เบี้ยประกันชีวิต'], ['health_insurance', 'เบี้ยประกันสุขภาพ'], ['ssf', 'SSF'], ['rmf', 'RMF'],
  ['social_security', 'ประกันสังคม'], ['mortgage_interest', 'ดอกเบี้ยบ้าน'],
]
const baht = (v: string | undefined) => Number(v ?? 0).toLocaleString('th-TH', { minimumFractionDigits: 2 })
const thaiNow = () => new Date(Date.now() + 7 * 3600 * 1000)

function post(action: 'classify' | 'declare' | 'profile', body: object) {
  return fetch('/api/taxflow/annual', {
    method: 'POST', cache: 'no-store',
    headers: { 'X-MChat-Action': action, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
}

function RulesNotice({ s }: { s: Summary }) {
  const r = s.rules
  if (r.status === 'test_only') return <p className="rounded-lg bg-red-50 p-2 font-semibold text-red-700">ชุดกฎทดสอบ ห้ามใช้จริง ตัวเลขนี้มีไว้ตรวจระบบเท่านั้น</p>
  if (r.status === 'approved') return <p className="text-green-700">กฎปี {s.yearBE} รุ่น {r.version} ตรวจโดย {r.reviewer}</p>
  const text: Record<RuleStatus, string> = {
    awaiting_review: `กฎปี ${s.yearBE} ยังรอผู้เชี่ยวชาญภาษีตรวจ จึงยังไม่แสดงตัวเลขภาษี แสดงเฉพาะข้อมูลและข้อมูลที่ขาด`,
    cases_failed: 'ชุดทดสอบของกฎไม่ผ่าน ระบบปิดการคำนวณไว้',
    unsupported: `ยังไม่รองรับปีภาษี ${s.yearBE} ระบบไม่ใช้กฎปีอื่นแทน`,
    approved: '', test_only: '',
  }
  return <p className="rounded-lg bg-amber-50 p-2 text-amber-800">{text[r.status]}</p>
}

export function TaxAnnual() {
  const [year, setYear] = useState(() => thaiNow().getUTCFullYear())
  const [month, setMonth] = useState(() => thaiNow().getUTCMonth() + 1)
  const [view, setView] = useState<View>('loading')
  const [data, setData] = useState<Summary | null>(null)
  const [sources, setSources] = useState<{ list: Source[]; truncated: boolean } | 'loading' | 'error'>('loading')
  const [profile, setProfile] = useState<Profile>(EMPTY)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState<string | null>(null)

  const loadSummary = useCallback((signal?: AbortSignal) => {
    return fetch(`/api/taxflow/annual?year=${year}`, { cache: 'no-store', signal }).then(async (res) => {
      if (res.status === 404) return setView('hidden')
      if (!res.ok) throw new Error()
      const d: Summary = await res.json()
      if (signal?.aborted) return
      setData(d)
      setProfile(d.profile ?? EMPTY)
      setView('ready')
    }).catch(() => {
      if (!signal?.aborted) setView('error')
    })
  }, [year])

  const loadSources = useCallback((signal?: AbortSignal) => {
    return fetch(`/api/taxflow/annual?year=${year}&month=${month}`, { cache: 'no-store', signal }).then(async (res) => {
      if (!res.ok) throw new Error()
      const d = await res.json()
      if (!signal?.aborted) setSources({ list: d.sources, truncated: d.truncated })
    }).catch(() => {
      if (!signal?.aborted) setSources('error')
    })
  }, [year, month])

  useEffect(() => {
    const controller = new AbortController()
    void loadSummary(controller.signal)
    return () => controller.abort()
  }, [loadSummary])

  useEffect(() => {
    const controller = new AbortController()
    void loadSources(controller.signal)
    return () => controller.abort()
  }, [loadSources])

  async function act(action: 'classify' | 'declare' | 'profile', body: object, done: string) {
    setBusy(true)
    setMessage(null)
    try {
      const res = await post(action, body)
      const d = await res.json().catch(() => null)
      if (res.status === 409) {
        const reason: Record<string, string> = {
          'source-changed': 'รายการนี้เพิ่งเปลี่ยน โหลดใหม่แล้วลองอีกครั้ง',
          'has-certificate': 'รายการนี้มี 50 ทวิ ยืนยันแล้ว ใช้ยอดจากหนังสือรับรอง',
          'recheck-evidence': 'หลักฐานของรายการนี้ต้องจับคู่ใหม่ก่อน',
        }
        setMessage(reason[d?.reason] ?? 'ทำรายการไม่ได้ กรุณาโหลดใหม่')
      } else if (!res.ok) {
        setMessage('บันทึกไม่สำเร็จ กรุณาลองใหม่')
      } else {
        setMessage(done)
      }
    } catch {
      setMessage('บันทึกไม่สำเร็จ กรุณาลองใหม่')
    } finally {
      setBusy(false)
      void loadSummary()
      void loadSources()
    }
  }

  if (view === 'hidden') return null
  const list = typeof sources === 'object' ? sources.list : []
  const unset = list.filter((s) => s.section === null).map((s) => s.id)
  const now = thaiNow().getUTCFullYear()

  return (
    <section aria-live="polite" className="space-y-3 rounded-2xl border border-gray-100 bg-white p-5 text-sm text-gray-700 shadow-sm">
      <div className="flex items-center justify-between gap-2">
        <h2 className="font-semibold">ภาษีรายปี (ประมาณการ)</h2>
        <select aria-label="ปีภาษี" value={year} onChange={(e) => { setView('loading'); setSources('loading'); setYear(Number(e.target.value)) }}
          className="rounded-lg border border-gray-200 px-2 py-1 text-sm text-gray-900">
          {[now, now - 1, now - 2].map((y) => <option key={y} value={y}>{y + 543}</option>)}
        </select>
      </div>
      <p className="text-gray-500">สูตร: เงินได้ − ค่าใช้จ่าย − ค่าลดหย่อน = เงินได้สุทธิ → ภาษีขั้นบันได − ภาษีหัก ณ ที่จ่าย ไม่ใช่การยื่นภาษี</p>
      {view === 'loading' && <p>กำลังโหลด…</p>}
      {view === 'error' && <>
        <p>โหลดข้อมูลภาษีรายปีไม่ได้</p>
        <Button variant="secondary" onClick={() => { setView('loading'); void loadSummary() }}>ลองอีกครั้ง</Button>
      </>}
      {view === 'ready' && data && <>
        <RulesNotice s={data} />
        {message && <p className="text-gray-800">{message}</p>}
        <p>
          รายรับ {data.income.count} รายการ <span className="text-green-600">{baht(data.income.cash)}</span> ·
          พร้อมคำนวณ {data.income.ready} รายการ
        </p>
        {data.income.count === 0 && <p className="text-gray-500">ยังไม่มีรายรับที่ซิงก์ในปีนี้</p>}
        {Object.entries(data.sections).map(([k, v]) => v && (
          <p key={k}>{SECTION_LABEL[k as Section]}: ก่อนหัก {baht(v.gross)} · หัก ณ ที่จ่าย {baht(v.withholding)} ({v.count} รายการ)</p>
        ))}
        {data.expense.count > 0 && <p className="text-gray-500">รายจ่าย {data.expense.count} รายการไม่ใช้ในการคำนวณ เพราะใช้หักค่าใช้จ่ายแบบเหมา</p>}

        {!data.complete && (
          <div className="space-y-1 rounded-lg bg-amber-50 p-2 text-amber-900">
            <p className="font-semibold">ข้อมูลที่ขาด (ยังไม่นับในตัวเลข)</p>
            <ul className="list-disc pl-5">
              {data.pendingSync > 0 && <li>รอส่งเข้า TaxFlow {data.pendingSync} รายการ</li>}
              {data.missing.noSection.count > 0 && <li>ยังไม่เลือกมาตรา {data.missing.noSection.count} รายการ ({baht(data.missing.noSection.cash)})</li>}
              {data.missing.noGross.count > 0 && <li>ยังไม่รู้ยอดก่อนหัก {data.missing.noGross.count} รายการ ({baht(data.missing.noGross.cash)}) จับคู่ 50 ทวิ หรือยืนยันว่าไม่ถูกหัก</li>}
              {data.missing.recheck.count > 0 && <li>ต้องตรวจหลักฐานใหม่ {data.missing.recheck.count} รายการ</li>}
              {data.missing.certificatesUnlinked > 0 && <li>50 ทวิ ที่ตรวจแล้วแต่ยังไม่ผูกกับรายการ {data.missing.certificatesUnlinked} ฉบับ</li>}
              {data.missing.certificateYearMismatch > 0 && <li>50 ทวิ ลงวันที่คนละปีกับรายการ {data.missing.certificateYearMismatch} ฉบับ</li>}
              {data.missing.profile && <li>ยังไม่กรอกข้อมูลลดหย่อนของปีนี้ (ใช้เฉพาะค่าลดหย่อนส่วนตัว)</li>}
            </ul>
          </div>
        )}

        {data.calculation && (
          <div className="space-y-1">
            {!data.complete && <p className="text-amber-800">ตัวเลขนี้ยังไม่รวมข้อมูลที่ขาด ภาษีจริงอาจสูงกว่านี้</p>}
            <table className="w-full text-xs">
              <tbody>
                {data.calculation.steps.map((s) => (
                  <tr key={s.key} className="border-b border-gray-50 align-top">
                    <td className="py-1 pr-2">{s.label}<div className="text-gray-400">{s.formula}</div></td>
                    <td className="py-1 text-right tabular-nums">{baht(s.amount)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <p className={Number(data.calculation.payable) < 0 ? 'font-semibold text-green-600' : 'font-semibold text-red-600'}>
              {Number(data.calculation.payable) < 0 ? `ประมาณการขอคืน ${baht(String(-Number(data.calculation.payable)))}` : `ประมาณการชำระเพิ่ม ${baht(data.calculation.payable)}`}
            </p>
            <p className="text-gray-500">
              {data.calculation.filing === 'likely_required' ? 'น่าจะต้องยื่นแบบ' : 'อาจไม่ต้องยื่นแบบ'} (เกณฑ์ {baht(data.calculation.filing_threshold)}) ตรวจกับผู้เชี่ยวชาญก่อนยื่น
            </p>
          </div>
        )}

        <details className="rounded-lg border border-gray-100 p-2">
          <summary className="cursor-pointer font-medium">ข้อมูลลดหย่อนปี {data.yearBE}</summary>
          <div className="mt-2 grid grid-cols-2 gap-2">
            <label className="col-span-2 flex items-center gap-2">
              <input type="checkbox" checked={profile.spouse_no_income}
                onChange={(e) => setProfile({ ...profile, spouse_no_income: e.target.checked })} />
              คู่สมรสไม่มีเงินได้
            </label>
            <label className="text-xs text-gray-500">บุตร (คน)
              <input type="number" min={0} max={20} value={profile.children}
                onChange={(e) => setProfile({ ...profile, children: Number(e.target.value) })}
                className="mt-1 block w-full rounded-lg border border-gray-200 px-2 py-1 text-sm text-gray-900" />
            </label>
            <label className="text-xs text-gray-500">บิดามารดา อายุ 60+ (คน)
              <input type="number" min={0} max={4} value={profile.parents}
                onChange={(e) => setProfile({ ...profile, parents: Number(e.target.value) })}
                className="mt-1 block w-full rounded-lg border border-gray-200 px-2 py-1 text-sm text-gray-900" />
            </label>
            {MONEY_FIELDS.map(([k, label]) => (
              <label key={k} className="text-xs text-gray-500">{label} (บาท)
                <input inputMode="decimal" value={String(profile[k])}
                  onChange={(e) => setProfile({ ...profile, [k]: e.target.value.replace(/[^\d.]/g, '') || '0' })}
                  className="mt-1 block w-full rounded-lg border border-gray-200 px-2 py-1 text-sm text-gray-900" />
              </label>
            ))}
          </div>
          <Button className="mt-2" disabled={busy}
            onClick={() => void act('profile', { year: data.year, profile }, 'บันทึกข้อมูลลดหย่อนแล้ว')}>บันทึก</Button>
        </details>

        <div className="space-y-2">
          <div className="flex flex-wrap items-end gap-2">
            <label className="text-xs text-gray-500">รายรับเดือน
              <select value={month} onChange={(e) => { setSources('loading'); setMonth(Number(e.target.value)) }}
                className="mt-1 block rounded-lg border border-gray-200 px-2 py-1 text-sm text-gray-900">
                {Array.from({ length: 12 }, (_, i) => <option key={i + 1} value={i + 1}>{i + 1}/{data.yearBE}</option>)}
              </select>
            </label>
            {unset.length > 0 && (
              <label className="text-xs text-gray-500">ตั้งมาตราให้ {unset.length} รายการที่ยังว่าง
                <select value="" disabled={busy}
                  onChange={(e) => e.target.value && void act('classify', { sources: unset, section: e.target.value }, 'ตั้งมาตราแล้ว')}
                  className="mt-1 block rounded-lg border border-gray-200 px-2 py-1 text-sm text-gray-900">
                  <option value="">เลือก…</option>
                  {SECTIONS.map((s) => <option key={s} value={s}>{SECTION_LABEL[s]}</option>)}
                </select>
              </label>
            )}
          </div>
          {sources === 'loading' && <p>กำลังโหลดรายการ…</p>}
          {sources === 'error' && <p>โหลดรายการไม่ได้ <Button variant="ghost" size="sm" onClick={() => { setSources('loading'); void loadSources() }}>ลองอีกครั้ง</Button></p>}
          {typeof sources === 'object' && (list.length === 0 ? <p className="text-gray-500">ไม่มีรายรับที่ซิงก์ในเดือนนี้</p> : (
            <ul className="divide-y divide-gray-100">
              {sources.truncated && <li className="py-1 text-amber-800">แสดง 200 รายการแรกของเดือน</li>}
              {list.map((s) => (
                <li key={s.id} className="space-y-1 py-2">
                  <p>{s.date} · <span className="text-green-600">{baht(s.cash)}</span> · {BASIS_LABEL[s.basis]}
                    {s.gross && s.basis === 'confirmed' && <> · ก่อนหัก {baht(s.gross)} หัก {baht(s.withholding ?? '0')}</>}
                  </p>
                  <div className="flex flex-wrap items-center gap-2">
                    <select aria-label="มาตรา" value={s.section ?? ''} disabled={busy}
                      onChange={(e) => void act('classify', { sources: [s.id], section: e.target.value || null }, 'บันทึกมาตราแล้ว')}
                      className="rounded-lg border border-gray-200 px-2 py-1 text-xs text-gray-900">
                      <option value="">ยังไม่เลือกมาตรา</option>
                      {SECTIONS.map((k) => <option key={k} value={k}>{SECTION_LABEL[k]}</option>)}
                    </select>
                    {s.basis !== 'confirmed' && (
                      <label className="flex items-center gap-1 text-xs">
                        <input type="checkbox" checked={s.basis === 'declared'} disabled={busy}
                          onChange={(e) => void act('declare', { source: s.id, revision: s.revision, declared: e.target.checked },
                            e.target.checked ? 'ยืนยันแล้ว ใช้ยอดเงินเป็นยอดก่อนหัก' : 'ยกเลิกการยืนยันแล้ว')} />
                        ได้รับเต็มจำนวน ไม่ถูกหัก ณ ที่จ่าย
                      </label>
                    )}
                  </div>
                </li>
              ))}
            </ul>
          ))}
        </div>
      </>}
    </section>
  )
}
