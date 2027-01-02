# CLAUDE.md

<!-- CENTER-PROTOCOL-POINTER:START — ต้นฉบับ 0_CORE\CENTER._Protocol\POINTER_BLOCK_CENTER.md · ห้ามแก้เฉพาะในโครงการนี้ -->
## 📐 มาตรฐานกลาง (CENTER._Protocol) — ต้องตรวจทุกครั้งก่อนเริ่มงาน

ทุก session ที่ทำงานในโครงการนี้ **ต้องเปิด `Z:\Dev_Proj\0_CORE\CENTER._Protocol\README.md` ก่อนเริ่มงาน** แล้วทำให้โครงการนี้ตรงกับโปรโตคอลกลางล่าสุด

1. **เทียบ** ตารางใน README กับหัวข้อ `## 📐 โปรโตคอลกลางที่ทำตามแล้ว` ใน `PROJECT_STATUS.md` ของโครงการนี้
2. **มีโปรโตคอลใหม่ หรือขึ้นเวอร์ชันใหม่** ที่เกี่ยวกับโครงการนี้ → อ่านจากต้นฉบับ แล้วปรับโครงการให้ตรง (หรือบันทึกเหตุผลถ้ายกเว้น)
3. **บันทึก** ในหัวข้อนั้นของ PROJECT_STATUS: `PROTOCOL-xxx · เวอร์ชันที่ทำตาม · วันที่ · หมายเหตุ/ข้อยกเว้น` (ยังไม่มีหัวข้อ → สร้าง)
4. งานที่ต้องเปิดโปรโตคอลก่อนเสมอ: รับเงิน/QR → 005 · 006 · LINE Login → 003 · สมาชิก/สิทธิ์หลังจ่าย → 001 · Affiliate → 002 · วางแผน/ส่งงาน → 004 · **ขึ้นเลขเวอร์ชัน/ปล่อยงาน → 007**
5. อ่านจากต้นฉบับเท่านั้น — **ห้ามคัดลอกเอกสารโปรโตคอลมาไว้ในโครงการ** · เจอข้อผิดในโปรโตคอล → แก้ที่ต้นฉบับ (สำรองก่อน)
<!-- CENTER-PROTOCOL-POINTER:END -->


This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

---

## Project Overview

**MChat** คือ Web App (PWA) บันทึกรายรับรายจ่ายแบบแชทภาษาไทย  
ผู้ใช้พิมพ์ข้อความธรรมดา เช่น `"จ่ายค่าน้ำมัน 500 วันนี้"` ระบบจะแยกหมวด สรุปยอด และแสดงใน Dashboard อัตโนมัติ  
**กลุ่มผู้ใช้:** เจ้าของร้านเล็ก, เกษตรกร, ฟรีแลนซ์, บุคคลทั่วไป

---

## Tech Stack

| Layer | Technology |
|---|---|
| Frontend | Next.js 16.2.6 (App Router) + React 19 + TypeScript 5 |
| Styling | Tailwind CSS v4 + tailwind-merge + clsx |
| Charts | Recharts v3 |
| Forms | React Hook Form v7 + Zod v4 + @hookform/resolvers |
| Icons | lucide-react |
| Auth | NextAuth.js v4 (JWT strategy, credentials only) |
| Payment | Stripe Checkout (บัตร + PromptPay, THB) — ช่องทางหลัก · Omise + manual PromptPay — สำรอง |
| Database | Supabase PostgreSQL + Prisma ORM v6 |
| Voice | Web Speech API built-in (lang=th-TH) |
| OCR | `src/lib/ocr/vision.ts` เลือกผู้ให้บริการตามลำดับใน `OCR_PROVIDERS`: `openai` = `gpt-4o-mini` (ค่าเริ่มต้น, ปิด 2027-01-14) · `haiku` = `claude-haiku-5-5` thinking adaptive/effort low (แนะนำ) · `claude` = `claude-sonnet-5-5` · `gemini` = `gemini-3.6-flash` · ราคาใน `src/lib/ocr/prices.ts` |
| Export | xlsx + papaparse |
| PWA | public/manifest.json + public/sw.js + src/app/PwaRegister.tsx |
| Package manager | npm |
| Deploy | Vercel + Supabase Cloud |

---

## Project Structure

