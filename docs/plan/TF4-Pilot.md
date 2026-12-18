# TF4 · ทดลองเปิดบริการกับกลุ่มนำร่องและซ้อมปิดโมดูล

อ้างอิง [แผนส่งต่อ](MChat-TaxFlow-DEV-Handoff-20261217.md) แถว TF4 · ต่อจาก [TF3](TF3-Annual.md) · ทำและทดสอบใน Local Staging เท่านั้น ยังไม่ได้ deploy

## การตัดสินใจของเจ้าของ (2026-12-17)

1. กลุ่มนำร่อง → แอดมินเพิ่มหรือถอดรายคนในหน้า admin เก็บใน DB (ไม่ต้อง deploy ใหม่) มีบันทึกว่าใครเพิ่มหรือถอดเมื่อไร
2. สิทธิ์แพ็กเกจช่วงนำร่อง → PRO และ MAX (เหมือนเดิม) FREE ได้ 403 upgrade · OCR เอกสารภาษีหักจากโควต้าของตัวเอง แยกจากสลิป (2026-12-18: Pro 20 · Max 100 ต่อเดือน เกินใช้ 2 เครดิต/เอกสาร)
3. ต้นทุน OCR → เก็บจำนวน token เข้า/ออกต่องาน (ไม่เก็บเนื้อหา) หน้า admin สรุปต้นทุนต่อเดือนและต่อรายการที่สำเร็จ ราคาต่อ token ตั้งใน env

## แผนย่อย

| รหัส | งาน | สถานะ |
|---|---|---|
| TF4.1 | ประตูกลุ่มนำร่อง: ตาราง TaxPilot, ทุก route ภาษีตอบ 403 `pilot`, คิวซิงก์ของคนนอกกลุ่มถูกพัก, หน้า admin เพิ่ม/ถอด | ผ่าน Local Staging |
| TF4.2 | ตรวจสิทธิ์แพ็กเกจตาม PROTOCOL-001 กับบัญชีเดิมและบัญชีสมัครใหม่: free / pro / หมดอายุ / subscription active / max | ผ่าน Local Staging |
| TF4.3 | ต้นทุน OCR ต่อรายการสำเร็จ: token ต่องาน (รวมงานล้มเหลวที่ผู้ให้บริการคิดเงิน) + สรุปในหน้า admin | ผ่าน Local Staging · วัดกับผู้ให้บริการจริงแล้ว [TF4-COST-OCR](TF4-COST-OCR.md) |
| TF4.4 | ซ้อมปิดโมดูล: ปิดเฉพาะภาษีรายปี / ปิดทั้งโมดูล / เปิดกลับ ส่งรายการค้างครั้งเดียว ข้อมูลไม่หาย | ผ่าน Local Staging |
| TF4-GO | เปิดจริงกับกลุ่มนำร่อง (deploy + migration + เพิ่มรายชื่อ) | รอเจ้าของสั่ง · ต้องผ่าน TF3-REVIEW ก่อนจึงจะเห็นตัวเลขภาษี |

## พฤติกรรม

- ลำดับตรวจ: session → เปิด flag → **อยู่ในกลุ่มนำร่อง** → แผน PRO/MAX ที่มีผลจริง (effectivePlan) → เชื่อมพื้นที่แล้ว
- คนนอกกลุ่ม: `/api/taxflow`, documents, evidence, months, annual ตอบ 403 `{error:'pilot'}` หน้า /tax บอกว่าเปิดให้กลุ่มนำร่องก่อน · **พักซิงก์และยกเลิกการเชื่อมต่อทำได้เสมอ**
- ถอดออกจากกลุ่ม: รายการใหม่ยังบันทึกใน MChat ตามปกติ คิวซิงก์ถูกพัก (attempts = MAX ไม่นับเป็นความล้มเหลว) ข้อมูลใน TaxFlow ไม่ถูกแตะ · เพิ่มกลับ: ส่งรายการค้างทันทีหนึ่งครั้ง (ยังตรวจแผนรายการต่อรายการ)
- `TAXFLOW_PILOT_ONLY` ค่าเริ่มต้นเปิด (ค่าใด ๆ ที่ไม่ใช่ `"false"` = จำกัดกลุ่ม) · ตั้ง `"false"` เมื่อขยายให้ทุกคนที่มี PRO/MAX
- ต้นทุน OCR: `TaxOcrJob.inputTokens/outputTokens` บวกสะสมทุกครั้งที่เรียกผู้ให้บริการ (รวมคำตอบที่อ่านไม่ได้) · สำเร็จ = status done และส่งถึง TaxFlow แล้ว · ต้นทุนต่อรายการสำเร็จ = ต้นทุนรวมของเดือน ÷ จำนวนสำเร็จ · เดือน = เดือนโควต้าที่หัก (เวลาไทย)

