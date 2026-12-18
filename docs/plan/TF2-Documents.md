# TF2 · เอกสารหลักฐาน OCR และปิดเดือน

สถานะ 2026-12-17 · TF2.1–TF2.4 ผ่าน Local Staging เท่านั้น · ปิดเป็นค่าเริ่มต้น

## แผนย่อย

| รหัส | งาน | สถานะ |
|---|---|---|
| TF2.1 | อัปโหลดไฟล์จริงแบบ private ตรงไป TaxFlow ตรวจชนิดจากเนื้อไฟล์และขนาด ลิงก์อ่านอายุ 60 วินาที | ผ่าน Local Staging |
| TF2.2 | งาน OCR รันที่ MChat (GPT-4o-mini) หักโควต้าหรือเครดิตครั้งเดียวต่อ job ในธุรกรรมเดียวกับการบันทึก job ส่งผลให้ TaxFlow ตรวจก่อนบันทึก | ผ่าน Local Staging (ผู้ให้บริการจำลอง) |
| TF2.3 | จับคู่หลายหลักฐานต่อรายการ ตามกรณีตรวจรับ 9,700 / 10,000 / หัก 300 ห้ามสร้างเงินเข้าเพิ่ม | ผ่าน Local Staging |
| TF2.4 | ปิดเดือนได้เมื่อไม่มีคิวค้างและรายการรอตรวจ snapshot เก็บรหัสหลักฐาน revision และรุ่นกฎ ส่งออกยอดตรง snapshot | ผ่าน Local Staging |

เจ้าของเลือก 2026-12-17: ไฟล์ส่งตรงจากเบราว์เซอร์ไป TaxFlow (เลี่ยงเพดาน body ราว 4.5 MB ของ Vercel) และให้ MChat เป็นผู้รัน OCR และหักโควต้า

## TF2.1 การใช้งาน

ตั้งค่า → เอกสารและภาษี หลังเชื่อมพื้นที่แล้วจะเห็นส่วน "เอกสารหลักฐาน" แนบ PDF, JPG, PNG, WEBP หรือ HEIC ไม่เกิน 20 MB และเปิดดูได้ ยังไม่อ่านข้อความในเอกสาร ไม่แตะรายการเงินหรือภาษี

## TF2.1 การรับส่ง

1. เบราว์เซอร์ขอ POST /api/taxflow/documents พร้อม Origin ตรง NEXTAUTH_URL และ X-MChat-Action เป็น upload MChat ตรวจ session แผน PRO/MAX และการเชื่อมจาก DB แล้วออกรหัสเอกสาร UUID ใหม่กับตั๋ว
2. ตั๋ว = base64url(JSON) "." HMAC-SHA256 ของข้อความ base64url ด้วย TAXFLOW_SHARED_SECRET JSON มี issuer=mchat, audience, subject, workspace, document และ issued อายุ 60 วินาที ยอมเวลานำ 5 วินาที ตั๋วผูกกับรหัสเอกสาร จึงใช้ได้ครั้งเดียว (ครั้งที่สองตอบ 409)
3. เบราว์เซอร์ PUT เนื้อไฟล์ดิบไป TAXFLOW_PUBLIC_URL/api/v1/mchat/documents/{id} พร้อม X-MChat-Ticket และ X-File-Name (encodeURIComponent) ไม่ส่ง cookie TaxFlow อนุญาต CORS เฉพาะ origin ใน ALLOWED_ORIGINS
4. TaxFlow ตรวจตั๋ว ตรวจสิทธิ์เจ้าของแล้วปล่อย lock ก่อนรับไฟล์ อ่านเป็นช่วงและหยุดที่ 20 MB ทั้งกรณีมีและไม่มี Content-Length ตัดสินชนิดจาก magic bytes ไม่เชื่อ Content-Type เขียนไฟล์ชั่วคราวแล้ว rename เป็น {workspace}/{document} ชื่อไฟล์จริงตัดอักขระควบคุมและ path แล้วเก็บใน DB เท่านั้น ไม่อยู่ใน path หรือ audit
5. ก่อนบันทึกล็อกพื้นที่และตรวจสิทธิ์อีกครั้ง ไฟล์ hash ซ้ำในพื้นที่เดียวกันตอบ duplicate พร้อมรหัสเดิม ไม่เก็บซ้ำ บันทึก audit document.upload และ document.read เฉพาะชนิดและขนาด
6. เปิดดู: POST /api/taxflow/documents action read พร้อม id MChat ลงนามด้วย subject ของผู้ใช้เอง TaxFlow ตรวจว่าเอกสารอยู่ในพื้นที่ของ subject นั้น ผู้ใช้อื่นได้ 404 ตอบไฟล์พร้อม nosniff, no-store, no-referrer และ CSP sandbox รูปแสดงในแท็บ PDF/HEIC ดาวน์โหลด
7. รายการเอกสาร: GET /api/taxflow/documents เรียก POST /api/v1/mchat/documents/list แบบ server-to-server ลงนามแบบ /entry audience taxflow.documents.v1 คืนไม่เกิน 100 รายการ