```
src/
  app/
    layout.tsx              ← root layout (Sarabun font, Providers, PwaRegister)
    page.tsx                ← redirect to /chat
    login/page.tsx
    chat/page.tsx           ← หน้าหลัก: parse → confirm → save flow
    dashboard/page.tsx
    transactions/page.tsx
    categories/page.tsx
    accounts/page.tsx       ← Account CRUD
    transfers/page.tsx      ← Transfer ระหว่างบัญชี
    debts/page.tsx          ← Debt Tracking (ลูกหนี้/เจ้าหนี้)
    settings/page.tsx       ← profile edit, password change, PWA install
    pricing/page.tsx        ← plan comparison + PaymentModal (Omise + manual)
    referral/page.tsx       ← referral dashboard: code, stats, payout
    admin/page.tsx          ← admin only: analytics, users, payments, commissions
    download/page.tsx       ← landing page (public, ไม่ต้อง auth)
    ref/[code]/page.tsx     ← referral redirect → /download (public)
    api/
      health/               ← GET public health check (db status + lastCronRun) — uptime monitor ping
      cron/data-retention/  ← GET Vercel Cron (daily 02:00 ICT) — ลบข้อมูลเก่าตาม retention policy
      auth/[...nextauth]/   ← NextAuth handler
      auth/register/        ← POST สร้าง account ใหม่
      user/                 ← PATCH update profile/password
      user/quota/           ← GET OCR quota ของ user
      parser/parse/         ← POST text → ParsedTransaction (ไม่ write DB)
      parser/ocr/           ← POST image → { text, holderName } (OCR สลิป)
      transactions/         ← GET list, POST create
      transactions/[id]/    ← PUT update, DELETE soft-delete
      categories/           ← GET, POST
      categories/[id]/      ← PUT, DELETE
      accounts/             ← GET, POST
      accounts/[id]/        ← PUT, DELETE
      transfers/            ← GET, POST
      transfers/[id]/       ← PUT, DELETE
      debts/                ← GET, POST
      debts/[id]/           ← PUT, DELETE
      dashboard/summary/    ← GET summary (today + month)
      dashboard/daily-cashflow/
      dashboard/category-expense/
      events/               ← POST fire-and-forget event tracking
      feedback/             ← POST user feedback (rating + ข้อความ)
      ocr-corrections/      ← POST correction, GET admin export
      payments/             ← POST create payment, GET history
      payments/info/        ← GET promptpayPhone + omisePublicKey
      stripe/checkout/      ← POST create Stripe Checkout Session (plan/credits) → { url } (ช่องทางหลัก) — autoRenew=true → subscription รายเดือน
      stripe/status/        ← GET poll payment status by session_id
      stripe/subscription/  ← GET สถานะ auto-renew · POST cancel/resume (cancel_at_period_end)
      webhooks/stripe/      ← POST Stripe webhook → activate plan / grant credits (idempotent)
      omise/charge/         ← POST create Omise charge (PromptPay/Card) — provider สำรอง
      omise/status/         ← GET poll payment status
      webhooks/omise/       ← POST Omise webhook → activate plan
      referral/code/        ← GET lazy-create referral code
      referral/stats/       ← GET clicks/signups/conversions/commissions
      referral/commissions/ ← GET commission history ของ user
      referral/payout/      ← POST ขอถอนเงิน, GET ประวัติ
      referral/terms/       ← GET public referral terms
      ref/click/            ← POST increment referral click counter
      admin/analytics/      ← GET admin stats (30 วัน)
      admin/users/          ← GET list users
      admin/users/[id]/plan/ ← PATCH เปลี่ยน plan
      admin/payments/       ← GET pending payments
      admin/payments/[id]/  ← PATCH confirm/reject
      admin/settings/       ← GET/PATCH referral terms editor
      admin/referral/commissions/      ← GET all commissions
      admin/referral/commissions/[id]/ ← PATCH approve/cancel
      admin/referral/payouts/          ← GET all payout requests
      admin/referral/payouts/[id]/     ← PATCH pay/reject

  components/
    layout/    AppShell, Header, BottomNav, PageTracker
    chat/      ChatInput, ChatMessage, ParsedTransactionCard, VoiceInputButton, SlipUploadButton, OcrReviewModal
    dashboard/ SummaryCard, PeriodSelector, IncomeExpenseChart, CashflowLineChart, CategoryPieChart
    transactions/ TransactionTable, TransactionFilter, TransactionForm
    categories/  CategoryList, CategoryForm
    ui/        Button, Card, Input, Badge, Modal, Spinner, EmptyState, ConfirmDialog, UpgradePrompt, FeedbackButton

  lib/
    auth.ts                 ← NextAuth config
    cron.ts                 ← CRON_LAST_RUN_KEY, CronRunRecord (cron ↔ /api/health)
    features.ts             ← PLAN_LIMITS, PLAN_LABELS, PLAN_COLORS, PLAN_PRICES
    referral.ts             ← generateReferralCode()
    commission.ts           ← COMMISSION_TABLE, getPlanCode, createCommissionAfterPayment()
    stripe.ts               ← Stripe client (getStripe, STRIPE_ENABLED, getBaseUrl) — Checkout ช่องทางหลัก
    omise.ts                ← Omise client wrapper (createPromptPayCharge, createCardCharge) — provider สำรอง
    promptpay.ts            ← EMVCo PromptPay QR payload generator (CRC-16)
    parser/
      parseTransactionText.ts  ← entry point
      normalize.ts, amountParser.ts, dateParser.ts
      typeDetector.ts, categoryDetector.ts, paymentMethodDetector.ts
    db/prisma.ts            ← Prisma singleton
    export/exportExcel.ts, exportCsv.ts
    analytics/track.ts      ← trackEvent() fire-and-forget
    utils/cn.ts, password.ts
    validators/transaction.ts, category.ts  ← Zod schemas (shared API+client)

  types/transaction.ts, dashboard.ts
  data/seedCategories.ts

  proxy.ts                  ← ⚠️ auth guard (Next.js 16 อ่านไฟล์นี้ ไม่ใช่ middleware.ts) — withAuth + public routes + admin IP gate
prisma/schema.prisma, seed.ts, migrations/
public/manifest.json, sw.js, icons/
tests/parser/parseTransactionText.test.ts  ← 44 test cases
tests/e2e/                  ← Playwright E2E (19 tests)
```

