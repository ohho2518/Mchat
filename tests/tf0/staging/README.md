# Local Staging · MChat + TaxFlow · 2026-12-17

ทดสอบบน Windows ด้วย Chrome headless, Next production build, Vite, FastAPI และ PostgreSQL ชั่วคราว แยกฐานคนละระบบ ไม่ใช้ข้อมูลผู้ทดสอบเดิม ปิด process และฐานชั่วคราวเมื่อจบ

| กรณี | ผล |
|---|---|
| สร้างฐานจำลองก่อน migration ทำสำเนาทั้งฐาน เพิ่ม profile_json และคืนจากสำเนา | ผ่าน ตรวจคอลัมน์และสถานะเดิม |
| MChat สมัครทาง API ล็อกอินผ่าน Chrome โลโก้ก่อนเข้าสู่ระบบ | ผ่าน แก้ scrypt HTTP 500 และการเข้าถึงรูป |
| รหัสผ่านปัจจุบัน รหัสผิด และ hash เดิม | ผ่าน 2 tests |
| Free สร้างบัญชีเงินสองบัญชี ปฏิเสธบัญชีที่สาม โปรไฟล์ Pro และเครดิต 12 | ผ่าน เปลี่ยนแผนในฐานจำลองโดยตรง |
| รายรับ รายจ่าย ปฏิเสธรายการโอนไม่มีคู่บัญชี และโอน 3,000 ผ่านแชท | ผ่าน หลังโหลดใหม่มี 1 รายการโอน รวม 3 ธุรกรรม |
| TaxFlow สองบัญชี JWT อัปโหลดผ่าน HTTP และแก้ผล OCR | ผ่าน ปฏิเสธต่างพื้นที่ 403/404 ใช้ไฟล์จำลองและใส่ผล OCR จำลองแทน worker |
| โปรไฟล์ 2026 อ่านผ่าน 2569 คำนวณทั้งสองแบบ และกดคำนวณผ่าน Chrome | ผ่าน ยังไม่รับรองสูตรทางภาษี |
| Webhook จำลอง ลายเซ็นผิด 401 ส่งเหตุการณ์เดียวกันสองครั้ง | ผ่าน เครดิต 12 → 112 เพียงครั้งเดียว |
| Stripe Test Checkout | ยังไม่ผ่าน ผู้ให้บริการตอบ api_key_expired ยืนยันว่าแอปตอบ 503 แบบไม่เผยรายละเอียดและรายการเป็น failed แล้ว ไม่มีการตัดเงินจริง |
| Build และ lint | Next build และ ESLint สำหรับไฟล์แอปที่แก้ผ่าน Vercel Insights ตอบ 404 ในเครื่อง |

ยังไม่ครอบคลุม Supabase RLS, CRON_SECRET และ monitor ของระบบจริง, การกู้คืนฐานจริง, OCR จากผู้ให้บริการ, การจ่ายสำเร็จและการต่ออายุผ่าน Stripe จริง ห้ามใช้ผลนี้แทนการยืนยันพร้อมเปิดขาย

## TF1.1–TF1.2

เพิ่มกรณีเปิดพื้นที่จาก Settings, ยกเลิกและเชื่อมใหม่ ตรวจสองบัญชีแยกกัน ลดแผนแล้วปฏิเสธ ตรวจลายเซ็นหายหรือหมดอายุ ทดสอบ SQL ในฐานจำลองเฉพาะและนับรายการการเงิน TaxFlow ต้องยังเป็นศูนย์ ดู [สัญญา API](../../../docs/plan/TF1-Workspace.md)

## TF1.3

ทดสอบ trigger กับ PostgreSQL ชั่วคราว โหลด Chrome เปิดซิงก์หลังเชื่อมบัญชี ตรวจยอด 9,700.50 การโอน หนี้ การลบ การส่งซ้ำ/สลับรุ่น การแยกบัญชี และหยุด TaxFlow แล้วเริ่มใหม่ ก่อนเปิดซิงก์ไม่มีรายการย้อนหลัง หลังซิงก์ข้อมูลอยู่ใน mchat_sources เท่านั้น financial_entries ยังเป็นศูนย์ ดู [รายละเอียดคิว](../../../docs/plan/TF1-Transaction-Sync.md)

