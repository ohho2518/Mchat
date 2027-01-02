# TF4-GO Checklist — ก่อน merge PR #2 (ข้อ 1–3)

> เจ้าของเป็นผู้รันเองทุกคำสั่ง · ฐานเป้าหมาย = Supabase **production** ของ MChat
> ⚠️ Vercel deploy production จาก `main` อัตโนมัติ → **merge PR #2 หลังจากข้อ 1–3 ผ่านครบแล้วเท่านั้น**
> migration ทั้ง 11 ตัวเป็นแบบเพิ่มอย่างเดียว โค้ดที่รันอยู่ตอนนี้ (1.3.0, `fe6eba1`) ใช้กับฐานที่ migrate แล้วได้ตามปกติ

คำสั่งทั้งหมดเป็น Windows PowerShell 5.1 (ไฟล์ SQL เขียนแบบไม่มี BOM เพื่อให้ Postgres อ่านได้) รันจากโฟลเดอร์โครงการ โดย checkout branch `tf/taxflow-tf1-tf4` (มีโฟลเดอร์ migration ครบ)

---

## 0. เตรียม (ครั้งเดียว)

- [ ] ติดตั้ง `pg_dump`: `winget install --id PostgreSQL.PostgreSQL.17 -e` (ในตัวติดตั้งเลือกแค่ **Command Line Tools** ได้)
  ```powershell
  $pgbin = "C:\Program Files\PostgreSQL\17\bin"
  & "$pgbin\pg_dump.exe" --version     # ต้องเป็น 17.x (ใช้ได้กับ Supabase 15 และ 17)
  ```
- [ ] ใส่ connection string แบบไม่แสดงบนจอ (ใช้ **Direct connection / Session pooler port 5432** จาก Supabase → Settings → Database ไม่ใช่ pooler 6543):
  ```powershell
  $s = Read-Host "DIRECT_URL (production)" -AsSecureString
  $env:DIRECT_URL   = [Net.NetworkCredential]::new('', $s).Password
  $env:DATABASE_URL = $env:DIRECT_URL     # Prisma CLI ต้องมีทั้งสองตัว
  ```
  ค่าที่ตั้งใน session มาก่อนไฟล์ `.env` เสมอ · ปิดหน้าต่าง PowerShell เมื่อเสร็จงานเพื่อล้างค่า

## 1. สำรองฐานข้อมูล

- [ ] สำรอง schema `public` ทั้งหมด (รวม `_prisma_migrations`) เก็บ**นอกโฟลเดอร์โครงการ**:
  ```powershell
  $bak = "D:\Backup\MChat\mchat-prod-$(Get-Date -Format yyyyMMdd-HHmm).dump"
  New-Item -ItemType Directory -Force (Split-Path $bak) | Out-Null
  & "$pgbin\pg_dump.exe" --dbname "$env:DIRECT_URL" --schema=public --format=custom --no-owner --no-privileges --file $bak
  ```
- [ ] ตรวจว่าไฟล์ใช้ได้:
  ```powershell
  (Get-Item $bak).Length / 1MB
  & "$pgbin\pg_restore.exe" --list $bak | Select-String 'TABLE DATA public "?(User|Transaction|Payment|UsageQuota)"?'
  ```
  ต้องเห็นทั้ง 4 ตาราง · ไฟล์นี้มีข้อมูลส่วนบุคคลของผู้ใช้ เก็บในที่ปลอดภัย ห้ามใส่ใน git หรือโฟลเดอร์แชร์

## 2. รัน migration 11 ตัว

- [ ] ตรวจสถานะก่อนรัน:
  ```powershell
  npx prisma migrate status
  ```
  ตรวจ 2 อย่าง
  1. บรรทัด `Datasource "db" ... at "<host>"` ต้องเป็น host ของ Supabase **production** ถ้าไม่ใช่ → หยุด
  2. รายการที่ยังไม่รันต้องเป็น **11 ตัวนี้เท่านั้น**:
     `20261217000100_taxflow_connection` · `…000200_taxflow_outbox` · `…000300_taxflow_trigger` · `…000400_taxflow_lease` · `…000500_tax_ocr_job` · `…000600_tf4_pilot` · `20261218000000_tf4_ocr_providers` · `…000100_tf4_tax_ocr_quota` · `…000200_tf4_ocr_cost_unpriced` · `…000300_tf4_ocr_model_tracking` · `…000400_tf4_ocr_names_cap`