---

## How to Run

```bash
npm install

# ตั้งค่า environment
cp .env.example .env.local
# แก้ DATABASE_URL, DIRECT_URL, NEXTAUTH_SECRET

# Setup database
npx prisma migrate dev
npx prisma db seed

npm run dev
# → http://localhost:3000
```

---

## How to Build

```bash
npm run build    # prisma generate && next build
npm run start    # start production server
```

---

## How to Test

```bash
# Parser unit tests (41 test cases)
npm run test:parser

# OCR provider chain (loopback fake, ไม่เรียกผู้ให้บริการจริง)
npx tsx tests/ocr/vision.test.ts

# E2E tests (Playwright) — ต้องมี dev server รันอยู่ หรือ playwright จะรันให้อัตโนมัติ
npm run test:e2e           # headless
npm run test:e2e:ui        # Playwright UI mode
npm run test:e2e:debug     # debug mode with browser

# Lint
npm run lint
```

### E2E test setup
- ต้องมี `.env.local` พร้อม `DATABASE_URL` และ `NEXTAUTH_SECRET`
- Playwright รัน `npm run dev` อัตโนมัติก่อน test
- global-setup.ts สร้าง test user (`e2e-test@mchat.test`) อัตโนมัติ
- Override credentials ด้วย env vars: `TEST_EMAIL`, `TEST_PASSWORD`
- Auth state เก็บใน `tests/e2e/.auth/user.json` (gitignored)

---

## Environment Variables

จาก `.env.example`:

```env
DATABASE_URL="postgresql://..."       # Supabase pooler URL — ใช้สำหรับ runtime queries
DIRECT_URL="postgresql://..."         # Supabase direct URL — ใช้สำหรับ prisma migrate เท่านั้น
NEXTAUTH_SECRET="..."                 # generate: openssl rand -base64 32
NEXTAUTH_URL="http://localhost:3000"  # production: https://mchat-git-main-vinit-deekhanu-s-projects.vercel.app
OPENAI_API_KEY="sk-..."               # OCR ผู้ให้บริการค่าเริ่มต้น (gpt-4o-mini)
ANTHROPIC_API_KEY="sk-ant-..."        # OCR ผ่าน Claude Haiku/Sonnet (ถ้าอยู่ใน OCR_PROVIDERS / TAXFLOW_OCR_PROVIDERS)
GEMINI_API_KEY="..."                  # OCR ผ่าน Gemini (เช่นเดียวกัน)
OCR_PROVIDERS="haiku,openai"          # ลำดับผู้ให้บริการ OCR สลิป (openai|haiku|claude|gemini) — ตัวแรกล้ม/ปฏิเสธ/ไม่มี key → ตัวถัดไป · ว่าง = openai

# Payment — Stripe เป็นช่องทางหลัก (ถ้าไม่ตั้ง /pricing จะ fallback manual PromptPay)
STRIPE_SECRET_KEY="sk_test_..."       # สร้าง Checkout Session + verify webhook
STRIPE_WEBHOOK_SECRET="whsec_..."     # signing secret ของ webhook endpoint /api/webhooks/stripe
```