รหัสตอบกลับ TaxFlow: 401 ตั๋วผิดหรือหมดอายุ, 403 audience/เอกสาร/พื้นที่ไม่ตรงหรือถูกถอนสิทธิ์, 404 ปิดใช้หรือไม่พบ, 409 ตั๋วใช้แล้ว, 413 เกิน 20 MB, 415 ชนิดไม่รองรับ, 422 ไฟล์ว่าง, 503 ยังไม่รองรับ storage อื่นนอกจาก local

ข้อจำกัดที่รับไว้: ลิงก์อ่านใส่ token ใน query จึงอาจอยู่ใน access log ของ TaxFlow ภายใน 60 วินาทีนั้นเปิดซ้ำได้ ยังไม่มี rate limit การออกตั๋ว ยังไม่มีการลบเอกสารจาก MChat

ทางเดิมแบบ JWT ของ TaxFlow (complete_upload) แก้ให้รับรหัสเอกสารเป็น UUID เท่านั้นและไม่ใช้ชื่อไฟล์สร้าง path แล้ว

## TF2.2 OCR และตรวจก่อนบันทึก

ผู้ใช้กด "อ่านด้วย OCR" ที่รูป JPG/PNG/WEBP ค่าที่อ่านได้ 7 ช่อง (ประเภทเอกสาร ผู้ออก เลขผู้เสียภาษี วันที่ ยอดก่อนหัก ภาษีหัก ณ ที่จ่าย ยอดสุทธิ) ไปรอตรวจใน TaxFlow ผู้ใช้ยืนยันหรือแก้ทีละช่อง เอกสารเป็น verified เมื่อไม่เหลือค่าที่อ่านได้แต่ยังไม่ยืนยัน ยังไม่สร้างรายการเงินหรือคำนวณภาษี

1. POST /api/taxflow/documents action ocr พร้อม id จำกัด 10 ครั้งต่อนาทีต่อผู้ใช้ (RateLimit ใน DB)
2. ถ้ามี job ที่เสร็จแล้วของ (ผู้ใช้, เอกสาร) คืนผลเดิม ไม่เรียกผู้ให้บริการและไม่หักซ้ำ ถ้ายังส่งเข้า TaxFlow ไม่สำเร็จจะส่งซ้ำให้
3. ดึงไฟล์จาก TaxFlow ด้วยตั๋วอ่านก่อนหักเงิน ไฟล์ที่ไม่ใช่รูป (PDF/HEIC) ตอบ 415 เอกสารของคนอื่นตอบ 404 ไม่หักโควต้า
4. TaxOcrJob unique (userId, documentId) เป็น idempotency key ตาม PROTOCOL-001 หักในธุรกรรมเดียวกับการสร้าง job ใช้โควต้ารายเดือนตามแผนก่อน (updateMany เงื่อนไข ocrCount < limit) แล้วจึงเครดิต (ocrCredits > 0) ครบทั้งคู่ตอบ 403 OCR_QUOTA_EXCEEDED คำขอพร้อมกันได้ 409 busy และ rollback การหักของตัวที่แพ้
5. ผู้ให้บริการล้มเหลวหรืออ่านไม่ได้: เปลี่ยน job เป็น failed และคืนโควต้าหรือเครดิตในธุรกรรมเดียวกัน ครั้งเดียว ลองใหม่หักใหม่ครั้งเดียว job running ที่ค้างเกิน 2 นาทีถือว่าค้าง คืนก่อนแล้วหักใหม่
6. ค่าที่อ่านผ่านการตรวจรูปแบบ (ยอดเป็นทศนิยม 2 ตำแหน่ง ตัดจุลภาค เลขภาษี 13 หลัก วันที่ ค.ศ.) ไม่ผ่านเป็น null ส่ง POST /api/v1/mchat/documents/{id}/extraction ลงนาม audience taxflow.extraction.v1 TaxFlow ใช้ job id เป็น ExtractionRun.id ส่งซ้ำตอบ duplicate เมื่อ TaxFlow รับแล้ว MChat ล้างสำเนาค่าใน job
7. ยืนยันช่อง: action confirm พร้อม id, field, name, value MChat ตรวจรูปแบบ TaxFlow ตรวจว่า field อยู่ในเอกสารของพื้นที่นั้นและชื่อช่องตรง เก็บ raw_value เดิม เขียน corrected_value
8. audit เก็บเฉพาะจำนวนช่องและชื่อช่อง ไม่เก็บชื่อผู้ออกหรือเลขภาษี

