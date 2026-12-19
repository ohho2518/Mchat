# แผน: OCR หลาย Engine (Claude Vision + OCR.space)

> สถานะ: **แผน — ยังไม่ implement**
> เขียนเมื่อ 2026-07-13

---

## 1. สถานะปัจจุบัน

| หัวข้อ | ค่า |
|---|---|
| Engine เดียว | OpenAI `gpt-4o-mini` (vision) |
| เรียกแบบ | `fetch()` ตรงไปที่ `api.openai.com/v1/chat/completions` |
| ไฟล์ | `src/app/api/parser/ocr/route.ts` |
| พารามิเตอร์ | `detail: 'auto'`, `max_tokens: 200`, timeout 20s |
| Context ที่ส่งเข้า prompt | ชื่อ Account ของ user + top-50 `MerchantProfile` |
| Output | `{ text, holderName }` → ส่งต่อให้ rule-based parser |
| Guard | rate limit 10/นาที/user, mime allowlist, base64 ≤ 20MB, quota + credits |

**ข้อดีของของเดิมที่ต้องรักษาไว้:** prompt มี domain context (ชื่อบัญชี + merchant library) และมี learning loop (user แก้ → admin apply → `MerchantProfile` → prompt ครั้งหน้าแม่นขึ้น) — engine ใหม่ต้องได้ context ชุดเดียวกัน ไม่งั้นจะแม่นน้อยลงทั้งที่โมเดลเก่งกว่า

---

## 2. เป้าหมาย

1. เพิ่มความแม่นยำของการอ่านสลิป/ใบเสร็จภาษาไทย
2. ได้ **confidence สัญญาณจริง** — รู้ว่าเมื่อไหร่ควรเด้ง `OcrReviewModal` ให้ user ตรวจ ไม่ใช่เดาจาก rule-based อย่างเดียว
3. มี fallback เมื่อ engine ใดล่ม (ตอนนี้ OpenAI ล่ม = OCR ตายทั้งระบบ)
4. คุมต้นทุนต่อรูปได้

---

## 3. Engine ที่จะเพิ่ม

### 3.1 Claude Vision (Anthropic)

- SDK: `@anthropic-ai/sdk` (มี `ANTHROPIC_API_KEY` อยู่ใน `.env.example` แล้วตั้งแต่แรก)
- เรียกผ่าน `client.messages.create()` — image block เป็น base64 + text block (prompt เดิม re-use ได้)

**เลือกโมเดล — ต้องตัดสินใจ (ดูตาราง):**

| Model ID | ราคา input/output ต่อ 1M tok | ภาพความละเอียดสูงสุด | เหมาะกับ |
|---|---|---|---|
| `claude-haiku-4-5` | $1 / $5 | 1568px (ด้านยาว) | ถูกที่สุด แต่ **ไม่รองรับ high-res vision** — สลิป portrait ยาว ๆ อาจเจอปัญหาเดิมที่เพิ่งแก้ไป |
| `claude-sonnet-5` | $3 / $15 (intro $2/$10 ถึง 31 ส.ค. 2026) | **2576px** | ✅ **แนะนำ** — high-res vision, คุณภาพใกล้ Opus |
| `claude-opus-4-8` | $5 / $25 | 2576px | เกินจำเป็นสำหรับ OCR สลิป |

> ⚠️ **ข้อควรระวัง:** high-res image กินได้ถึง ~4,784 image tokens/รูป (เทียบกับ ~1,600 ของรุ่นเก่า) — ประมาณ 3 เท่า ต้องวัด cost จริงด้วย `count_tokens` ก่อนเปิดใช้เต็มรูปแบบ
>
> ⚠️ **`detail: 'low'|'auto'` เป็นพารามิเตอร์ของ OpenAI เท่านั้น** — Claude ไม่มี ต้องคุมด้วยการ resize ฝั่ง client แทน (ซึ่ง `SlipUploadButton` ทำอยู่แล้ว)