## TF1.4

queue_stress.py สร้าง 120 รายการและเรียก cron พร้อมกัน 4 ตัว ล็อกแถว workspace ฝั่ง TaxFlow จนทุกคำขอรอ รอบแรกส่งได้ 48 รายการไม่ซ้ำ (ก่อนแก้ได้ 12) ครบ 120/120 ยอด 1,272.60 ตรงสองฝั่ง lease ที่ยังไม่หมดอายุถูกข้าม หมดอายุแล้วหยิบใหม่ แก้ยอดเป็น 99.95 ระหว่างส่ง revision 2 ถึงปลายทาง พักที่ MChat ส่งเฉพาะที่กำลังส่งอยู่ 3 จาก 12 ถอนสิทธิ์ที่ TaxFlow เขียน 0 จาก 12 และหยุดลองอัตโนมัติ คืนสิทธิ์แล้วส่งครบโดย financial_entries ยังเป็นศูนย์ ฐานชั่วคราวใช้ timezone ของเครื่อง (Asia/Bangkok) จึงจับบั๊กเทียบเวลา lease ที่ฐาน UTC ไม่แสดง

## TF2.1

smoke.cjs แนบรูปผ่าน Chrome หน้า /tax ผ่าน CSP connect-src และเปิดลิงก์ได้ไฟล์ตรงทุกไบต์ documents_check.py ตรวจ CORS เฉพาะ MChat ชื่อไฟล์ ../../ ไม่หลุดจากโฟลเดอร์ ตั๋วใช้ซ้ำ 409 ไฟล์ซ้ำเก็บครั้งเดียว ไฟล์ปลอมชนิด 415 เกิน 20 MB 413 ทั้งมีและไม่มี Content-Length ไม่เหลือไฟล์ค้าง ตั๋วแก้ไข/หมดอายุ/ข้ามเอกสาร/ข้ามพื้นที่ถูกปฏิเสธ ลิงก์อ่านอายุเกิน 60 วินาที 401 บัญชีอื่นได้ 404 ถอนสิทธิ์แล้วอัปโหลด อ่าน และดูรายการไม่ได้ แผน Free ไม่ได้ตั๋ว และ mchat_sources กับ financial_entries ไม่เปลี่ยน ดู [แผน TF2](../../../docs/plan/TF2-Documents.md)

## TF2.2

fake_openai.py เปิดผู้ให้บริการจำลองที่ 127.0.0.1:9911 (OPENAI_BASE_URL) ไม่เรียก OpenAI จริง smoke.cjs กด OCR ใน Chrome เห็นยอด 10000.00 และยืนยันช่อง ocr_check.py ตรวจหักครั้งเดียวและสำเนาใน MChat ถูกล้าง ขอซ้ำไม่หัก 5 คำขอพร้อมกันเรียก 1 ครั้ง คำขอที่ 11 ในนาทีได้ 429 ผู้ให้บริการล้มเหลว/อ่านไม่ได้คืนโควต้า job ค้างคืนก่อนหักใหม่ ถอนสิทธิ์ระหว่างอ่านเก็บผลไว้ส่งซ้ำโดยไม่หัก PDF 415 เอกสารคนอื่น 404 โควต้าหมด 403 ไม่เรียก OCR แล้วใช้เครดิต 1 ครั้ง ยืนยันค่าเก็บ raw เดิม ค่าผิดรูปแบบ 400 ชื่อช่องไม่ตรง 409 ผู้ใช้อื่น 404 ยืนยันครบเป็น verified และ audit ไม่มีชื่อหรือเลขภาษี

## TF2.3

