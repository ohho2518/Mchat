import Papa from 'papaparse'

// CSV ทุกไฟล์สร้างที่นี่: ใส่ quote ให้ครบ และใส่ ' หน้าข้อความที่โปรแกรมตารางจะตีความเป็นสูตร (= + - @)
// ขึ้นต้นด้วย BOM เพื่อให้ Excel อ่านภาษาไทยถูก · จำนวนเงินต้องส่งเป็น number ไม่ใช่ข้อความ
export function toCsv(rows: Record<string, string | number>[], columns?: string[]): string {
  return '\uFEFF' + Papa.unparse({ fields: columns ?? Object.keys(rows[0] ?? {}), data: rows }, { escapeFormulae: true })
}
