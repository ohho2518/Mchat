// TF4-COST · Synthetic Thai tax documents with known answers. No real people, firms or ids.
// Renders HTML in Chromium (correct Thai shaping) → PNG + truth.json.
// Usage (cwd = a folder whose node_modules has playwright): node gen_docs.cjs <outDir>
const { chromium } = require('playwright')
const fs = require('node:fs')
const path = require('node:path')

const out = process.argv[2]
if (!out) throw new Error('usage: node gen_docs.cjs <outDir>')
fs.mkdirSync(out, { recursive: true })

// Deterministic: same documents every run, so results can be compared over time.
let seed = 20261217
const rnd = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648)
const pick = (a) => a[Math.floor(rnd() * a.length)]
const int = (lo, hi) => lo + Math.floor(rnd() * (hi - lo + 1))

const MONTHS = ['มกราคม', 'กุมภาพันธ์', 'มีนาคม', 'เมษายน', 'พฤษภาคม', 'มิถุนายน', 'กรกฎาคม',
  'สิงหาคม', 'กันยายน', 'ตุลาคม', 'พฤศจิกายน', 'ธันวาคม']
const SHORT = ['ม.ค.', 'ก.พ.', 'มี.ค.', 'เม.ย.', 'พ.ค.', 'มิ.ย.', 'ก.ค.', 'ส.ค.', 'ก.ย.', 'ต.ค.', 'พ.ย.', 'ธ.ค.']
const FIRMS = ['บริษัท ทดลองดีไซน์ จำกัด', 'บริษัท สมมุติการค้า จำกัด', 'ห้างหุ้นส่วนจำกัด ตัวอย่างบริการ',
  'บริษัท ฟิกซ์เจอร์ซอฟต์ จำกัด', 'บริษัท แบบฝึกหัดโลจิสติกส์ จำกัด']
const SHOPS = ['ร้านกาแฟใบชาสมมุติ', 'ร้านเครื่องเขียนทดสอบ', 'ร้านวัสดุก่อสร้างตัวอย่าง']
const PEOPLE = ['นายสมชาย ทดสอบ', 'นางสาวมาลี ตัวอย่าง', 'นายวิชัย สมมุติ']
const ADDR = ['99/9 ถนนทดสอบ แขวงตัวอย่าง เขตสมมุติ กรุงเทพมหานคร 10999', '12 หมู่ 3 ตำบลทดลอง อำเภอเมือง จังหวัดตัวอย่าง 50999']

function taxId() {   // 13 digits with the Thai check digit
  const d = [0, ...Array.from({ length: 11 }, () => int(0, 9))]
  const sum = d.reduce((s, x, i) => s + x * (13 - i), 0)
  return d.join('') + String((11 - (sum % 11)) % 10)
}
const spaced = (id) => `${id[0]} ${id.slice(1, 5)} ${id.slice(5, 10)} ${id.slice(10, 12)} ${id[12]}`
const dashed = (id) => `${id[0]}-${id.slice(1, 5)}-${id.slice(5, 10)}-${id.slice(10, 12)}-${id[12]}`
const money = (n) => n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
const fix = (n) => n.toFixed(2)
const date = () => {
  const m = int(1, 12), d = int(1, 28)
  return { ce: `2026-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`, d, m, be: 2569 }
}
const round2 = (n) => Math.round(n * 100) / 100

// field spec: { any: [accepted values, null allowed] } or null = not scored (not printed)
const docs = []