- [ ] **ถ้า `20260531041332_init` อยู่ในรายการที่ยังไม่รันด้วย** (ฐานเคยสร้างด้วย `db push`) → ห้าม deploy ทันที ตรวจว่าฐานตรงกับ schema ของ `main` ก่อน:
  ```powershell
  cmd /c "git show b7e78ba:prisma/schema.prisma > %TEMP%\schema-main.prisma"   # ใช้ cmd เพราะ > ของ PowerShell 5.1 เขียนเป็น UTF-16
  npx prisma migrate diff --from-url "$env:DIRECT_URL" --to-schema-datamodel "$env:TEMP\schema-main.prisma" --script
  ```
  - ผลว่าง (หรือมีแค่ `-- This is an empty migration.`) → `npx prisma migrate resolve --applied 20260531041332_init` แล้วรัน `migrate status` ใหม่
  - มีคำสั่ง SQL ออกมา → **หยุด** ส่งผลมาให้ตรวจก่อน (ฐานจริงไม่ตรงกับโค้ด)

- [ ] รัน:
  ```powershell
  npx prisma migrate deploy
  ```
  ต้องจบด้วย `All migrations have been successfully applied.` · ถ้าตัวใดล้ม → ไปที่ **R1** ด้านล่าง

- [ ] ตรวจหลังรัน:
  ```powershell
  npx prisma migrate status        # ต้องได้ "Database schema is up to date!"
  @'
  SELECT 'tables' k, count(*)::text v FROM information_schema.tables
   WHERE table_schema='public' AND table_name IN ('TaxFlowConnection','TaxSyncOutbox','TaxOcrJob','TaxPilot')
  UNION ALL SELECT 'taxOcrCount', count(*)::text FROM information_schema.columns
   WHERE table_name='UsageQuota' AND column_name='taxOcrCount'
  UNION ALL SELECT 'trigger', count(*)::text FROM pg_trigger WHERE tgname='taxflow_change';
  '@ | ForEach-Object { [IO.File]::WriteAllText("$env:TEMP\tf-check.sql", $_) }
  npx prisma db execute --file "$env:TEMP\tf-check.sql" --schema prisma/schema.prisma
  ```
  `db execute` ไม่แสดงผลลัพธ์ ใช้ดูว่ารันผ่านไม่ error · ถ้าต้องการดูค่า ให้รันคำสั่ง SELECT เดียวกันใน Supabase → SQL Editor (ต้องได้ tables 4 · taxOcrCount 1 · trigger 1)
- [ ] เปิด `/api/health` ของ production ต้องได้ db ok และลองบันทึกรายการ 1 ครั้งในแอป (โค้ดเดิมยังทำงานกับฐานใหม่)

> trigger `taxflow_change` บนตาราง Transaction จะเพิ่มคิวเฉพาะผู้ใช้ที่เชื่อม TaxFlow และเปิดซิงก์แล้ว ตอนนี้ยังไม่มีใคร จึงไม่มีผลกับการบันทึกรายการตามปกติ

## 3. ตั้ง env ใน Vercel (Production และ Preview)

Vercel → Project mchat → Settings → Environment Variables

- [ ] ค่าเหล่านี้ **ไม่ตั้ง หรือไม่ใช่ `true`** (โค้ดเปิดเฉพาะเมื่อเป็น `"true"`):
  `TAXFLOW_ENABLED` · `TAXFLOW_SYNC_ENABLED` · `TAXFLOW_DOCUMENTS_ENABLED` · `TAXFLOW_ANNUAL_ENABLED` · `NEXT_PUBLIC_TAXFLOW_ENABLED`
- [ ] `TAXFLOW_PILOT_ONLY` — **ไม่ตั้ง** (ค่าใดก็ตามที่ไม่ใช่ `"false"` = จำกัดเฉพาะกลุ่มนำร่อง)
- [ ] ยังไม่ต้องตั้ง `TAXFLOW_URL` · `TAXFLOW_PUBLIC_URL` · `TAXFLOW_SHARED_SECRET` · `TAXFLOW_OCR_PROVIDERS` · `ANTHROPIC_API_KEY` · `GEMINI_API_KEY` (เป็นของขั้นเปิด pilot / TF4-OCR-DECIDE)
- [ ] `OCR_PROVIDERS` (สลิป) — ไม่ตั้ง = `openai` เหมือนเดิม ไม่ต้องแก้

พร้อม merge เมื่อ: ข้อ 1 มีไฟล์สำรองที่ตรวจแล้ว · ข้อ 2 `up to date` และ `/api/health` ปกติ · ข้อ 3 flag ปิดครบ
→ กด **Ready for review** ใน PR #2 แล้ว merge → หลัง deploy ตรวจ `/api/health`, chat, OCR สลิป, หน้า pricing และหน้า settings (ต้องไม่เห็นเมนู TaxFlow)

