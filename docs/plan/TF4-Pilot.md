# TF4 · ทดลองเปิดบริการกับกลุ่มนำร่องและซ้อมปิดโมดูล

อ้างอิง [แผนส่งต่อ](MChat-TaxFlow-DEV-Handoff-20261217.md) แถว TF4 · ต่อจาก [TF3](TF3-Annual.md) · ทำและทดสอบใน Local Staging เท่านั้น ยังไม่ได้ deploy

**สถานะ (2026-12-18):** โค้ดเสร็จใน branch `tf/taxflow-tf1-tf4` (ยังไม่ push/merge) · Local Staging 98 PASS · รีวิว Codex 7 รอบ รอบ 7 [ผ่านเกณฑ์ปิดรีวิว](CODEX-REVIEW-d12388a-52853ac-20261218.md) · รอ TF3-REVIEW, TF4-OCR-DECIDE และคำสั่ง TF4-GO จากเจ้าของ

## การตัดสินใจของเจ้าของ

1. (2026-12-17) กลุ่มนำร่อง → แอดมินเพิ่มหรือถอดรายคนในหน้า admin เก็บใน DB (ไม่ต้อง deploy ใหม่) มีบันทึกว่าใครเพิ่มหรือถอดเมื่อไร
2. (2026-12-17, ปรับ 2026-12-18) สิทธิ์แพ็กเกจช่วงนำร่อง → PRO และ MAX FREE ได้ 403 upgrade · OCR เอกสารภาษีมีโควต้าของตัวเอง แยกจากสลิป: **Pro 20 · Max 100 ต่อเดือน เกินใช้ 2 เครดิต/เอกสาร**
3. (2026-12-17, ปรับ 2026-12-18) ต้นทุน OCR → เก็บ token เข้า/ออกและต้นทุนต่องาน (ไม่เก็บเนื้อหา) ราคาต่อรุ่นอยู่ในโค้ด `src/lib/ocr/prices.ts` (ไม่ใช่ env) คิดตอนผู้ให้บริการตอบตามรุ่นที่ตอบจริง
4. (2026-12-17) ผู้ให้บริการ OCR → รองรับ OpenAI / Claude / Gemini เลือกลำดับด้วย env (ดู [TF4-COST-OCR](TF4-COST-OCR.md))
5. (2026-12-18) เกณฑ์ปิดรีวิว → บล็อก merge เฉพาะ P1/P2 ที่กระทบเงิน เครดิต/โควต้า สิทธิ์ หรือข้อมูลผู้ใช้ ข้อพบอื่นเก็บใน TODO `TF4-PILOT-FOLLOWUP`

## แผนย่อย

| รหัส | งาน | สถานะ |
|---|---|---|
| TF4.1 | ประตูกลุ่มนำร่อง: ตาราง TaxPilot, ทุก route ภาษีตอบ 403 `pilot`, คิวซิงก์ของคนนอกกลุ่มถูกพัก, หน้า admin เพิ่ม/ถอด | ผ่าน Local Staging |
| TF4.2 | ตรวจสิทธิ์แพ็กเกจตาม PROTOCOL-001 กับบัญชีเดิมและบัญชีสมัครใหม่: free / pro / หมดอายุ / subscription active / max | ผ่าน Local Staging |
| TF4.3 | ต้นทุน OCR ต่อรายการสำเร็จ: token และต้นทุนต่องาน (รวมงานล้มเหลวที่ผู้ให้บริการคิดเงิน) แยกตามรุ่น + สรุปในหน้า admin | ผ่าน Local Staging |
| TF4.4 | ซ้อมปิดโมดูล: ปิดเฉพาะภาษีรายปี / ปิดทั้งโมดูล / เปิดกลับ ส่งรายการค้างครั้งเดียว ข้อมูลไม่หาย | ผ่าน Local Staging |
| TF4-COST | วัด OCR กับผู้ให้บริการจริง 24 ภาพจำลอง: gpt-4o-mini ถูกครบ 1/24 · Claude Sonnet 5.5 24/24 (~$0.0105/ภาพ) · Gemini ถูกเมื่อตอบได้แต่ติดโควต้า/ช้า | เสร็จ · [รายงาน](TF4-COST-OCR.md) |
| TF4-OCR-PROVIDERS | ผู้ให้บริการหลายราย ส่งต่อเมื่อล้ม ใช้ทั้ง OCR สลิปและเอกสารภาษี | ผ่าน Local Staging |
| TF4-QUOTA | โควต้า OCR เอกสารภาษีแยกจากสลิป | ผ่าน Local Staging |
| TF4-OCR-DECIDE | ตั้งลำดับผู้ให้บริการและ key ใน production · รุ่นแทน gpt-4o-mini | รอเจ้าของ |
| TF4-GO | เปิดจริงกับกลุ่มนำร่อง (merge + migration + deploy + เพิ่มรายชื่อ) | รอเจ้าของสั่ง · ต้องผ่าน TF3-REVIEW ก่อนจึงจะเห็นตัวเลขภาษี |
| TF4-PILOT-FOLLOWUP | ข้อพบรีวิวที่ไม่บล็อก (P3 แยกข้อมูลจำลองใน `ocr_stats_db.test.ts`) | ทำช่วง pilot |