function withholding(i) {
  const payer = pick(FIRMS), payerId = taxId(), payee = pick(PEOPLE), payeeId = taxId()
  const gross = int(30, 900) * 100 + pick([0, 50]), rate = pick([0.03, 0.05, 0.01]), wht = round2(gross * rate)
  const dt = date()
  const kinds = { 0.03: ['ค่าจ้างทำของ ค่าบริการ', '40(8)'], 0.05: ['ค่าเช่า', '40(5)'], 0.01: ['ค่าขนส่ง', '40(8)'] }
  const [label] = kinds[rate]
  const html = `<div class="page" style="font-family:'Angsana New',serif;font-size:27px">
  <div style="text-align:right">ฉบับที่ 1 (สำหรับผู้ถูกหักภาษี ณ ที่จ่าย ใช้แนบพร้อมกับแบบแสดงรายการภาษี)</div>
  <h1 style="text-align:center;font-size:40px;margin:8px">หนังสือรับรองการหักภาษี ณ ที่จ่าย</h1>
  <div style="text-align:center">ตามมาตรา 50 ทวิ แห่งประมวลรัษฎากร</div>
  <div style="text-align:right">เล่มที่ ${int(1, 9)} เลขที่ ${int(100, 999)}</div>
  <div class="box"><b>ผู้มีหน้าที่หักภาษี ณ ที่จ่าย :</b><br>
   ชื่อ ${payer}<br>เลขประจำตัวผู้เสียภาษีอากร (13 หลัก) <span class="mono">${spaced(payerId)}</span><br>ที่อยู่ ${pick(ADDR)}</div>
  <div class="box"><b>ผู้ถูกหักภาษี ณ ที่จ่าย :</b><br>
   ชื่อ ${payee}<br>เลขประจำตัวผู้เสียภาษีอากร (13 หลัก) <span class="mono">${spaced(payeeId)}</span><br>ที่อยู่ ${pick(ADDR)}</div>
  <table><tr><th>ประเภทเงินได้พึงประเมินที่จ่าย</th><th>วัน เดือน หรือปีภาษี ที่จ่าย</th><th>จำนวนเงินที่จ่าย</th><th>ภาษีที่หัก และนำส่งไว้</th></tr>
   <tr><td>1. เงินเดือน ค่าจ้าง ฯลฯ ตามมาตรา 40 (1)</td><td></td><td></td><td></td></tr>
   <tr><td>2. ค่าธรรมเนียม ค่านายหน้า ฯลฯ ตามมาตรา 40 (2)</td><td></td><td></td><td></td></tr>
   <tr><td>6. อื่น ๆ (ระบุ) ${label}</td><td>${dt.d} ${SHORT[dt.m - 1]} ${dt.be}</td><td class="r">${money(gross)}</td><td class="r">${money(wht)}</td></tr>
   <tr><td colspan="2" class="r"><b>รวมเงินที่จ่ายและภาษีที่หักนำส่ง</b></td><td class="r"><b>${money(gross)}</b></td><td class="r"><b>${money(wht)}</b></td></tr></table>
  <div class="box">ผู้จ่ายเงิน (✓) หัก ณ ที่จ่าย &nbsp; ( ) ออกให้ตลอดไป &nbsp; ( ) ออกให้ครั้งเดียว</div>
  <div style="margin-top:40px;text-align:right">ลงชื่อ ......................................... ผู้จ่ายเงิน<br>
   ${dt.d} / ${MONTHS[dt.m - 1]} / ${dt.be} (วัน เดือน ปี ที่ออกหนังสือรับรองฯ)</div></div>`
  docs.push({ id: `wht-${i}`, kind: 'withholding_cert', html, size: [1240, 1754], fields: {
    doc_type: { any: ['withholding_cert'] }, issuer_name: { any: [payer] }, issuer_tax_id: { any: [payerId] },
    document_date: { any: [dt.ce] }, gross_amount: { any: [fix(gross)] }, withholding_amount: { any: [fix(wht)] },
    net_amount: null,
  } })
}