ทดสอบด้วยผู้ให้บริการจำลองบน 127.0.0.1 (OPENAI_BASE_URL) ยังไม่เคยเรียก OpenAI จริงด้วยเอกสารภาษี ต้องวัดความแม่นและต้นทุนต่อเอกสารก่อนเปิด การหักโควต้าของ OCR สลิปในแชทเดิม (api/parser/ocr) ยังหักต่อคำขอ ไม่มี idempotency key ไม่ได้แก้ในรอบนี้

## TF2.3 จับคู่หลักฐานกับรายการ

หน้าเอกสารและภาษีมีส่วน "จับคู่หลักฐานกับรายการ" แสดงรายรับ/รายจ่ายที่ซิงก์แล้วและอยู่ในสถานะรอตรวจ ผู้ใช้เลือกเอกสารที่ตรวจครบ (verified) ได้ไม่เกิน 5 ชิ้นต่อรายการแล้วกดบันทึก รายการเงินยังเป็นแถวเดียวใน mchat_sources ไม่สร้าง financial_entries หรือรายการใน MChat เพิ่ม

1. GET /api/taxflow/evidence?month=YYYY-MM (ต้องระบุเดือน ไม่ระบุ 400) แสดงรายการของเดือนนั้นไม่เกิน 200 รายการ เกินมี truncated=true และหน้าจอแจ้ง (เดิมจำกัด 100 รายการไม่แยกเดือน ทำให้รายการใหม่หายจากรายการเมื่อมีมากกว่า 100 พบตอนทดสอบ TF2.4) · GET/POST /api/taxflow/evidence (POST ต้องมี Origin และ X-MChat-Action เป็น match) MChat ส่งเฉพาะรหัสรายการ revision ที่ผู้ใช้เห็น และรหัสเอกสาร ไปยัง /api/v1/mchat/evidence/list และ /match ลงนาม audience taxflow.evidence.v1 / taxflow.match.v1
2. TaxFlow ล็อกพื้นที่ แล้วตรวจ: รายการอยู่ในพื้นที่นี้ เป็น income/expense สถานะ review และ revision ตรงกับที่ผู้ใช้เห็น (ไม่ตรง 409 source-changed) เอกสารทุกชิ้นเป็น verified ในพื้นที่เดียวกัน (ไม่ใช่ 404) และไม่ได้ผูกกับรายการอื่น (409 document-used-by-another-source) หนึ่งเอกสารผูกได้หนึ่งรายการ บังคับด้วย primary key (workspace_id, document_id)
3. คำนวณจากค่าที่ผู้ใช้ยืนยันใน TaxFlow เท่านั้น เอกสารที่เป็น withholding_cert หรือมี gross_amount ให้ยอดก่อนหักและภาษีหัก เอกสารอื่นที่มี net_amount รวมกันต้องเท่ากับยอดเงิน (409 net-differs-from-cash) ยอดก่อนหักลบภาษีหักต้องเท่ากับยอดเงิน (409 gross-minus-withholding-differs-from-cash) ไม่มีเอกสารระบุยอดก่อนหัก → basis evidence_only และไม่ตั้ง gross จากยอดเงินเอง
4. ผลอยู่ที่ mchat_sources: gross_amount, withholding_amount, basis (unknown / evidence_only / confirmed / recheck) และ basis_revision การจับคู่ที่ไม่ผ่านไม่เปลี่ยนอะไร ส่งรายการเอกสารว่างคือยกเลิกการจับคู่
5. ต้องตรวจใหม่ (recheck) เมื่อ MChat ส่ง revision ใหม่ (แก้ยอด วันที่ ประเภท หรือลบ) หรือแก้ค่าในเอกสารที่ผูกอยู่ รายการที่ถูกลบหายจากรายการรอตรวจแต่ประวัติการผูกยังอยู่
6. audit evidence.match เก็บเฉพาะจำนวนเอกสารและ basis

ยังไม่ตรวจวันที่ในเอกสารเทียบกับวันที่รายการ และยังไม่รองรับหนึ่งหนังสือรับรองครอบคลุมหลายการรับเงิน

## TF2.4 ปิดเดือนและส่งออก

ส่วน "ปิดเดือน" เลือกเดือนแล้วกดปิด ระบบเก็บภาพข้อมูล (snapshot) ของเดือนนั้นไว้ถาวร ดูย้อนหลังและส่งออก CSV ได้ แก้รายการภายหลังได้ตามปกติ แล้วปิดใหม่เป็นครั้งถัดไป ยังไม่ใช่การคำนวณหรือยื่นภาษี