---

## Rollback

เลือกระดับที่เบาที่สุดที่แก้ปัญหาได้ ส่วนใหญ่ **ไม่ต้องย้อนฐานข้อมูล** เพราะ migration เป็นแบบเพิ่มอย่างเดียว

### R1 — migration ล้มระหว่าง `migrate deploy` (ยังไม่ merge)
6 ตัวแรกอยู่ใน `BEGIN…COMMIT` ล้มแล้วไม่ค้าง · 5 ตัวหลัง (`20261218*`) บางตัวมีหลายคำสั่งอาจค้างครึ่งทาง
1. ดูชื่อที่ล้มจาก `npx prisma migrate status`
2. รันสคริปต์ R3 (ใช้ `IF EXISTS` ทั้งหมด ใช้ได้กับสภาพค้างครึ่งทาง) เพื่อล้างทุกอย่างของ TaxFlow กลับสู่สภาพก่อนเริ่ม
3. ส่ง error มาให้ตรวจก่อนรันใหม่ · ระบบ production ยังเป็นโค้ดเดิม ไม่กระทบผู้ใช้

### R2 — หลัง merge แล้วแอปมีปัญหา (ย้อนเฉพาะโค้ด)
- เร็วที่สุด: Vercel → Deployments → เลือก production deployment ของ 1.3.0 (`fe6eba1`, tag `v1.3.0` · ห้ามย้อนไป `b7e78ba` เพราะสมัครสมาชิกใช้ไม่ได้) → **Instant Rollback**
- แล้วเปิด PR revert: `gh pr view 2 --json mergeCommit` เอา SHA → `git revert -m 1 <SHA>` บน branch ใหม่ → PR → merge
- ฐานข้อมูลคงไว้ได้ โค้ดเดิมไม่ใช้ตาราง/คอลัมน์ใหม่

### R3 — ย้อนฐานข้อมูลทั้งหมด (เฉพาะเมื่อจำเป็นจริง และ**ทำหลัง R2** ไม่เช่นนั้นโค้ดใหม่จะพัง)
ข้อมูลที่หาย: การเชื่อม TaxFlow, คิวซิงก์, งาน OCR เอกสารภาษี, รายชื่อนำร่อง, ตัวนับโควต้าเอกสารภาษี (ข้อมูลเดิมของ MChat ไม่ถูกแตะ)
```powershell
@'
BEGIN;
DROP TRIGGER IF EXISTS taxflow_change ON public."Transaction";
DROP FUNCTION IF EXISTS public.enqueue_taxflow();
DROP TABLE IF EXISTS "TaxSyncOutbox";
DROP TABLE IF EXISTS "TaxFlowConnection";
DROP TABLE IF EXISTS "TaxPilot";
DROP TABLE IF EXISTS "TaxOcrJob";
ALTER TABLE "UsageQuota" DROP COLUMN IF EXISTS "taxOcrCount";
DELETE FROM "_prisma_migrations" WHERE migration_name IN (
  '20261217000100_taxflow_connection','20261217000200_taxflow_outbox','20261217000300_taxflow_trigger',
  '20261217000400_taxflow_lease','20261217000500_tax_ocr_job','20261217000600_tf4_pilot',
  '20261218000000_tf4_ocr_providers','20261218000100_tf4_tax_ocr_quota','20261218000200_tf4_ocr_cost_unpriced',
  '20261218000300_tf4_ocr_model_tracking','20261218000400_tf4_ocr_names_cap');
COMMIT;
'@ | ForEach-Object { [IO.File]::WriteAllText("$env:TEMP\tf-rollback.sql", $_) }
npx prisma db execute --file "$env:TEMP\tf-rollback.sql" --schema prisma/schema.prisma
npx prisma migrate status     # ต้องเหลือ 11 ตัว "not yet been applied"
```

### R4 — ฐานเสียหายนอกเหนือจากนี้ → กู้จากไฟล์สำรองข้อ 1
```powershell
& "$pgbin\pg_restore.exe" --dbname "$env:DIRECT_URL" --clean --if-exists --no-owner --no-privileges --schema=public $bak
```
⚠️ เขียนทับข้อมูลทั้ง schema `public` ด้วยสภาพตอนสำรอง รายการที่ผู้ใช้บันทึกหลังจากนั้นจะหาย ใช้เป็นทางสุดท้าย และปิดแอปชั่วคราวก่อนกู้