function receipt(i) {
  const shop = pick(SHOPS), id = taxId(), dt = date()
  const items = Array.from({ length: int(2, 5) }, () => ({ n: pick(['กาแฟเย็น', 'กระดาษ A4', 'ปากกา', 'ปูนซีเมนต์', 'ชาไทย', 'แฟ้มเอกสาร']), q: int(1, 6), p: int(15, 450) }))
  const total = items.reduce((s, x) => s + x.q * x.p, 0)
  const html = `<div class="page" style="font-family:Tahoma;font-size:22px;width:760px;margin:auto">
  <h2 style="text-align:center">${shop}</h2><div style="text-align:center">${pick(ADDR)}</div>
  <div style="text-align:center">เลขประจำตัวผู้เสียภาษี ${dashed(id)}</div>
  <h2 style="text-align:center">ใบเสร็จรับเงิน / RECEIPT</h2>
  <div>เลขที่ RC${int(10000, 99999)} &nbsp;&nbsp; วันที่ ${String(dt.d).padStart(2, '0')}/${String(dt.m).padStart(2, '0')}/${dt.be}</div>
  <table><tr><th>รายการ</th><th>จำนวน</th><th>ราคา/หน่วย</th><th>จำนวนเงิน</th></tr>
  ${items.map((x) => `<tr><td>${x.n}</td><td class="r">${x.q}</td><td class="r">${money(x.p)}</td><td class="r">${money(x.q * x.p)}</td></tr>`).join('')}
  <tr><td colspan="3" class="r"><b>รวมทั้งสิ้น</b></td><td class="r"><b>${money(total)}</b></td></tr></table>
  <div style="margin-top:30px">ผู้รับเงิน ....................................</div></div>`
  docs.push({ id: `rcpt-${i}`, kind: 'receipt', html, size: [1240, 1754], fields: {
    doc_type: { any: ['receipt'] }, issuer_name: { any: [shop] }, issuer_tax_id: { any: [id] },
    document_date: { any: [dt.ce] }, gross_amount: { any: [null, fix(total)] }, withholding_amount: { any: [null, '0.00'] },
    net_amount: { any: [fix(total)] },
  } })
}

function slip(i) {
  const dt = date(), amount = int(200, 25000) + pick([0, 0.5, 0.25]), from = pick(PEOPLE), to = pick([...SHOPS, ...PEOPLE.filter((p) => p !== from)])
  const html = `<div style="font-family:Tahoma;background:#f3f6fb;height:960px;padding:24px;box-sizing:border-box">
  <div style="background:#fff;border-radius:16px;padding:24px;text-align:center">
   <div style="color:#1a7f37;font-size:26px;font-weight:bold">✓ โอนเงินสำเร็จ</div>
   <div style="color:#666;margin:8px 0">${dt.d} ${SHORT[dt.m - 1]} ${String(dt.be).slice(2)} ${String(int(6, 22)).padStart(2, '0')}:${String(int(0, 59)).padStart(2, '0')} น.</div>
   <div style="text-align:left;margin-top:24px;font-size:18px">จาก<br><b>${from}</b><br>ธนาคารสมมุติ xxx-x-x${int(1000, 9999)}-x</div>
   <div style="font-size:28px;margin:12px">↓</div>
   <div style="text-align:left;font-size:18px">ไปยัง<br><b>${to}</b><br>ธนาคารตัวอย่าง xxx-x-x${int(1000, 9999)}-x</div>
   <hr><div style="display:flex;justify-content:space-between;font-size:18px"><span>จำนวนเงิน</span><b style="font-size:26px">${money(amount)} บาท</b></div>
   <div style="display:flex;justify-content:space-between;font-size:16px;color:#666"><span>ค่าธรรมเนียม</span><span>0.00 บาท</span></div>
   <div style="font-size:14px;color:#888;margin-top:16px">เลขที่รายการ ${int(100000000, 999999999)}${int(100000, 999999)}</div></div></div>`
  docs.push({ id: `slip-${i}`, kind: 'bank_slip', html, size: [540, 960], scale: 2, fields: {
    doc_type: { any: ['bank_slip'] }, issuer_name: null, issuer_tax_id: { any: [null] },
    document_date: { any: [dt.ce] }, gross_amount: { any: [null, fix(amount)] }, withholding_amount: { any: [null, '0.00'] },
    net_amount: { any: [fix(amount)] },
  } })
}

