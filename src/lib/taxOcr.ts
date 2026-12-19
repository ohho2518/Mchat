import { z } from 'zod'
import { providerChain, readImage, VisionError, NO_USAGE, type Usage } from '@/lib/ocr/vision'

// TF2.2 · Reads one tax document image. Values are suggestions for the user to confirm
// in TaxFlow, never written to transactions or tax totals directly.
// TF4 · Provider order from TAXFLOW_OCR_PROVIDERS (e.g. "haiku,claude,openai"); default openai.
export type { Usage }
export const OCR_IMAGE_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp'])

export const FIELD_NAMES = [
  'doc_type', 'issuer_name', 'issuer_tax_id', 'document_date',
  'gross_amount', 'withholding_amount', 'net_amount',
] as const
export type FieldName = typeof FIELD_NAMES[number]
export type Fields = Record<FieldName, string | null>

const amount = /^\d{1,13}(\.\d{1,2})?$/

/** Thai 13-digit tax/ID number with a valid mod-11 check digit. Catches swapped or misread digits. */
export function validTaxId(v: string): boolean {
  if (!/^\d{13}$/.test(v)) return false
  let sum = 0
  for (let i = 0; i < 12; i++) sum += Number(v[i]) * (13 - i)
  return (11 - (sum % 11)) % 10 === Number(v[12])
}
// Anything that does not match is dropped to null and left for the user to fill in.
export const FIELD_RULES: Record<FieldName, (v: string) => boolean> = {
  doc_type: (v) => ['withholding_cert', 'receipt', 'bank_slip', 'invoice', 'other'].includes(v),
  issuer_name: (v) => v.length <= 200,
  // A misread number fails the check digit (TF4-COST: Haiku 5.5 swapped 809 → 980) and is left blank.
  issuer_tax_id: validTaxId,
  document_date: (v) => /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(v + 'T00:00:00Z')),
  gross_amount: (v) => amount.test(v),
  withholding_amount: (v) => amount.test(v),
  net_amount: (v) => amount.test(v),
}

export function cleanFields(raw: unknown): Fields {
  const input = z.record(z.string(), z.unknown()).catch({}).parse(raw)
  const out = {} as Fields
  for (const name of FIELD_NAMES) {
    const given = input[name]
    if (typeof given !== 'string' && typeof given !== 'number') { out[name] = null; continue }
    let v = String(given).trim().replace(/[\u0000-\u001f\u007f]/g, '')
    // A model that writes the word instead of a JSON null (seen in TF4-COST) means "not seen".
    if (/^(null|none|n\/a|-+)$/i.test(v)) { out[name] = null; continue }
    if (name.endsWith('_amount')) v = v.replace(/,/g, '')
    if (name === 'issuer_tax_id') v = v.replace(/[\s-]/g, '')
    out[name] = v && FIELD_RULES[name](v) ? v : null
  }
  return out
}

const PROMPT = `อ่านเอกสารภาษีหรือหลักฐานการเงินภาษาไทยในภาพ ตอบเป็น JSON เท่านั้น ห้ามเดา ถ้าไม่เห็นชัดให้ใส่ null
{
  "doc_type": "withholding_cert | receipt | bank_slip | invoice | other",
  "issuer_name": "ชื่อผู้ออกเอกสารหรือผู้จ่ายเงิน",
  "issuer_tax_id": "เลขประจำตัวผู้เสียภาษี 13 หลัก ไม่มีขีด",
  "document_date": "YYYY-MM-DD เป็น ค.ศ. (แปลง พ.ศ. ลบ 543)",
  "gross_amount": "ยอดก่อนหักภาษี ตัวเลขทศนิยม 2 ตำแหน่ง ไม่มีจุลภาค",
  "withholding_amount": "ภาษีหัก ณ ที่จ่าย",
  "net_amount": "ยอดรับหรือจ่ายสุทธิ"
}
หนังสือรับรองการหักภาษี ณ ที่จ่าย (50 ทวิ) = withholding_cert ถ้ามียอดเดียวในสลิปโอนเงินให้ใส่ที่ net_amount`

// Same fields for every provider (structured output on Claude and Gemini).
const SCHEMA = {
  type: 'object',
  properties: Object.fromEntries(FIELD_NAMES.map((n) => [n, { type: ['string', 'null'] }])),
  required: [...FIELD_NAMES],
  additionalProperties: false,
}

export class OcrError extends Error {
  constructor(public kind: 'configuration' | 'unreadable' | 'provider', public usage: Usage = NO_USAGE,
    public model: string | null = null) { super(kind) }
}

export async function readTaxDocument(image: Buffer, mime: string): Promise<{ fields: Fields; usage: Usage; model: string }> {
  let read
  try {
    read = await readImage({
      providers: providerChain(process.env.TAXFLOW_OCR_PROVIDERS), prompt: PROMPT,
      image: image.toString('base64'), mime, schema: SCHEMA, detail: 'high', maxTokens: 300, timeoutMs: 25_000,
    })
  } catch (e) {
    if (e instanceof VisionError) throw new OcrError(e.kind, e.usage, e.model)
    throw new OcrError('provider')
  }
  // A billed answer that cannot be used still costs tokens: carry them on the error too.
  let parsed: unknown
  try { parsed = JSON.parse(read.text) } catch { throw new OcrError('unreadable', read.usage, read.model) }
  const fields = cleanFields(parsed)
  if (FIELD_NAMES.every((n) => fields[n] === null)) throw new OcrError('unreadable', read.usage, read.model)
  return { fields, usage: read.usage, model: read.model }
}