> ⚠️ Webhook (`/api/webhooks/*`) เป็น **public route** ใน `proxy.ts` แล้ว — Stripe/Omise เรียกโดยไม่มี session ต้องไม่โดน auth guard (ความปลอดภัยอยู่ที่ signature verification ในแต่ละ handler)

> ทั้ง `DATABASE_URL` และ `DIRECT_URL` จำเป็นต้องมีทั้งคู่ — ดู URL แต่ละแบบได้ที่ Supabase Dashboard → Settings → Database → Connection string

---

## Architecture Notes

### Chat Flow (หน้าหลัก)
```
User types text
  → POST /api/parser/parse  (rule-based, no DB write)
  → ParsedTransactionCard แสดงผล + confidence score
  → ถ้า confidence < 0.6 → warning สีแดง "กรุณาตรวจสอบก่อนบันทึก"
  → User กด ยืนยัน → POST /api/transactions
  → User กด ยกเลิก → ไม่บันทึก
```

### Auth Flow
- **`src/proxy.ts`** คือ auth guard ตัวจริง — **Next.js 16 เปลี่ยนชื่อ `middleware.ts` → `proxy.ts`** ถ้าไปเขียน logic ไว้ใน `middleware.ts` Next จะ**เมินเงียบ ๆ ไม่มี error** (เคยพลาดมาแล้ว: public routes + Vercel cron ตายสนิทบน production นาน 1 เดือน จน Supabase pause)
- ใช้ `withAuth` จาก NextAuth — redirect ทุก route ไป `/login` ยกเว้น PUBLIC_PREFIXES (`/login`, `/download`, `/privacy-policy`, `/terms`, `/ref/*`, `/api/auth/*`, `/api/ref/*`, `/api/referral/terms`, `/api/cron/*`, `/api/health`, `/api/webhooks/*`)
- JWT token เก็บ `userId` ผ่าน `callbacks.jwt` → `callbacks.session` → `session.user.id`
- ทุก API route: `getServerSession(authOptions)` → 401 ถ้าไม่มี session

### Parser Pipeline
```
input → normalize → extractAmount → extractDate → detectType → detectCategory → detectPaymentMethod → calculateConfidence
```
Type detection priority (fixed): **transfer > debt > expense > income**

### Dashboard
- `GET /api/dashboard/summary` คืน today + month totals (exclude transfer/debt)
- `GET /api/dashboard/daily-cashflow?days=N` คืน array วันต่อวัน
- `GET /api/dashboard/category-expense?period=...` คืน breakdown ตามหมวดหมู่
- Dashboard page group daily → monthly เมื่อ period = "year"

### OCR Slip Flow
```
User กดปุ่มกล้อง → เลือกรูป/ถ่ายภาพ
  → SlipUploadButton resize → POST /api/parser/ocr
  → route ดึง Account.name ทั้งหมดของ user จาก DB
  → ส่งชื่อบัญชีไปใน prompt → readImage() ตามลำดับ OCR_PROVIDERS อ่านสลิป
  → return { text, holderName }
  → ChatInput เก็บ holderName ไว้ใน pendingHolder state
  → User Submit → handleSubmit(text, holderName)
  → parse → MsgParsed บันทึก holderName
  → ยืนยัน → POST /api/transactions พร้อม holderName
```
- เปรียบเทียบชื่อใน slip กับ **Account.name** ของ user (ไม่ใช่ user.name)
- ถ้าชื่อผู้โอน = บัญชีของตัวเอง → รายจ่าย | ถ้าชื่อผู้รับ = บัญชีของตัวเอง → รายรับ
- ถ้าผู้รับเป็นชื่อร้านค้า → รายจ่าย (ชำระ...)
- Memo/บันทึกในสลิปจะถูกใส่ใน text เพื่อให้ parser จับ keyword → หมวดหมู่อัตโนมัติ