**จุดแข็งที่คาดหวัง:** Claude อ่านภาษาไทยและ layout ของเอกสารได้ดี + ทำตาม prompt rule ที่ซับซ้อน (เช่น Rule 0 ของเป๋าตัง, กติกาแยกผู้โอน/ผู้รับ) ได้เคร่งครัดกว่า

### 3.2 OCR.space

- REST API ธรรมดา (`POST https://api.ocr.space/parse/image`) — ไม่ต้องลง SDK
- Free tier: 25,000 req/เดือน (จำกัดขนาดไฟล์ ~1MB — **ต้อง resize/compress ก่อนส่ง**)
- คืน **raw text อย่างเดียว** ไม่เข้าใจความหมาย → ต้องเอา text ที่ได้ไปให้ LLM หรือ rule-based parser ตีความต่อ

> 🔴 **ต้อง spike ก่อน (blocker):** ต้องยืนยันว่า OCR.space **อ่านภาษาไทยได้จริง** — Engine 1 มี language list ที่ไม่ครอบคลุมไทย, Engine 2 เป็นแบบ language-agnostic ต้องทดสอบด้วยสลิปจริง 10–20 ใบก่อนตัดสินใจลงแรง ถ้าอ่านไทยไม่ออก **ให้ตัด OCR.space ทิ้งจากแผนทันที** แล้วใช้ Claude เป็น engine ที่สองแทน

**บทบาทที่เหมาะ (ถ้าผ่าน spike):** เป็น **cross-check ตัวเลข** — ดึง raw text มาหา pattern จำนวนเงิน (`\d{1,3}(,\d{3})*\.\d{2}`) แล้วเทียบกับยอดที่ LLM อ่านได้ ถ้าตรง = มั่นใจ ถ้าไม่ตรง = เด้งให้ user ตรวจ ราคาถูกมาก (ฟรี) และเป็น engine คนละชนิด (traditional OCR ไม่ใช่ LLM) จึงพลาดคนละแบบ ซึ่งเป็นคุณสมบัติที่ดีของ ensemble

---

## 4. สถาปัตยกรรมที่เสนอ

### 4.1 แยก engine ออกเป็น adapter

```
src/lib/ocr/
  types.ts          ← OcrEngine interface, OcrResult, OcrEngineName
  prompt.ts         ← buildPrompt() ย้ายออกจาก route (ใช้ร่วมกันทุก LLM engine)
  openai.ts         ← engine: gpt-4o-mini (ของเดิม)
  claude.ts         ← engine: claude-sonnet-5
  ocrspace.ts       ← engine: OCR.space (raw text)
  consensus.ts      ← รวมผล + คำนวณ confidence
  index.ts          ← runOcr() — orchestrator
```

```ts
// types.ts (ร่าง)
export type OcrResult = {
  engine: OcrEngineName
  text: string
  holderName?: string | null
  amount?: number | null      // ดึงจาก text ด้วย regex สำหรับ cross-check
  latencyMs: number
  costUsd?: number
  error?: string
}
```

`route.ts` เหลือหน้าที่แค่: auth → rate limit → quota → validate input → เรียก `runOcr()` → บันทึก → return
(**สอดคล้องกับ coding rule เดิม: business logic ห้ามอยู่ใน API route**)

### 4.2 โหมดการทำงาน (ตั้งค่าได้ ไม่ hardcode)

| โหมด | พฤติกรรม | ต้นทุน |
|---|---|---|
| `single` | engine เดียว (ของเดิม) — default สำหรับ FREE plan | 1x |
| `fallback` | ยิง primary ก่อน ถ้า error/timeout ค่อยยิง secondary | ~1x |
| `consensus` | ยิง 2 engine **ขนานกัน** (`Promise.allSettled`) แล้วเทียบผล | 2x (latency ไม่เพิ่ม) |

เก็บใน `SiteSetting` (`ocr:mode`, `ocr:primary`, `ocr:secondary`) → admin ปรับได้จากหน้า Train OCR โดยไม่ต้อง deploy

**เสนอ:** ให้ `consensus` เป็นสิทธิ์ของ PRO/MAX (ขายเป็น feature "OCR แม่นยำสูง") และ FREE ใช้ `single` — ทำให้ต้นทุนที่เพิ่มมีที่มาของรายได้รองรับ