## API (admin เท่านั้น: ADMIN_EMAIL + IP gate ใน proxy.ts)

- `GET /api/admin/taxflow?month=YYYY-MM` → `{ pilotOnly, members[], ocr{ month, jobs, done, failed, success, inputTokens, outputTokens, costUsd, costPerSuccessUsd } }` ราคาไม่ได้ตั้ง → cost เป็น null
- `POST /api/admin/taxflow` (ต้องมี Origin) `{action:'add', email}` หรือ `{action:'remove', userId}` · อีเมลไม่พบ 404 · ถอดซ้ำ 404 · body ผิด 400

## ติดตั้งและย้อนกลับ

1. สำรองฐาน MChat แล้วรัน migration `20261217000600_tf4_pilot` (เพิ่มอย่างเดียว) หลัง 20261217000500_tax_ocr_job
2. ตั้ง env MChat: `TAXFLOW_PILOT_ONLY="true"`, `TAXFLOW_OCR_USD_PER_1M_INPUT`, `TAXFLOW_OCR_USD_PER_1M_OUTPUT` (ราคาปัจจุบันของ gpt-4o-mini จากหน้าราคา OpenAI ณ วันเปิด)
3. ลำดับเปิด: migration ทั้งสองฝั่ง (ดู TF1–TF3) → env → deploy → แอดมินเพิ่มรายชื่อนำร่อง → ผู้ใช้เชื่อมพื้นที่เอง
4. ปิดฉุกเฉิน (ซ้อมแล้ว):
   - เฉพาะภาษีรายปี: `TAXFLOW_ANNUAL_ENABLED="false"` → annual 404 ส่วนอื่นใช้ได้
   - ทั้งโมดูล: `TAXFLOW_ENABLED="false"` แล้ว redeploy/restart → ทุก route ภาษี 404 แชท/บันทึก/dashboard ใช้ได้ คิวเก็บรายการไว้โดยไม่ส่ง
   - เปิดกลับ: ตั้ง `"true"` → ผู้ใช้กด "ซิงก์ตอนนี้" หรือ cron ส่งรายการค้าง ส่งครั้งเดียวไม่ซ้ำ เอกสารและการปิดเดือนเดิมครบ
   - รายคน: ถอดออกจากกลุ่มนำร่องในหน้า admin (ไม่ต้อง deploy)
5. ย้อน schema (ถ้าจำเป็นจริง ๆ): `DROP TABLE "TaxPilot"; ALTER TABLE "TaxOcrJob" DROP COLUMN "inputTokens", DROP COLUMN "outputTokens";` ต้อง deploy โค้ดก่อน TF4 ก่อน

## สิ่งที่ยังไม่ได้ทำ / ต้องทำก่อนเปิดจริง

- TF3-REVIEW ผู้เชี่ยวชาญภาษีลงนามกฎ 2569 (ไม่อย่างนั้นภาษีรายปีแสดงแค่ข้อมูลและสูตร)
- ตั้งลำดับผู้ให้บริการ OCR ใน production ตาม [TF4-COST-OCR](TF4-COST-OCR.md) (โค้ดรองรับ Claude/Gemini แล้ว ค่าเริ่มต้น openai ถูกครบ 1/24 ไม่ควรเปิดนำร่องด้วยค่านี้) + migration `20261218000000_tf4_ocr_providers`
- private object storage สำหรับไฟล์เอกสารใน production
- ย้าย `/tax/calculate` ของ TaxFlow web มาใช้ประตูรับรองกฎเดียวกัน
- git ของโครงการติด "dubious ownership" ยังไม่ได้ commit งาน TF1–TF4