### Database
- Soft delete เท่านั้น: `status = 'deleted'` (ห้าม hard delete Transaction)
- ทุก query filter: `status: { not: 'deleted' }`
- Transfer/Debt type ไม่นับใน dashboard sum (filter `type: { in: ['income','expense'] }`)
- Schema มี model: `User`, `Account`, `Category`, `CategoryKeyword`, `Transaction`, `Transfer`, `Debt`, `AppEvent`, `Feedback`, `OcrCorrection`, `ReferralCode`, `Referral`, `Commission`, `PayoutRequest`, `SiteSetting`, `UsageQuota`, `Payment`, `TaxFlowConnection`, `TaxSyncOutbox`, `TaxOcrJob`, `TaxPilot`
- `Transaction` มี field `holderName` (String?) — ชื่อคู่ค้าจากสลิป OCR
- `User` มี field `plan` (FREE/PRO/MAX), `planExpiresAt`, `stripeCustomerId`, `stripeSubscriptionId`, `subscriptionStatus` (auto-renew)
- `Payment` มี `stripeSessionId`, `stripeSubscriptionId`, `stripeInvoiceId` (unique — กัน webhook เติม renewal ซ้ำ)
- Auto-renew = Stripe subscription รายเดือน (`mode:'subscription'`, บัตรอย่างเดียว เพราะ PromptPay recur ไม่ได้) — คู่ขนานกับ one-time เดิม
- CRUD API+UI ครบ: accounts, transfers, debts

---