## พฤติกรรม

### กลุ่มนำร่องและสิทธิ์
- ลำดับตรวจ: session → เปิด flag → **อยู่ในกลุ่มนำร่อง** → แผน PRO/MAX ที่มีผลจริง (effectivePlan) → เชื่อมพื้นที่แล้ว
- คนนอกกลุ่ม: `/api/taxflow`, documents, evidence, months, annual ตอบ 403 `{error:'pilot'}` หน้า /tax บอกว่าเปิดให้กลุ่มนำร่องก่อน · **พักซิงก์และยกเลิกการเชื่อมต่อทำได้เสมอ**
- ถอดออกจากกลุ่ม: รายการใหม่ยังบันทึกใน MChat ตามปกติ คิวซิงก์ถูกพัก (attempts = MAX ไม่นับเป็นความล้มเหลว) ข้อมูลใน TaxFlow ไม่ถูกแตะ · เพิ่มกลับ: ส่งรายการค้างทันทีหนึ่งครั้ง (ยังตรวจแผนรายการต่อรายการ)
- `TAXFLOW_PILOT_ONLY` ค่าเริ่มต้นเปิด (ค่าใด ๆ ที่ไม่ใช่ `"false"` = จำกัดกลุ่ม) · ตั้ง `"false"` เมื่อขยายให้ทุกคนที่มี PRO/MAX
- ปิดเดือน (TF2.4) ตอบ 409 `pending-sync` ถ้า connection นั้นมีคิวค้าง **เดือนใดก็ได้** (รายการย้ายเดือนกระทบทั้งสองเดือน)

### โควต้าและเครดิต OCR เอกสารภาษี
- งานละหนึ่งแถว `TaxOcrJob` unique (userId, documentId) → หักครั้งเดียวต่องาน ขอซ้ำ/พร้อมกันไม่หักเพิ่ม
- หัก `UsageQuota.taxOcrCount` ก่อน (Pro 20 · Max 100 ต่อเดือน เวลาไทย) เกินแล้วหัก 2 เครดิต (`TAX_OCR_CREDIT_COST`) · `TaxOcrJob.charge` = `tax-quota` | `credits:N` | `none` (ค่าเดิม `quota`/`credit` คืนเข้าโควต้าสลิป/1 เครดิต)
- ล้มเหลวหรืออ่านไม่ได้ → คืนสิทธิ์ใน transaction เดียวกับการปิดงาน · งานค้าง (running > 2 นาที) ถูกปิดและคืนสิทธิ์ใน transaction แยกก่อนหักใหม่ (คืนแล้วไม่หายแม้รอบใหม่หักไม่ได้)
- โควต้าสลิป (`ocrCount`) ไม่ถูกแตะ

### ผู้ให้บริการ OCR (`src/lib/ocr/vision.ts`)
- `TAXFLOW_OCR_PROVIDERS` (เอกสารภาษี) และ `OCR_PROVIDERS` (สลิป) เช่น `"claude,gemini,openai"` ว่าง = `openai` · ตัวแรกล้ม/ปฏิเสธ/ไม่มี key → ตัวถัดไป
- รุ่นที่ขอ: openai `gpt-4o-mini` · claude `claude-sonnet-5-5` · gemini `gemini-3.6-flash`
- **ค่าเริ่มต้น openai ไม่ควรใช้เปิด pilot** (ถูกครบ 1/24 ใน TF4-COST)

