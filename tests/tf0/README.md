# TF0 · ผลตรวจ 2026-12-17

ดู [Local Staging และวิธีรันซ้ำ](staging/README.md) สำหรับผลหลัง TF0-FIX

ผลรอบแรกด้านล่างเก็บไว้เทียบกับ TF0-FIX

## TF0-FIX · ผลล่าสุด 2026-12-17

แก้โค้ดครบ 5 จุด ผ่าน 65/65 ในสภาพแวดล้อมแยก ได้แก่ Parser 44, Cron 5, ธุรกรรมและโอน 7, TaxFlow 7, PostgreSQL 1 และกู้คืนจำลอง 1 ตรวจ TypeScript, ESLint เฉพาะไฟล์ MChat ที่แก้ และ Next build ผ่าน ทดสอบ API ผ่าน handler โดยตรง ยังไม่ได้ทดสอบผ่าน browser หรือระบบจริงหลังแก้

- MChat ปฏิเสธ cron เมื่อ secret หายหรือว่าง ตรวจการตั้งค่าก่อนปล่อย ทดสอบโอนบัญชีเดียวกันและต่างเจ้าของแล้ว ยอดถูกต้องต้องสร้างหนึ่งรายการและหนึ่งลิงก์ ใช้ฟอร์มโอนเดิมจากแชท ไม่แปลงประวัติเก่า
- TaxFlow ตรวจความสัมพันธ์ field → run → document → workspace และสมาชิกก่อนเขียน ทดสอบปฏิเสธต่างพื้นที่และเอกสารผิด รวมถึงอนุญาตเจ้าของ
- รองรับปี 2026 และ 2569 อ้างอิงกฎเดียวกัน ใช้ ค.ศ. สำหรับโปรไฟล์ใหม่ เก็บข้อมูลเสริมเป็น JSON ใน profile_json แยกจาก filing_status ทดสอบ PostgreSQL อ่านกลับครบ 217 ตัวอักษรและรักษาสถานะเก่า
- ก่อน deploy ต้องยืนยันฐานเป้าหมายและสำรองเต็ม ตรวจโปรไฟล์ปีซ้ำและ JSON เก่าใน filing_status แล้วรัน d_TaxFlow/backend/alembic/versions/tf0_profile.sql บน PostgreSQL ก่อน deploy ORM ไม่มีการย้ายค่าประวัติอัตโนมัติ หากย้อนกลับให้คืนโค้ดเดิมโดยคงคอลัมน์ใหม่และข้อมูลไว้ ฐาน SQLite เดิมที่มีตารางแล้วต้องเพิ่มคอลัมน์ TEXT แยกหลังสำรอง
- ก่อน TF1 ให้ตรวจ staging HTTP/JWT, ฟอร์มแชท, รายการหลังโหลดซ้ำ, RLS และ monitor จริง ยังไม่เริ่มเชื่อม

## หลักฐานก่อนแก้

- MChat production เฉพาะ GET /api/health เวลา 14:16 ICT ให้ ok=true, db=up, latencyMs=1239 และ lastCronRun 02:03:22 ICT ตรงรอบ 02:00 ตาม vercel.json ไม่ได้ทดสอบ cron จริง ตรวจ secret, RLS หรือประวัติ uptime จาก dashboard
- ไม่พบ TaxFlow ที่ localhost:9900 ทดสอบฟังก์ชัน router จาก d_TaxFlow/backend โดยตรงกับ SQLite ในหน่วยความจำและโฟลเดอร์ชั่วคราว ไม่ครอบคลุม HTTP, JWT หรือ worker จริง test_dev.db อ่านอย่างเดียวพบ 0 แถวใน users, workspaces, financial_entries, documents, evidence_links, extraction_runs, tax_profiles, month_closes ส่วน taxflow_dev.db ขนาด 0 ไบต์ ห้ามใช้ตัวเลขนี้แทนจำนวนรายการ MChat
- Parser ผ่าน 44/44 ส่วน cron ผ่าน 3/5 และธุรกรรม 3/4 ใช้โค้ด handler กับ Prisma จำลอง ตรวจผู้ใช้จาก session รายรับ รายจ่าย และยอดศูนย์ ไม่ทดสอบ UI
- TaxFlow ผ่าน 3/6 ได้แก่ อัปโหลดและสร้างงาน pending, ปฏิเสธการอ่าน OCR ข้ามพื้นที่ และกฎตัวอย่าง 10,000 หัก 300 เหลือ 9,700 โดยแยก draft โอนและเงินกู้ ยังไม่ยืนยันการอ่าน OCR จริง การจับคู่สองหลักฐาน การส่งซ้ำ หรือความถูกต้องทางภาษีทุกกรณี
- PostgreSQL ชั่วคราวไม่ผ่าน 1 กรณี ใช้ตารางจำลองตามขนาดโมเดล ซ้อมคืนข้อมูลจำลอง SQLite และไฟล์ผ่าน 1 กรณี ตรวจยอด revision และ SHA-256 ยังไม่ใช่การกู้ระบบเต็ม