### TaxFlow (TF1–TF4 · Local Staging เท่านั้น · ปิดเป็นค่าเริ่มต้น)
- หน้า `src/app/tax/page.tsx` + `src/components/tax/TaxDocuments.tsx` · API `api/taxflow/` (เชื่อม/ซิงก์) และ `api/taxflow/documents/` (ตั๋วอัปโหลด, ลิงก์อ่าน, รายการ)
- `src/lib/taxSync.ts` คิว TaxSyncOutbox (trigger + lease 30 วิ) · `src/lib/taxflowFiles.ts` ตั๋ว HMAC อายุ 60 วิ
- `api/taxflow/evidence/` + `src/components/tax/TaxEvidence.tsx` จับคู่เอกสารกับรายการ (TF2.3) — คำนวณที่ TaxFlow จากค่าที่ยืนยันแล้วเท่านั้น · GET ต้องมี `?month=YYYY-MM` (≤200 รายการ/เดือน, flag `truncated`)
- `api/taxflow/months/` + `src/components/tax/TaxMonths.tsx` ปิดเดือน (TF2.4) — snapshot แบบเพิ่มอย่างเดียว + SHA-256 ที่ TaxFlow (`mchat_month_closes`) · คิว TaxSyncOutbox ค้างในเดือนนั้น → 409 `pending-sync` · ส่งออก CSV จาก snapshot · คิวค้างของ connection นั้น**เดือนใดก็ได้** → 409 (รายการย้ายเดือนกระทบทั้งสองเดือน คิวไม่เก็บเดือนเดิม)
- `api/taxflow/annual/` + `src/components/tax/TaxAnnual.tsx` ภาษีรายปี (TF3) — MChat ไม่คำนวณภาษี TaxFlow คำนวณจากไฟล์กฎ `backend/app/modules/tax/rules/th-pit-<พ.ศ.>.json` ที่ลงนามแล้วเท่านั้น (approval.json ตรง SHA-256 + cases ผ่าน) ห้ามใช้กฎปีอื่นแทน ห้ามแก้ไฟล์กฎโดยไม่ผ่านผู้เชี่ยวชาญ · flag `TAXFLOW_ANNUAL_ENABLED`
- `src/lib/taxOcr.ts` + `src/lib/taxOcrJob.ts` OCR เอกสารภาษี: model `TaxOcrJob` unique (userId, documentId) = หักโควต้า/เครดิตครั้งเดียวต่อ job, ล้มเหลวคืนในธุรกรรมเดียวกัน · โควต้าแยกจากสลิป: `UsageQuota.taxOcrCount` เทียบ `PLAN_LIMITS[plan].taxOcrPerMonth` (Pro 20 · Max 100) เกินแล้วหัก `TAX_OCR_CREDIT_COST` (2) เครดิตต่อเอกสาร · `TaxOcrJob.charge` = `tax-quota` | `credits:N` | `none` (ค่าเดิม `quota`/`credit` คืนเข้าโควต้าสลิป/1 เครดิต)
- ไฟล์เอกสารส่งตรงจากเบราว์เซอร์ไป TaxFlow ไม่ผ่าน MChat · `TAXFLOW_PUBLIC_URL` ต้องตั้งตอน build (CSP connect-src)
- ⚠️ SQL ดิบที่เทียบคอลัมน์ `timestamp` (ไม่มี zone) ห้าม bind JS `Date` ตรง ๆ — Prisma ส่งเป็น timestamptz แล้วถูกแปลงตาม TimeZone ของ session ให้ใช้ `${d.toISOString()}::timestamptz AT TIME ZONE 'UTC'`
- กลุ่มนำร่อง (TF4): `src/lib/taxPilot.ts` + model `TaxPilot` (เก็บ removedAt ไม่ลบแถว) ตรวจใน `linkedWorkspace()` และ `/api/taxflow` ก่อนตรวจแผน คนนอกกลุ่ม → 403 `pilot` คิวซิงก์ถูกพัก · พัก/ยกเลิกเชื่อมต่อทำได้เสมอ · แอดมิน `api/admin/taxflow/` + `src/components/tax/TaxPilotAdmin.tsx` (เพิ่ม/ถอด + ต้นทุน OCR จาก `TaxOcrJob.costMicros` แยกตาม `TaxOcrJob.model`) · `TAXFLOW_PILOT_ONLY` ค่าอื่นที่ไม่ใช่ `"false"` = จำกัดกลุ่ม · `TaxOcrJob.model` = รุ่นที่ผู้ให้บริการรายงานว่าตอบจริง ราคาหาด้วย `priceKey()` = ชื่อใน `PRICES` หรือชื่อ snapshot ที่ยืนยันกับเอกสารผู้ให้บริการแล้วใน `SNAPSHOTS` เท่านั้น (ตรวจด้วย `Object.hasOwn`) ชื่ออื่นไม่คิดราคา · เพิ่มชื่อใน `SNAPSHOTS` ได้เมื่อยืนยันว่าเป็นรุ่นเดียวกันราคาเดียวกัน · `TaxOcrJob.unpricedModels` เก็บชื่อที่ไม่พบราคา ณ ตอนรับคำตอบ (ไม่หายเมื่อ retry · ไม่ซ้ำ · สูงสุด 20 ชื่อต่องาน เกิน → `unpricedModelsTruncated`) · ต้นทุน OCR หน้า admin คำนวณใน `src/lib/taxOcrStats.ts` (`ocrStats()`) ใน transaction RepeatableRead เดียว (ยอดรวม แถวรายรุ่น ชื่อที่ไม่มีราคา assumedJobs เป็นภาพเวลาเดียวกัน) นับชื่อที่ไม่มีราคาจากทุกงานของเดือน อ่านทีละ 1,000 แถวด้วย `id > lastId` (ห้ามใช้ cursor + skip: แถวท้ายหน้าที่ย้ายเดือนทำให้ข้ามแถวถัดไป) แล้วแสดง 20 อันดับแรก · ทดสอบกับฐานจริงใน staging `tests/tf4/ocr_stats_db.test.ts` (stage.py เรียกให้) · `modelAssumed` = มีคำตอบที่ไม่ระบุชื่อรุ่น ราคาคิดตามรุ่นที่ขอ (ประมาณการ) · หน้า admin จัดแถวรายรุ่นตามรุ่นสุดท้ายของงาน และแสดงชื่อรุ่นเป็นข้อความเท่านั้น ห้ามใช้เป็น key ของ object ไม่พบราคา → `costUnpriced=true` และหน้า admin แจ้งว่าต้นทุนไม่ครบ · งาน OCR ค้าง (running > 2 นาที) ถูกปิดและคืนสิทธิ์ใน transaction แยกก่อนหักใหม่
- Flags: `TAXFLOW_ENABLED`, `TAXFLOW_SYNC_ENABLED`, `TAXFLOW_DOCUMENTS_ENABLED`, `TAXFLOW_ANNUAL_ENABLED`, `TAXFLOW_PILOT_ONLY`, `NEXT_PUBLIC_TAXFLOW_ENABLED` · ผู้ให้บริการ OCR เอกสารภาษี `TAXFLOW_OCR_PROVIDERS` (เช่น `claude,gemini,openai`, ค่าเริ่มต้น openai) · ราคาต่อรุ่นอยู่ใน `src/lib/ocr/prices.ts` คิดตอนเรียกแล้วเก็บเป็น `costMicros` ต่อ job · ทดสอบ chain `npx tsx tests/tf4/ocr_providers.test.ts` · ทดสอบ `tests/tf0/staging/` · แผน `docs/plan/TF1-*.md`, `TF2-Documents.md`, `TF3-Annual.md`, `TF4-Pilot.md`