function invoice(i) {
  const seller = pick(FIRMS), sellerId = taxId(), buyer = pick(FIRMS.filter((f) => f !== seller)), buyerId = taxId(), dt = date()
  const lines = Array.from({ length: int(1, 3) }, () => ({ n: pick(['ค่าบริการออกแบบ', 'ค่าบำรุงรักษาระบบ', 'ค่าที่ปรึกษา', 'ค่าขนส่งสินค้า']), a: int(20, 400) * 100 }))
  const sub = lines.reduce((s, x) => s + x.a, 0), vat = round2(sub * 0.07), total = round2(sub + vat), wht = round2(sub * 0.03), net = round2(total - wht)
  const html = `<div class="page" style="font-family:'Leelawadee UI';font-size:21px">
  <div style="display:flex;justify-content:space-between"><div><b style="font-size:28px">${seller}</b><br>${pick(ADDR)}<br>
   เลขประจำตัวผู้เสียภาษี ${sellerId} (สำนักงานใหญ่)</div><div style="text-align:right"><b style="font-size:28px">ใบแจ้งหนี้ / ใบกำกับภาษี</b><br>
   เลขที่ INV-${dt.be}-${int(100, 999)}<br>วันที่ ${dt.d} ${MONTHS[dt.m - 1]} ${dt.be}</div></div>
  <div class="box">ลูกค้า: ${buyer}<br>${pick(ADDR)}<br>เลขประจำตัวผู้เสียภาษี ${buyerId}</div>
  <table><tr><th>ลำดับ</th><th>รายละเอียด</th><th>จำนวนเงิน (บาท)</th></tr>
  ${lines.map((x, k) => `<tr><td>${k + 1}</td><td>${x.n}</td><td class="r">${money(x.a)}</td></tr>`).join('')}
  <tr><td colspan="2" class="r">รวมเงิน</td><td class="r">${money(sub)}</td></tr>
  <tr><td colspan="2" class="r">ภาษีมูลค่าเพิ่ม 7%</td><td class="r">${money(vat)}</td></tr>
  <tr><td colspan="2" class="r"><b>รวมทั้งสิ้น</b></td><td class="r"><b>${money(total)}</b></td></tr>
  <tr><td colspan="2" class="r">หัก ภาษี ณ ที่จ่าย 3%</td><td class="r">${money(wht)}</td></tr>
  <tr><td colspan="2" class="r"><b>ยอดชำระสุทธิ</b></td><td class="r"><b>${money(net)}</b></td></tr></table></div>`
  docs.push({ id: `inv-${i}`, kind: 'invoice', html, size: [1240, 1754], fields: {
    doc_type: { any: ['invoice'] }, issuer_name: { any: [seller] }, issuer_tax_id: { any: [sellerId] },
    document_date: { any: [dt.ce] }, gross_amount: { any: [fix(sub), fix(total)] }, withholding_amount: { any: [fix(wht)] },
    net_amount: { any: [fix(net)] },
  } })
}

for (let i = 1; i <= 3; i++) { withholding(i); receipt(i); slip(i); invoice(i) }

const CSS = `body{margin:0;background:#fff;color:#111}.page{padding:60px 70px}.box{border:1px solid #333;padding:10px 14px;margin:10px 0}
table{width:100%;border-collapse:collapse;margin:12px 0}td,th{border:1px solid #333;padding:6px 8px;vertical-align:top}.r{text-align:right}.mono{letter-spacing:2px}`

;(async () => {
  const browser = await chromium.launch({ channel: 'chrome', headless: true })   // installed Chrome
  const truth = []
  for (const d of docs) {
    const page = await browser.newPage({ viewport: { width: d.size[0], height: d.size[1] }, deviceScaleFactor: d.scale ?? 1 })
    await page.setContent(`<!doctype html><meta charset="utf-8"><style>${CSS}</style>${d.html}`)
    const file = `${d.id}.png`
    await page.screenshot({ path: path.join(out, file) })
    await page.close()
    truth.push({ id: d.id, kind: d.kind, file, fields: d.fields })
  }
  await browser.close()
  fs.writeFileSync(path.join(out, 'truth.json'), JSON.stringify(truth, null, 1))
  console.log(`wrote ${truth.length} documents to ${out}`)
})()