### ต้นทุน OCR (`src/lib/ocr/prices.ts`, `src/lib/taxOcrJob.ts`, `src/lib/taxOcrStats.ts`)
- ทุกครั้งที่ผู้ให้บริการคิดเงิน (รวมคำตอบอ่านไม่ได้และ retry) บวก `inputTokens/outputTokens/costMicros` (US$ × 1,000,000) เข้างาน
- ราคาตามรุ่นที่ผู้ให้บริการ **รายงานว่าตอบจริง** หาด้วย `priceKey()`: ชื่อใน `PRICES` หรือ snapshot ที่ยืนยันกับเอกสารผู้ให้บริการแล้วใน `SNAPSHOTS` (ตอนนี้ `gpt-4o-mini-2024-07-18`) ตรวจด้วย `Object.hasOwn` · ชื่ออื่นไม่เดาราคา
- ราคาปัจจุบัน (US$/1M token เข้า/ออก): gpt-4o-mini 0.15/0.60 · claude-sonnet-5-5 และ claude-sonnet-5 2/10 · gemini-3.6-flash 0.75/3.75 และ **1.5/7.5 ตั้งแต่ 2027-01-01**
- ไม่พบราคา → `costUnpriced = true` (ติดถาวรในงาน) + เก็บชื่อใน `unpricedModels` ไม่ซ้ำ สูงสุด 20 ชื่อต่องาน เกิน → `unpricedModelsTruncated`
- คำตอบไม่ระบุชื่อรุ่น → คิดราคาตามรุ่นที่ขอ และตั้ง `modelAssumed = true` (ต้นทุนเป็นประมาณการ)
- `TaxOcrJob.model` = รุ่นสุดท้ายที่ตอบ
- สำเร็จ = status done และส่งถึง TaxFlow แล้ว · ต้นทุนต่อรายการสำเร็จ = ต้นทุนรวมของเดือน ÷ จำนวนสำเร็จ · เดือน = เดือนโควต้าที่หัก (เวลาไทย)
- รายงานคำนวณใน `ocrStats()` ใน transaction RepeatableRead เดียว อ่านงานที่ขาดราคาทุกแถวของเดือนทีละ 1,000 ด้วย `id > lastId`

## API (admin เท่านั้น: ADMIN_EMAIL + IP gate ใน proxy.ts)

- `GET /api/admin/taxflow?month=YYYY-MM` → `{ pilotOnly, members[], ocr }`
  - `ocr`: `month, jobs, done, failed, success, inputTokens, outputTokens, costUsd, costPerSuccessUsd`
  - `byModel[]`: `{ model (null = ไม่มีผู้ให้บริการตอบ), jobs, success, inputTokens, outputTokens, costUsd, costPerSuccessUsd }` จัดตามรุ่นสุดท้ายของงาน
  - `unpricedJobs` (งานที่ต้นทุนไม่ครบ) · `unpricedModels[]` `{model, jobs}` 20 อันดับแรก (จำนวนงานมาก→น้อย แล้วตามชื่อ) · `unpricedModelNames` (ชื่อทั้งหมดของเดือน) · `unpricedTruncatedJobs` · `assumedJobs`
  - month ผิดรูปแบบ → 400
- `POST /api/admin/taxflow` (ต้องมี Origin) `{action:'add', email}` หรือ `{action:'remove', userId}` · อีเมลไม่พบ 404 · ถอดซ้ำ 404 · body ผิด 400
- หน้า admin แสดงชื่อรุ่นเป็นข้อความเท่านั้น แจ้งเมื่อต้นทุนไม่ครบ/เป็นประมาณการ และ "แสดง 20 จาก N ชื่อ"

## ติดตั้งและย้อนกลับ

1. สำรองฐาน MChat และตรวจประวัติ `_prisma_migrations` ของฐานเป้าหมาย แล้วรัน migration ที่ยังไม่มี เรียงตามชื่อ (เพิ่มอย่างเดียวทั้งหมด):
   - TF1–TF2: `20261217000100_taxflow_connection` → `000200_taxflow_outbox` → `000300_taxflow_trigger` → `000400_taxflow_lease` → `000500_tax_ocr_job`
   - TF4: `20261217000600_tf4_pilot` → `20261218000000_tf4_ocr_providers` → `000100_tf4_tax_ocr_quota` → `000200_tf4_ocr_cost_unpriced` → `000300_tf4_ocr_model_tracking` → `000400_tf4_ocr_names_cap`
   - `20261218000000` เติม `model = 'gpt-4o-mini'` และ `costMicros` ให้งานเก่าที่มี token
2. ตั้ง env MChat (ดู `.env.example`):
   - `TAXFLOW_PILOT_ONLY="true"`
   - `TAXFLOW_OCR_PROVIDERS` (แนะนำ `"claude,gemini,openai"`) + `ANTHROPIC_API_KEY` / `GEMINI_API_KEY` / `OPENAI_API_KEY` ตามที่ใช้ · `OCR_PROVIDERS` ถ้าจะเปลี่ยน OCR สลิปด้วย
   - ไม่มี env ราคาแล้ว — ก่อนเปิดตรวจราคาใน `src/lib/ocr/prices.ts` กับหน้าราคาผู้ให้บริการ ณ วันเปิด