### Keep-alive / Cron
- Supabase free tier **pause project เมื่อไม่มี activity 7 วัน** → ทุก DB query พัง (เกิดจริง 2026-07-06)
- กันด้วย 2 ชั้น: Vercel Cron รายวัน (`/api/cron/data-retention`) + uptime monitor ภายนอก ping `/api/health` ทุก 5–15 นาที
- Cron เขียน `SiteSetting['cron:data-retention:lastRun']` ทุกครั้งที่รันสำเร็จ → เช็คว่ารันจริงไหมได้จาก `/api/health` (ไม่ต้องเปิด Vercel logs)
- Cron route ป้องกันด้วย `CRON_SECRET` (Bearer header) — ถ้าไม่ตั้ง env นี้ route จะเปิดสาธารณะ

---

## Coding Rules

### API Routes
- ทุก async route: `try/catch` + return `{ error: string }` JSON
- Validate ด้วย Zod `.safeParse()` ก่อนแตะ DB เสมอ
- ใช้ Prisma เท่านั้น ห้าม raw SQL
- เช็ค session ก่อนทุก operation

### Parser (`src/lib/parser/`)
- Logic ทั้งหมดอยู่ใน `src/lib/parser/` ห้ามใส่ใน API route
- Type detection priority คงที่: `transfer > debt > expense > income`
- เก็บ `rawText` ทุก Transaction สำหรับ debug

### Components
- ทุก component ต้องมี loading + error + empty state
- Mobile-first (design ที่ 375px ก่อน)
- สีมาตรฐาน: income `green-600`, expense `red-600`, balance `blue-600`
- Font: Sarabun (โหลดจาก Google Fonts ใน layout.tsx)

### Voice Input
- เช็ค `'SpeechRecognition' in window` ก่อนแสดงปุ่ม
- Firefox ไม่รองรับ → ซ่อนปุ่มอัตโนมัติ
- ต้อง HTTPS ใน production

### TypeScript
- strict mode เสมอ
- Validators ใน `src/lib/validators/` ใช้ทั้ง API route และ React Hook Form (ไม่เขียน Zod schema ซ้ำ)

---

## AI Working Rules

1. อ่าน `CLAUDE.md` และ `PROJECT_STATUS.md` ก่อนเริ่มงานทุกครั้ง
2. ห้าม scan ทั้งโปรเจกต์ถ้าไม่จำเป็น — อ่านเฉพาะไฟล์ที่เกี่ยวกับ task ปัจจุบัน
3. แก้เฉพาะส่วนที่เกี่ยวข้อง ห้าม rewrite ทั้งไฟล์ถ้าไม่จำเป็น
4. รักษา behavior เดิมของระบบ ห้ามเปลี่ยน business logic นอกเหนือ task
5. ถ้าไม่แน่ใจ ให้ระบุ assumption ให้ชัดเจนก่อนทำ
6. หลังทำงานเสร็จ ต้องอัปเดต `PROJECT_STATUS.md`
7. ถ้ามีการเปลี่ยน architecture, folder structure, command, DB schema หรือ coding rule → อัปเดต `CLAUDE.md`
8. ถ้ามีการเปลี่ยน feature หรือ user-facing behavior → อัปเดต `CHANGELOG.md`

---

## Common Tasks