stage.py ใช้ tf2_evidence.sql บนฐานแยกที่มีรายการเดิม ตรวจค่าเริ่มต้นและกันเอกสารซ้ำ smoke.cjs เห็นส่วนจับคู่และรายรับ 9,700.50 ใน Chrome evidence_check.py ตามกรณีตรวจรับ 9,700 + สลิป + 50 ทวิ 10,000/300 จับคู่ซ้ำได้ผลเดิม เอกสารยังไม่ตรวจ 404 แก้ยอดในเอกสารเป็น recheck และ 10,500 ถูกปฏิเสธโดยไม่เปลี่ยนข้อมูล แก้รายการเป็น 9,800 ได้ recheck/409 แล้วกลับ 9,700 ยืนยันได้ เอกสารผูกได้รายการเดียว จับคู่พร้อมกัน 2 คำขอชนะ 1 เกิน 5 ชิ้น 400 บัญชีอื่น 404 โอน/หนี้ 409 ลบรายการแล้วเก็บประวัติ ยกเลิกการจับคู่ล้างยอด financial_entries ยังเป็นศูนย์

## TF2.4

stage.py ใช้ tf2_month_close.sql ตรวจหนึ่งแถวต่อครั้งและช่วงเดือน month_check.py ใช้เดือน 2026-11: คิวค้างใน MChat และรายการรอตรวจใหม่ปิดไม่ได้ ปิดครั้งที่ 1 ได้ 3 รายการพร้อมรหัสหลักฐาน revision และรุ่นกฎ ปิดซ้ำหรือพร้อมกันไม่เพิ่มครั้ง CSV ตรง snapshot (hash 3 แถว ยอดตามประเภท) แก้หลังปิดแล้วครั้งที่ 1 คงเดิมแสดง changed ครั้งที่ 2 ปิด 10,300 ลบรายการแล้วส่ง revision 1 ซ้ำได้ stale ครั้งที่ 3 รายรับ 9,700 บัญชีอื่น 404 เดือน 13 400 ไม่มีครั้งนั้น 404 ไม่มี Origin 403 financial_entries ยังเป็นศูนย์ smoke.cjs เห็นส่วนปิดเดือนใน Chrome evidence_check.py ส่ง ?month=2026-12 และตรวจว่าไม่ระบุเดือนได้ 400

## TF3

stage.py ใช้ tf3_annual.sql บนรายการเดิม ตรวจค่ามาตราและ basis declared annual_check.py: verify_rules (โปรเซสแยก) 8 กรณีของกฎร่าง 2569 ผ่าน ไม่ลงนาม/แก้กฎหลังลงนาม = ล็อก ลงนามแต่กรณีไม่ผ่าน = cases_failed ปีที่ไม่มีไฟล์ = unsupported กฎทดสอบถูกเมินใน production · verify_annual ปี 2025 กับกฎทดสอบ (TAXFLOW_TEST_RULES_PATH): 31 ธ.ค. นับ 1 ม.ค. ไม่นับ 50 ทวิ 10,000/300 + ยืนยันไม่ถูกหัก 20,000 ภายใต้ 40(2) 50 ทวิ ไม่ผูกและต่างปีถูกแจ้ง โปรไฟล์ผิดรูป 400 แก้รายการระหว่างพักซิงก์ = ไม่ครบ หลังซิงก์ต้องยืนยันใหม่ ปีครบ 40(2) 41,000 / 40(8) 5,000 คืน 600 ปี 2569 กฎร่างไม่แสดงตัวเลข 2570 ไม่รองรับ บัญชีอื่น 404 smoke.cjs เห็นส่วนภาษีรายปีล็อกตัวเลขใน Chrome

## TF4

stage.py รัน migration 20261217000500 + 20261217000600 บนงาน OCR เดิม (token เริ่ม 0, TaxPilot เปิด RLS, ผู้ใช้ไม่มีจริงถูกปฏิเสธ) รอบหลัก TF1–TF3 ตั้ง TAXFLOW_PILOT_ONLY=false · pilot_check.py รีสตาร์ต MChat ด้วย flag ต่าง ๆ: บัญชีเดิมนอกกลุ่มได้ 403 pilot ทุก route ภาษี เงินยังบันทึกได้ คิวถูกพัก · admin เท่านั้น ต้องมี Origin body ผิด 400 อีเมลไม่พบ 404 เพิ่มแล้วส่งรายการค้างครั้งเดียว · บัญชีสมัครใหม่ free 403 upgrade → pro เชื่อมและซิงก์ → หมดอายุ 403 คิวพัก → subscription active และ max ใช้ได้ · ถอด/เพิ่มกลับเก็บประวัติ ข้อมูล TaxFlow ไม่ถูกแตะ · ต้นทุน OCR ตรงกับผลรวม token ใน DB (fake_openai คืน usage คงที่) งานที่อ่านไม่ได้ยังคิด token ไม่เก็บเนื้อหา · ซ้อมปิด: ปิดเฉพาะภาษีรายปี → ปิดทั้งโมดูล (ทุก route 404 แชท/dashboard ใช้ได้ คิวเก็บไว้ไม่ส่ง) → เปิดกลับส่งครั้งเดียว เอกสารและการปิดเดือนเดิมครบ