3. ลำดับเปิด: migration ทั้งสองฝั่ง (ดู TF1–TF3) → env → deploy → แอดมินเพิ่มรายชื่อนำร่อง → ผู้ใช้เชื่อมพื้นที่เอง
4. ปิดฉุกเฉิน (ซ้อมแล้ว):
   - เฉพาะภาษีรายปี: `TAXFLOW_ANNUAL_ENABLED="false"` → annual 404 ส่วนอื่นใช้ได้
   - ทั้งโมดูล: `TAXFLOW_ENABLED="false"` แล้ว redeploy/restart → ทุก route ภาษี 404 แชท/บันทึก/dashboard ใช้ได้ คิวเก็บรายการไว้โดยไม่ส่ง
   - เปิดกลับ: ตั้ง `"true"` → ผู้ใช้กด "ซิงก์ตอนนี้" หรือ cron ส่งรายการค้าง ส่งครั้งเดียวไม่ซ้ำ เอกสารและการปิดเดือนเดิมครบ
   - รายคน: ถอดออกจากกลุ่มนำร่องในหน้า admin (ไม่ต้อง deploy)
   - เปลี่ยนผู้ให้บริการ OCR: แก้ลำดับใน env แล้ว restart (ไม่ต้องแก้โค้ด)
5. ย้อน schema (ถ้าจำเป็นจริง ๆ, deploy โค้ดก่อน TF4 ก่อน แล้วย้อนจากตัวล่าสุด):
   ```sql
   ALTER TABLE "TaxOcrJob" DROP COLUMN "unpricedModelsTruncated";               -- 20261218000400
   ALTER TABLE "TaxOcrJob" DROP COLUMN "unpricedModels", DROP COLUMN "modelAssumed"; -- 000300
   ALTER TABLE "TaxOcrJob" DROP COLUMN "costUnpriced";                          -- 000200
   ALTER TABLE "UsageQuota" DROP COLUMN "taxOcrCount";                          -- 000100
   ALTER TABLE "TaxOcrJob" DROP COLUMN "costMicros", DROP COLUMN "model";       -- 20261218000000
   DROP TABLE "TaxPilot";
   ALTER TABLE "TaxOcrJob" DROP COLUMN "inputTokens", DROP COLUMN "outputTokens"; -- 20261217000600
   ```
   แล้วลบแถวที่ตรงกันใน `_prisma_migrations` · โควต้าเอกสารภาษีที่หักไปแล้วจะหายเมื่อลบ `taxOcrCount`

## ทดสอบ

- `npx tsx tests/tf4/ocr_providers.test.ts` — chain ผู้ให้บริการ ราคา ชื่อรุ่น การแสดงผลหน้า admin (ไม่เรียกผู้ให้บริการจริง)
- `tests/tf0/staging/stage.py` — Local Staging ทั้งชุด TF0–TF4 รวมซ้อม migration (`ocr_check.py`, `pilot_check.py` ฯลฯ) และ `tests/tf4/ocr_stats_db.test.ts` กับ PostgreSQL จริงของ staging · ล่าสุด 98 PASS
- รายงานรีวิว: `docs/plan/CODEX-REVIEW-*-20261218.md` (7 รอบ)

## สิ่งที่ยังไม่ได้ทำ / ต้องทำก่อนเปิดจริง

- TF3-REVIEW ผู้เชี่ยวชาญภาษีลงนามกฎ 2569 (ไม่อย่างนั้นภาษีรายปีแสดงแค่ข้อมูลและสูตร)
- TF4-OCR-DECIDE ตั้งลำดับผู้ให้บริการและ key ใน production · OpenAI ยุติ gpt-4o-mini **2027-01-14** ต้องเลือกรุ่นแทน ทดสอบ OCR สลิปและภาษี และเพิ่มราคาใน `prices.ts` ก่อนวันนั้น · ช่วง pilot ดูชื่อรุ่นที่ตอบจริงและ `unpricedJobs` แล้วเพิ่ม `SNAPSHOTS` ที่ยืนยันแล้ว
- private object storage สำหรับไฟล์เอกสารใน production
- ฝั่ง TaxFlow: ตรวจ revision ร่วมระหว่างนับคิวกับสร้าง snapshot ตอนปิดเดือน · ย้าย `/tax/calculate` ของ TaxFlow web มาใช้ประตูรับรองกฎเดียวกัน
- push/merge branch `tf/taxflow-tf1-tf4` → `master` (รอเจ้าของสั่ง)