| งาน | ไฟล์ที่เกี่ยวข้อง |
|---|---|
| เพิ่มหน้าใหม่ | `src/app/<page>/page.tsx` + เพิ่ม BottomNav ถ้าจำเป็น |
| เพิ่ม component | `src/components/<group>/ComponentName.tsx` + อัปเดต `index.ts` |
| เพิ่ม API endpoint | `src/app/api/<group>/route.ts` + validator ใน `src/lib/validators/` |
| เพิ่ม DB field | `prisma/schema.prisma` → `npx prisma migrate dev` → อัปเดต types |
| แก้ OCR prompt | `src/app/api/parser/ocr/route.ts` → buildPrompt() |
| เพิ่ม/เปลี่ยนผู้ให้บริการหรือราคา OCR | `src/lib/ocr/vision.ts` (MODELS) + `src/lib/ocr/prices.ts` |
| เพิ่ม parser keyword | `src/data/seedCategories.ts` (keywords array) → re-seed |
| แก้ parser logic | `src/lib/parser/*.ts` → รัน test ด้วย `npx tsx tests/parser/...` |
| แก้ dashboard chart | `src/components/dashboard/` + `src/app/api/dashboard/*/route.ts` |
| Export ข้อมูล | `src/lib/export/exportExcel.ts` หรือ `exportCsv.ts` |
| แก้ plan limits | `src/lib/features.ts` → PLAN_LIMITS (`ocrPerMonth` สลิป · `taxOcrPerMonth` เอกสารภาษี · `TAX_OCR_CREDIT_COST`) |
| แก้ commission rates | `src/lib/commission.ts` → COMMISSION_TABLE |
| แก้ Omise integration | `src/lib/omise.ts` + `src/app/api/omise/` |
| แก้ referral logic | `src/lib/referral.ts` + `src/app/api/referral/` |
| แก้ admin panel | `src/app/admin/page.tsx` + `src/app/api/admin/` |
| ดู event tracking | `src/lib/analytics/track.ts` + `src/app/api/events/route.ts` |

---

## Do Not Do

- ห้ามใส่ API key, password, token หรือ secret จริงลงในโค้ดหรือเอกสาร
- ห้ามลบไฟล์สำคัญโดยไม่ได้รับคำสั่ง
- ห้ามเปลี่ยน type detection priority ใน parser (transfer > debt > expense > income)
- ห้าม hard delete Transaction (ใช้ soft delete เสมอ)
- ห้ามเปลี่ยน dependency หลักโดยไม่แจ้งเหตุผล
- ห้าม format ทั้งโปรเจกต์ถ้า task ไม่ได้ขอ
- ห้ามนำ business logic ของโปรเจกต์อื่น (dPRO / BC_Upgrade) มาใช้

---

## Important Files

| ไฟล์ | ความสำคัญ |
|---|---|
| `src/lib/parser/parseTransactionText.ts` | parser entry point — core business logic |
| `src/lib/auth.ts` | NextAuth config |
| `src/lib/features.ts` | PLAN_LIMITS, feature gates |
| `src/lib/omise.ts` | Omise payment integration |
| `src/lib/commission.ts` | Referral commission logic |
| `src/app/chat/page.tsx` | main user flow: parse → confirm → save |
| `src/app/pricing/page.tsx` | PaymentModal (Omise + manual PromptPay) |
| `src/app/referral/page.tsx` | Referral dashboard |
| `src/app/admin/page.tsx` | Admin panel (auth: ADMIN_EMAIL) |
| `src/proxy.ts` | auth guard (route protection) — **ไม่ใช่** `middleware.ts` (Next 16 เมินไฟล์นั้น) |
| `prisma/schema.prisma` | DB schema ครบ |
| `src/data/seedCategories.ts` | parser keywords + default categories |
| `src/lib/validators/transaction.ts` | Zod schemas ใช้ทั้ง API + frontend |
| `src/app/api/parser/ocr/route.ts` | OCR slip — prompt + holderName logic |
| `tests/parser/parseTransactionText.test.ts` | 44 test cases |
| `public/sw.js` | PWA service worker |

---

## Reference Docs

| เอกสาร | ตำแหน่ง |
|---|---|
| สถานะโปรเจกต์ | `PROJECT_STATUS.md` |
| Changelog | `CHANGELOG.md` |
| Project Context | `docs/MChat_PROJECT_CONTEXT.md` |
| Parser Logic | `docs/plan/PARSER_GUIDE.md` |
| API Reference | `docs/api/API_REFERENCE.md` |
| DB Schema | `docs/db/SCHEMA.md` |
| Design System | `docs/design/DESIGN_SYSTEM.md` |
| Parser Test Cases | `tests/parser/TEST_CASES.md` |
| แผนพัฒนา (archived) | `docs/plan/DEV_PLAN.md` |

*MChat | มิถุนายน 2569*