## รันซ้ำจาก MChat ใน PowerShell หน้าต่างใหม่

ใช้ Python 3.12, Node 26, Chrome และไดเรกทอรีใหม่ ห้ามคัดลอก .env ใด ๆ เข้า staging คำสั่งติดตั้งและ build ต้องสำเร็จก่อนรัน ใช้โฟลเดอร์ชั่วคราวใหม่ทุกครั้งที่เปลี่ยนซอร์ส

~~~powershell
$ErrorActionPreference = 'Stop'
$v = Join-Path $env:TEMP ('mchat-stage-' + [guid]::NewGuid())
$d = 'Z:\Dev_Proj\4_RND\d_TaxFlow'
$c = "$v/mchat-check"
$w = "$v/tfweb"
python -m venv $v
$py = "$v/Scripts/python.exe"
& $py -m pip install -r tests/tf0/staging/requirements.txt
npm.cmd install --prefix $v --ignore-scripts @embedded-postgres/windows-x64@19.0.0-beta.20
New-Item -ItemType Directory -Path $c,$w | Out-Null
Copy-Item src,public,prisma,package.json,package-lock.json,tsconfig.json,next.config.ts,postcss.config.mjs,eslint.config.mjs,tests/tf0/staging/smoke.cjs -Destination $c -Recurse
New-Item -ItemType Directory -Force "$c/tests/tf4" | Out-Null
Copy-Item tests/tf4/ocr_stats_db.test.ts -Destination "$c/tests/tf4"
Copy-Item "$d/frontend-web/package*.json","$d/frontend-web/src","$d/frontend-web/index.html","$d/frontend-web/vite.config.ts","$d/frontend-web/tsconfig*.json" -Destination $w -Recurse
Copy-Item "$d/backend/app" -Destination "$v/tfapp" -Recurse
Copy-Item "$d/backend/alembic/versions/tf0_profile.sql","$d/backend/alembic/versions/tf1_sources.sql","$d/backend/alembic/versions/tf2_evidence.sql","$d/backend/alembic/versions/tf2_month_close.sql","$d/backend/alembic/versions/tf3_annual.sql",tests/tf0/staging/stage.py,tests/tf0/staging/queue_stress.py,tests/tf0/staging/documents_check.py,tests/tf0/staging/ocr_check.py,tests/tf0/staging/fake_openai.py,tests/tf0/staging/evidence_check.py,tests/tf0/staging/month_check.py,tests/tf0/staging/annual_check.py,tests/tf0/staging/pilot_check.py -Destination $v
npm.cmd ci --prefix $w --ignore-scripts
npm.cmd ci --prefix $c --ignore-scripts
Push-Location $c
$env:NEXT_PUBLIC_TAXFLOW_ENABLED = 'true'
$env:TAXFLOW_PUBLIC_URL = 'http://127.0.0.1:9900'
try { npm.cmd run build } finally { Pop-Location }
node --test tests/tf0/password.test.mjs
& $py -X utf8 "$v/stage.py"
~~~

ค่าเริ่มต้นทดสอบ webhook จำลองเท่านั้น หากต้องการทดสอบสร้างและปิด Checkout เพิ่ม ให้ตั้ง CHECKOUT_TEST=1 และ STRIPE_SECRET_KEY ผ่านตัวจัดการความลับใน process ทดสอบเท่านั้น รองรับเฉพาะ sk_test_ แล้วรัน stage.py อีกครั้ง ไม่มีการกรอกบัตรหรือชำระเงิน โปรแกรมส่งออกสถานะล้มเหลวเมื่อเปิดตรวจ Checkout แล้วได้ 503 แม้การจัดการข้อผิดพลาดจะผ่าน