### 4.3 Consensus logic

```
ถ้า amount ตรงกัน  AND  holderName ตรงกัน (normalize แล้ว)
   → confidence = high  → ข้าม OcrReviewModal ได้เลย (UX ดีขึ้น เร็วขึ้น)
ถ้า amount ตรงกัน  แต่ holderName ต่าง
   → confidence = medium → แสดงผลของ primary + เด้ง review
ถ้า amount ต่างกัน
   → confidence = low → เด้ง review + ไฮไลต์ช่องจำนวนเงินสีแดง + แสดงทั้ง 2 ค่าให้เลือก
```

จุดขายจริงของข้อนี้: **ไม่ใช่แค่ "แม่นขึ้น" แต่คือ "ระบบรู้ตัวว่าเมื่อไหร่ไม่ควรมั่นใจ"** ซึ่งมีค่ากับ UX มากกว่า เพราะทุกวันนี้ user ต้องกดยืนยันทุกใบเหมือนกันหมด ไม่ว่าระบบจะมั่นใจแค่ไหน

---

## 5. DB Schema ที่ต้องเพิ่ม

```prisma
model OcrRun {                        // ใหม่ — เก็บผลทุก engine ไว้เทียบ/วัดผล
  id          String   @id @default(uuid())
  userId      String
  mode        String   // single | fallback | consensus
  agreement   String   // high | medium | low | n/a
  results     Json     // OcrResult[] ของทุก engine
  chosen      String   // engine ที่เอาผลไปใช้
  totalCostUsd Decimal? @db.Decimal(10, 6)
  createdAt   DateTime @default(now())

  user        User     @relation(fields: [userId], references: [id])
  @@index([userId, createdAt])
}
```

จำเป็นเพราะ: ต้องมีข้อมูลไว้ตอบคำถามว่า **"engine ไหนแม่นกว่ากันจริงบนสลิปไทย"** ก่อนจะตัดสินใจสลับ primary — เดาไม่ได้ ต้องวัด

---

## 6. Env Vars ที่ต้องเพิ่ม

```env
ANTHROPIC_API_KEY="sk-ant-..."     # มีใน .env.example แล้ว แต่ยังไม่ได้ใช้จริง
OCRSPACE_API_KEY="..."             # (ถ้าผ่าน spike)
```

---

## 7. แผนงานเป็นเฟส

### Phase 0 — วัดของเดิมก่อน (ครึ่งวัน) ⬅️ **ทำก่อนเสมอ**
- Query ตาราง `OcrCorrection` ที่มีอยู่แล้ว → หา error pattern: พลาดยอดเงิน? ชื่อ? วันที่? ธนาคารไหนบ่อยสุด?
- สร้าง **golden set**: สลิปจริง 30–50 ใบ + คำตอบที่ถูกต้อง (จาก correction ที่ admin apply แล้ว)
- วัด baseline accuracy ของ `gpt-4o-mini` ปัจจุบัน
> **ถ้าข้ามขั้นนี้ = ไม่มีทางรู้ว่าที่ทำไปทั้งหมดดีขึ้นจริงไหม**

### Phase 1 — Refactor เป็น adapter (1 วัน)
- แยก `src/lib/ocr/*` ตามข้อ 4.1, ย้าย `buildPrompt()` ออกจาก route
- **พฤติกรรมต้องเหมือนเดิม 100%** (mode = `single`, engine = openai) → parser test 44/44 ต้องยังผ่าน

### Phase 2 — Claude engine (1 วัน)
- ลง `@anthropic-ai/sdk`, เขียน `claude.ts` (`claude-sonnet-5`)
- เพิ่มแท็บ **"เทียบ Engine"** ใน `/admin/train-ocr` — อัปโหลดสลิป 1 ใบ → ยิงทุก engine ขนานกัน → แสดงผลเทียบกันเป็นคอลัมน์ + latency + cost
- รัน golden set ทั้ง 2 engine → ได้ตัวเลขจริงว่าใครแม่นกว่า

