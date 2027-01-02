// รุ่นนี้ไม่ใช้ web worker ซึ่ง CSP ของเว็บไม่อนุญาต · ข้อความถูกเขียนเป็นข้อความเสมอ ไม่กลายเป็นสูตร
import writeExcel from 'write-excel-file/universal-single-thread'

interface ExportRow {
  วันที่: string
  ประเภท: string
  จำนวนเงิน: number
  หมวดหมู่: string
  รายละเอียด: string
  วิธีชำระ: string
}

const COLUMNS: (keyof ExportRow)[] = ['วันที่', 'ประเภท', 'จำนวนเงิน', 'หมวดหมู่', 'รายละเอียด', 'วิธีชำระ']

export async function buildExcel(rows: ExportRow[]): Promise<Blob> {
  const cells = rows.map((row) => COLUMNS.map((name) => {
    const value = row[name]
    return typeof value === 'number' ? { value, type: Number } : { value, type: String }
  }))
  return writeExcel([COLUMNS.map((value) => ({ value, type: String })), ...cells], { sheet: 'รายการ' }).toBlob()
}

export async function exportExcel(rows: ExportRow[], filename = 'transactions.xlsx') {
  const url = URL.createObjectURL(await buildExcel(rows))
  const a   = document.createElement('a')
  a.href     = url
  a.download = filename
  a.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}