## งานแก้ก่อนเชื่อม

| ลำดับ | ผู้รับผิดชอบ | หลักฐานและเกณฑ์ผ่าน |
|---|---|---|
| 1 | TaxFlow Backend | documents/router.py confirm_field เปลี่ยนค่าเอกสารต่างพื้นที่ได้ใน fixture ต้องตรวจสิทธิ์เขียนตลอดความสัมพันธ์ workspace → document → run → field ก่อนเปลี่ยนค่า กรณีไม่ตรงต้องถูกปฏิเสธและข้อมูลเดิมคงอยู่ |
| 2 | MChat Backend + Ops | cron/data-retention เมื่อ secret หายหรือว่างยังเรียก Prisma ต้องปฏิเสธก่อนเขียน ตรวจการตั้งค่าจริงโดยไม่เปิดเผยค่า |
| 3 | TaxFlow Backend + DBA | JSON เริ่มต้น 217 ตัวอักษรเกิน filing_status 40 PostgreSQL ให้ StringDataRightTruncationError แยกข้อมูลเสริมออกจากสถานะ สำรองก่อน migration ตรวจอ่านกลับครบ |
| 4 | TaxFlow Backend | calculate_tax ให้ 422 เมื่อส่ง 2026 ขณะที่ ledger เก็บ ค.ศ. แปลงเฉพาะขอบเขตกฎและทดสอบข้ามปี |
| 5 | MChat Web + API | POST transactions รับ transfer ไม่มีคู่บัญชี ต้องยืนยันคู่บัญชีผ่านเส้นทางโอนก่อนบันทึก ปรับ UI และ API พร้อมกัน ตรวจรายการเก่าว่ายังอ่านได้ ห้ามเดาบัญชี |

ก่อน TF1 ต้องทดสอบสิทธิ์ผ่าน HTTP จริงใน staging และทบทวน API ใน docs/plan/MChat-TaxFlow-DEV-Handoff-20261217.md เพิ่มกรณี amountBasis ไม่ทราบและ gross_amount บังคับใน ledger ให้พักรายการไว้ก่อนยืนยัน ห้ามแทนยอดก่อนหักด้วยยอดสุทธิหรือศูนย์
ยังไม่ประเมินงบย้ายข้อมูลจริงจนมีจำนวนรายการและไฟล์ที่เลือกนำเข้า รวมถึงต้นทุน OCR ที่วัดได้ รอบทดสอบใช้ข้อมูลจำลองเท่านั้น

## รันซ้ำจาก MChat บน Windows PowerShell ด้วย Node 26 และ Python 3.12

ใช้ไลบรารีแยกเพื่อรัน parser, validator, backend และ PostgreSQL โดยไม่ติดตั้งในแอป คำสั่งทดสอบที่พบข้อพร่องจะออกด้วยรหัสไม่เป็นศูนย์

~~~powershell
$v = Join-Path $env:TEMP ('tf0-' + [guid]::NewGuid())
$d = 'Z:\Dev_Proj\4_RND\d_TaxFlow\backend'
python -m venv $v
$py = "$v/Scripts/python.exe"
& $py -m pip install -r tests/tf0/requirements.txt
npm.cmd install --prefix $v --ignore-scripts tsx@4.23.16 date-fns@4.4.0 zod@4.4.3 @embedded-postgres/windows-x64@19.0.0-beta.20
$env:NODE_PATH = "$v/node_modules"
node "$v/node_modules/tsx/dist/cli.mjs" tests/parser/parseTransactionText.test.ts
node --test tests/tf0/cron.test.mjs tests/tf0/transactions.test.mjs
& $py -B -X utf8 tests/tf0/taxflow.py $d
& $py -B -X utf8 tests/tf0/postgres.py $d "$v/node_modules/@embedded-postgres/windows-x64/native/bin"
& $py -B tests/tf0/restore.py
~~~