### Phase 3 — OCR.space spike (ครึ่งวัน) — **มี gate**
- ทดสอบภาษาไทยด้วยสลิปจริง 10–20 ใบ ผ่านหน้า "เทียบ Engine"
- ❌ อ่านไทยไม่ออก → **ตัดทิ้ง** ข้ามไป Phase 4 โดยใช้ openai + claude เป็นคู่ consensus
- ✅ อ่านออก → เขียน `ocrspace.ts` เป็น amount cross-checker

### Phase 4 — Consensus + confidence (1–2 วัน)
- `consensus.ts` + `OcrRun` model + gate ตาม plan
- `OcrReviewModal`: ถ้า `agreement = low` → ไฮไลต์จำนวนเงิน + ให้เลือกระหว่างค่าที่ต่างกัน; ถ้า `high` → ข้าม modal ไปเลย

### Phase 5 — Admin control (ครึ่งวัน)
- หน้า Train OCR: สลับ mode/primary/secondary ได้ (เก็บใน `SiteSetting`)
- Dashboard: agreement rate, cost/รูป, accuracy ต่อ engine (จาก `OcrRun`)

---

## 8. ต้นทุน — ต้องวัดจริง อย่าเดา

ทั้ง image tokens ของ Claude high-res (สูงได้ถึง ~4,784 tok/รูป) และ token ของ gpt-4o-mini ขึ้นกับขนาดภาพที่ resize มา — **ตัวเลขที่ประมาณจากสูตรมักคลาดเคลื่อน**

**ให้วัดจริงใน Phase 2:** log `usage` ของทุก request ลง `OcrRun.totalCostUsd` แล้วดูค่าเฉลี่ยจากสลิปจริง 50 ใบ ก่อนตัดสินใจว่า consensus mode คุ้มไหม และควรตั้งราคา credit pack ใหม่หรือเปล่า

ตัวแปรที่คุมต้นทุนได้:
1. **resize ฝั่ง client ให้เล็กลง** — ลด image tokens ตรง ๆ (แต่ระวังพังเรื่องสลิป portrait ที่เพิ่งแก้ไป)
2. ใช้ `claude-haiku-4-5` แทน sonnet (ถูกกว่า 3 เท่า) — **แต่ไม่มี high-res vision** ต้องทดสอบกับสลิป portrait ก่อน
3. เปิด consensus เฉพาะ PRO/MAX

---

## 9. ความเสี่ยง

| ความเสี่ยง | ผลกระทบ | การรับมือ |
|---|---|---|
| OCR.space อ่านไทยไม่ออก | เสียเวลาเปล่า | Phase 3 เป็น gate — spike ก่อน commit |
| Claude ไม่ได้แม่นกว่า gpt-4o-mini จริง | จ่ายแพงขึ้นฟรี ๆ | Phase 0 golden set + Phase 2 วัดเทียบ ก่อนสลับ primary |
| ต้นทุนพุ่งจาก consensus | กำไรหาย | จำกัด consensus ไว้ที่ PRO/MAX + log cost ทุก request |
| `claude-haiku-4-5` ไม่มี high-res | สลิป portrait พังซ้ำรอยเดิม | ถ้าเลือก haiku ต้องทดสอบสลิปแนวตั้งเป็นพิเศษ |
| Latency เพิ่ม | UX แย่ลง | ยิงขนานด้วย `Promise.allSettled` — latency = ตัวที่ช้าสุด ไม่ใช่ผลรวม |

---

## 10. สิ่งที่ต้องตัดสินใจก่อนเริ่ม

1. **Claude model:** `claude-sonnet-5` (แนะนำ — high-res) หรือ `claude-haiku-4-5` (ถูกกว่า 3x แต่ 1568px)?
2. **บทบาทของ Claude:** เป็น primary แทน gpt-4o-mini เลย หรือเป็น second opinion ใน consensus?
3. **Consensus เปิดให้ใคร:** ทุก plan หรือเฉพาะ PRO/MAX?
