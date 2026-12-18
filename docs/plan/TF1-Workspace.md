# TF1.1–TF1.2 · พื้นที่ภาษีส่วนตัว

สถานะ 2026-12-17 · ทดสอบเฉพาะ Local Staging · ปิดเป็นค่าเริ่มต้น

## ขอบเขต

MChat เป็นทางเข้าผ่าน ตั้งค่า → เอกสารและภาษี ผู้ใช้ PRO/MAX กดยืนยันครั้งแรกเพื่อสร้างพื้นที่ส่วนตัวใน TaxFlow และดูจำนวนเอกสารจริงที่ไม่ถูกลบ ไม่เปิดเซสชันของเว็บ TaxFlow แยก ไม่ส่งอีเมล รหัสผ่าน หรือรายการเงินในขั้นเชื่อมบัญชี ไม่รวมบัญชี TaxFlow เดิม การนำพื้นที่เดิมมาเชื่อมต้องออกแบบหลักฐานยืนยันจากทั้งสองระบบก่อน

## สัญญา API

| คำขอ MChat | ผล |
|---|---|
| GET /api/taxflow | ตรวจ session และสิทธิ์จากฐาน แสดง connected และ documents เฉพาะพื้นที่ที่เชื่อม ไม่มีการสร้างบัญชี |
| POST /api/taxflow | ต้องมี Origin ตรง NEXTAUTH_URL และ X-MChat-Action เป็น connect จอง subject ต่อผู้ใช้และเปิดพื้นที่เมื่อยืนยัน |
| DELETE /api/taxflow | ใช้ Origin เดียวกันและ X-MChat-Action เป็น disconnect ล้าง connectedAt ที่ MChat แม้ลดแผนแล้ว เก็บข้อมูลและรหัสไว้เชื่อมใหม่ |

รหัสตอบกลับ 401 เมื่อไม่มี session ที่ handler, 403 เมื่อไม่มีสิทธิ์, 404 เมื่อปิด, 409 เมื่อ mapping ขัดกันหรือคำขอชนกัน และ 503 เมื่อ backend ไม่พร้อม หน้าเว็บใช้ข้อมูลจาก session เท่านั้น ห้ามรับ workspaceId จาก browser

MChat เรียก POST /api/v1/mchat/workspace แบบ server-to-server ใช้ HMAC-SHA256 ของ raw JSON ใน X-MChat-Signature ฟิลด์ issuer=mchat, audience=taxflow.workspace.v1, subject=UUID ของ TaxFlowConnection, action=connect/read และ issued เป็น Unix seconds อายุสูงสุด 30 วินาที ยอมให้เวลานำ 5 วินาที ไม่มี token ระยะยาวไป browser คำขอภายในช่วงนี้อาจถูกส่งซ้ำได้ จึงจำกัดไว้ที่การสร้างแบบ idempotent และการอ่านจำนวนเท่านั้น ห้ามนำกลไกนี้ไปใช้เขียนยอดเงินโดยไม่มีการควบคุม revision และ idempotency เพิ่ม

TaxFlow ใช้ UUIDv5 แยก owner และ workspace ตาม subject พร้อมบัญชีภายในที่มีอีเมลสังเคราะห์และรหัสสุ่ม ตรวจเจ้าของ สถานะผู้ใช้และอายุสมาชิกทุกครั้ง ห้ามเปลี่ยน namespace หรือสร้าง subject ใหม่เมื่อเซิร์ฟเวอร์ไม่ตอบ การยกเลิกหยุดการเข้าถึงผ่าน MChat ไม่ได้ลบข้อมูล TaxFlow ต้องกำหนดนโยบายลบข้อมูลข้ามระบบก่อนปล่อยจริง

## เปิดทดสอบและย้อนกลับ

1. ใช้ [ขั้นตอน Local Staging](../../tests/tf0/staging/README.md) สำหรับฐานทิ้งได้ ทดสอบด้วยคีย์สุ่มต่อรอบ
2. ฐานถาวรต้องยืนยันเป้าหมาย สำรองเต็มและซ้อมกู้ก่อนใช้ prisma/migrations/20261217000100_taxflow_connection/migration.sql ใน MChat ตรวจ RLS และสิทธิ์ Prisma ด้วย role ที่ใช้จริง ห้ามรันชุด migration เก่าทั้งหมดโดยไม่เทียบ schema ก่อน ส่วน TaxFlow ต้องมี profile_json จาก TF0
3. เปิด TAXFLOW_ENABLED=true ทั้งสอง backend และ TAXFLOW_SHARED_SECRET เดียวกันจาก secret manager ใช้ค่าสุ่มอย่างน้อย 32 ไบต์แยกตาม environment ไม่ใช้ร่วมกับ JWT หรือ Stripe ตั้ง TAXFLOW_URL ฝั่ง MChat เป็น HTTPS ของ TaxFlow หรือ http://127.0.0.1:9900 ในเครื่อง และ NEXTAUTH_URL ให้ตรง origin
4. ตั้ง NEXT_PUBLIC_TAXFLOW_ENABLED=true ตอน build MChat เฉพาะกลุ่มทดสอบ ตรวจผู้ใช้ Free ถูกปฏิเสธ ตรวจ reconnect และดูว่าบัญชีสองคนแยกพื้นที่
5. ย้อนกลับโดยปิด TAXFLOW_ENABLED ทั้งสองฝั่งและปิด NEXT_PUBLIC_TAXFLOW_ENABLED ก่อน build ใหม่ คงตารางและข้อมูลไว้ ห้ามลบรหัสเชื่อมโยง

## ขั้นถัดไป

[TF1.3](TF1-Transaction-Sync.md) เริ่มต้นด้วยรายการจำลองและ outbox แยกจากการผูกบัญชี ต้องตรวจ connectedAt และสิทธิ์ใหม่ก่อนส่งทุกครั้ง พักรายการที่ยังไม่ทราบยอดก่อนหัก ห้ามตั้ง gross จากยอดรับสุทธิเอง การยืนยัน Stripe Checkout และ OCR จริงยังค้างก่อนปล่อย