1. POST /api/taxflow/months action close พร้อม year (ค.ศ.) และ month MChat นับ TaxSyncOutbox ที่ยัง pending ของรายการวันที่ในเดือนนั้น (รวมที่หยุดส่งอัตโนมัติ) มีค้าง → 409 pending-sync ไม่เรียก TaxFlow
2. TaxFlow /api/v1/mchat/months/close ล็อกพื้นที่ (เรียงลำดับกับ revision ที่เข้ามา) สร้าง snapshot จาก mchat_sources ของเดือนที่เป็น income/expense สถานะ review เท่านั้น มีรายการ basis recheck → 409 recheck:n
3. snapshot = JSON canonical (sort_keys) มี rules = mchat-month-v1 รายการพร้อม source, revision, วันที่, ประเภท, ยอดเงิน, basis, gross, withholding และรหัสหลักฐานเรียงลำดับ ยอดรวมแยกรายรับ/รายจ่าย (cash, gross_confirmed, withholding_confirmed) และจำนวนรายการขาดหลักฐาน เก็บ SHA-256 ของข้อความที่เก็บ ใน mchat_month_closes แบบเพิ่มอย่างเดียว
4. ปิดซ้ำโดยข้อมูลไม่เปลี่ยน (hash เท่าเดิม) คืนครั้งล่าสุด result=unchanged ไม่สร้างครั้งใหม่ ข้อมูลเปลี่ยนสร้างครั้งถัดไป ครั้งก่อนยังเปิดและส่งออกได้
5. รายการปิดเดือน (/months/list) เทียบ hash ของครั้งล่าสุดกับข้อมูลปัจจุบัน current = same หรือ changed
6. ส่งออก action export พร้อม year, month, version ได้ CSV (UTF-8 BOM) สร้างจาก snapshot ที่เก็บเท่านั้น ตรวจ hash ก่อนส่ง บรรทัดแรกมีเดือน ครั้ง รุ่นกฎ และ sha256 ตามด้วยรายการและยอดรวม เซลล์ที่ขึ้นต้นด้วย = + - @ ใส่ ' นำหน้า
7. รายการที่ถูกลบแล้วส่ง revision เก่าซ้ำได้ stale จึงไม่กลับเข้ายอดของการปิดครั้งถัดไป audit month.close/month.export เก็บเฉพาะครั้งและจำนวนรายการ

ตาราง month_closes เดิมของ TaxFlow ใช้กับ financial_entries และเก็บแค่ hash ไม่มีเนื้อ snapshot จึงแยกตารางใหม่ ไม่แก้ flow เดิม ช่วงระหว่าง MChat ตรวจคิวกับ TaxFlow ปิดอาจมีการแก้ไขเข้ามา ผลจะแสดง changed ในรายการปิดเดือน

## TF2.1 การติดตั้งหลังตรวจรับ

- TF2.1 ไม่มีตารางใหม่ ใช้ตาราง documents และ audit_events เดิม TF2.2 เพิ่ม TaxOcrJob ด้วย prisma/migrations/20261217000500_tax_ocr_job/migration.sql (สำรองก่อน) ฝั่ง TaxFlow ใช้ extraction_runs/extraction_fields เดิม TF2.3 ใช้ backend/alembic/versions/tf2_evidence.sql หลัง tf1_sources.sql (เพิ่มคอลัมน์ใน mchat_sources และตาราง mchat_source_evidence) TF2.4 ใช้ tf2_month_close.sql ต่อจากนั้น
- ก่อน production ต้องทำ storage แบบ object storage private (STORAGE_BACKEND ที่ไม่ใช่ local ตอบ 503 อยู่) พร้อมนโยบายเก็บรักษาและลบ และสำรองไฟล์คู่กับฐาน
- TaxFlow: TAXFLOW_DOCUMENTS_ENABLED=true, STORAGE_LOCAL_PATH นอก web root, ALLOWED_ORIGINS ใส่ origin ของ MChat
- MChat: TAXFLOW_DOCUMENTS_ENABLED=true, TAXFLOW_PUBLIC_URL เป็น HTTPS ของ TaxFlow ต้องตั้งตอน build ด้วยเพราะใช้ใน CSP connect-src
- ย้อนกลับ: ปิด TAXFLOW_DOCUMENTS_ENABLED ทั้งสองฝั่ง ส่วนเอกสารหายจากหน้า ไฟล์และแถวยังอยู่
- ทดสอบด้วย [Local Staging](../../tests/tf0/staging/README.md) ใช้ข้อมูลจำลองเท่านั้น
