# PROJECT_STATUS.md

**App Version:** 1.3.0 · **Stage:** on-sale (เปิดขาย 20 ก.ค. 2569) · **Type:** product

## 📐 โปรโตคอลกลางที่ทำตามแล้ว
- PROTOCOL-004 · 1.0.1 · 2026-12-17 · TODO.md เป็นแผนหลักหลังเปิดขาย
- PROTOCOL-007 · 1.2.0 · 2027-01-02 · เลขจริงอยู่ที่ package.json · แอปของเราเอง เปิดขายหลัง 1 ก.ค. 2569 → รอบเลขหน้าแรก ม.ค. 2571
- PROTOCOL-001 · 1.0.0 · 2026-12-17 · ใช้เฉพาะ TF2.2: idempotency key ต่อ job OCR และตอบ 403 เมื่อโควต้าหมด ไม่เปลี่ยนแพ็กเกจหรือการชำระเงิน · TF4: ตรวจสิทธิ์โมดูลภาษี (Free 403 upgrade, Pro/Max, หมดอายุลดเป็น Free, subscription active คงสิทธิ์) กับบัญชีเดิมและบัญชีสมัครใหม่ · 2026-12-18 โควต้า OCR เอกสารภาษีแยกต่อแผน (Pro 20 · Max 100 ต่อเดือน เกินใช้ 2 เครดิต) หมดแล้วตอบ 403 `OCR_QUOTA_EXCEEDED` ตาม 4.3 ข้อ 4 · ข้อยกเว้น: ตาราง 4.2 ให้ผู้จ่ายเงิน "ไม่จำกัด" แต่ OCR เอกสารภาษีมีต้นทุนต่อหน้าจริง (~0.37 บาท) จึงจำกัดต่อเดือนตามที่เจ้าของเลือก · ตรวจเต็มยังอยู่ใน P2-C1
- รอตรวจ 001/002/005/006 ใน P2-C1 ก่อนแก้ระบบเชิงพาณิชย์ ส่วน 003 เมื่อมีงาน LINE Login

## 📦 ประวัติเวอร์ชัน (Version History)

### 1.3.0 — 2027-01-02 · MINOR · on-sale
- **เหตุผลที่ขึ้นเลข:** PROTOCOL-007 §2.1 MINOR ข้อ "เชื่อมระบบภายนอกใหม่" (Claude Haiku 5.5 อ่านสลิป) · รวมการแก้บั๊กสมัครสมาชิกซึ่งเข้าเกณฑ์ PATCH ไว้ในรุ่นเดียวกัน
- **สิ่งที่เปลี่ยน:**
  - อ่านสลิปด้วย Claude Haiku 5.5 ก่อน ถ้าล้มจึงใช้ gpt-4o-mini (OpenAI ปิดรุ่นนี้ 2027-01-14)
  - สมัครสมาชิกและเปลี่ยนรหัสผ่านได้ (เดิมตอบ HTTP 500)
  - สลิปโอนระหว่างบัญชีตัวเองถูกตรวจก่อนกฎรายรับ
  - นโยบายความเป็นส่วนตัวระบุชื่อ Anthropic และ OpenAI (Version 2027-01)
  - log บอกผู้ให้บริการ OCR ที่ตอบและสาเหตุเมื่อสลับตัว · หน้าตั้งค่าแสดงเลขเวอร์ชันจริง
- **ส่วนที่แก้:** `src/lib/ocr/` · `src/app/api/parser/ocr/route.ts` · `src/lib/utils/password.ts` (`maxmem` 80 MiB) · `src/app/api/auth/register/route.ts` · `src/app/privacy-policy/page.tsx` · `src/app/settings/page.tsx` · dependency `@anthropic-ai/sdk` · env `OCR_PROVIDERS`, `ANTHROPIC_API_KEY`
- **ฐานข้อมูล:** ไม่มี migration · ย้อนกลับได้ด้วยการ deploy รุ่นก่อน หรือตั้ง `OCR_PROVIDERS=openai` (ใช้ได้ถึง 2027-01-14)
- **ผลกระทบ:** ภาพสลิปและชื่อบัญชีถูกส่งไป Anthropic · ผู้ใช้เดิมยังมีบันทึกความยินยอมเป็น Version 2026-06 และยังไม่ได้แจ้งการเปลี่ยนนโยบาย · รหัสผ่านและราคาเดิมไม่เปลี่ยน
- **ทดสอบ:** OCR 21/21 · parser 44/44 · password 2/2 · tsc · build · production 2027-01-02: อ่านสลิปจริงจาก Android ด้วย `claude-haiku-5-5` ใน 2.2 วินาที (ยืนยันจาก log) และล็อกอินได้ · **ยังไม่ได้ทดสอบ:** สมัครสมาชิกใหม่และเปลี่ยนรหัสผ่านบน production · ความถูกต้องกับสลิปจริงครบ 3 แบบ (รายรับ รายจ่าย โอนระหว่างบัญชีตัวเอง)
- **Deploy:** Vercel production 2027-01-02 · PR #4 `1acd82a` · PR #3 `10a04af` · PR #5 `b583386` · tag `v1.3.0` ที่ commit merge ของ PR รุ่นนี้
- **ผู้ทำ / ผู้อนุมัติ:** Claude / เจ้าของโครงการ

### 1.2.0 — 2026-06-08 · on-sale ตั้งแต่ 2026-07-20
- ปรับเข้ากติกา PROTOCOL-007 โดยคงเลขเดิมตาม package.json · รายละเอียดอยู่ใน CHANGELOG.md หัวข้อ 2026-06-08 ถึง 2026-07-20 (ก่อนมีกติกานี้ จึงไม่ได้ขึ้นเลขแยก)

## สถานะผู้ใช้

**เจ้าของยืนยัน 2026-12-17 ว่า MChat มีเฉพาะผู้ทดสอบ ยังไม่มีลูกค้าใช้งานจริง**

### ประวัติการเปิดระบบ 2026-07-20

**MChat เปิดรับเงินจริงแล้ว** — Stripe LIVE mode ทำงานครบ (บัตร + PromptPay + auto-renew) ยืนยันด้วยการชำระจริง ฿99 ผ่านตลอด flow (checkout → webhook 200 → fulfill → เปิดแผน)

---

## Last Updated

2027-01-02 — รัน Local Staging ซ้ำกับ d_TaxFlow `324b2ef` (ล็อกตัวเลขภาษีหน้าเว็บจนกว่ากฎของปีนั้นลงนาม): **98 PASS** · TF0 14/14 · `test_tax_gate.py` ฝั่ง TaxFlow 8/8 · ปรับ `smoke.cjs` และ `stage.py` ให้ตรวจว่าหน้าและ API ของ TaxFlow ไม่แสดงตัวเลขเมื่อกฎยังไม่ลงนาม **ต้องใช้กับ d_TaxFlow ตั้งแต่ `324b2ef`** · ยังไม่ครอบคลุม: หน้าคำนวณของ TaxFlow หลังกฎลงนามใน Chrome, OCR จากผู้ให้บริการจริง, Stripe Checkout, migration กับฐานจริง

2027-01-02 — รัน Local Staging เต็มชุดบนโค้ดที่รวม `main` (1.3.0) แล้ว: **98 PASS** · TF0 14/14 · แก้ตัวทดสอบ 2 จุดที่ผูกกับปี 2569 (`smoke.cjs`, `annual_check.py`) ไม่ได้แก้โค้ดแอป · รันด้วย Node 24 กับโค้ด TaxFlow ใน working tree ที่ยังไม่ได้ commit · ยังไม่ครอบคลุม: OCR จากผู้ให้บริการจริง, Stripe Checkout, migration กับฐานจริง · พบ: หน้าภาษีรายปีเปิดที่ปี 2570 ซึ่งยังไม่มีไฟล์กฎ ผู้ใช้ต้องเลือกปี 2569 เองในช่วงยื่นภาษี (ยังไม่แก้)

2027-01-02 — รวม `main` (1.3.0) เข้า branch `tf/taxflow-tf1-tf4` แก้ conflict 6 ไฟล์ · `vision.ts` ใช้ของ `main` (มี log และรหัสเหตุผล) · PR #2 ยังเป็น draft ยังไม่ merge

2027-01-02 — ออกรุ่น 1.3.0: อ่านสลิปด้วย Claude Haiku 5.5, แก้สมัครสมาชิก/เปลี่ยนรหัสผ่าน, log ผู้ให้บริการ OCR · รายละเอียดและสิ่งที่ยังไม่ได้ทดสอบอยู่ในประวัติเวอร์ชันด้านบน

2026-12-19 — เพิ่มผู้ให้บริการ OCR `haiku` (Claude Haiku 5.5 thinking adaptive/effort low, $0.10/$0.50) + ตรวจ checksum เลขผู้เสียภาษีใน `cleanFields` ยังไม่ deploy · วัดจริง: เอกสารภาษี 24/24 $0.0007/ภาพ · สลิป ทิศทางเงิน 5/6 (gpt-4o-mini 3/6, Sonnet 0/4) $0.0008/ภาพ · แนะนำ `TAXFLOW_OCR_PROVIDERS="haiku,claude,openai"` `OCR_PROVIDERS="haiku,openai"` รอเจ้าของตั้งใน Vercel (docs/plan/TF4-COST-OCR.md ข้อ 6–9) · ผ่าน Local Staging 98 PASS (แก้ README staging ให้คัดลอก ocr_stats_db.test.ts) · 2026-12-18 — แยกโควต้า OCR เอกสารภาษีจากสลิป (Pro 20 · Max 100 ต่อเดือน เกินใช้ 2 เครดิต/เอกสาร, migration 20261218000100) ผ่าน Local Staging ยังไม่ deploy · 2026-12-17 — เพิ่ม Claude Sonnet 5.5 + Gemini 3.6 Flash เป็นผู้ให้บริการ OCR (env `OCR_PROVIDERS` / `TAXFLOW_OCR_PROVIDERS`, ค่าเริ่มต้น openai) ผ่าน Local Staging รอเจ้าของตั้งลำดับใน production · TF4-COST วัด OCR จริงแล้ว: gpt-4o-mini ที่ใช้อยู่ถูกครบ 1/24 Claude Sonnet 5.5 24/24 รอเจ้าของเลือก (docs/plan/TF4-COST-OCR.md) · TF4 กลุ่มนำร่อง ตรวจสิทธิ์แพ็กเกจ ต้นทุน OCR และซ้อมปิดโมดูล ผ่าน Local Staging (ยังไม่ deploy · เปิดจริงรอเจ้าของสั่งหลัง TF3-REVIEW) · TF3 ภาษีรายปีตัวเลขล็อกรอผู้เชี่ยวชาญ ดู TODO.md

2026-07-20 — 🚀 GO-LIVE / Production On Sale (Stripe live + auto-renew)

---

## Current Goal

ทดสอบ MChat + TaxFlow ด้วยข้อมูลจำลองในระบบแยก ตรวจความพร้อมก่อนรับลูกค้ารายแรก

---

## Current State

ข้อมูล production ด้านล่างตามบันทึก 2026-07-20 ยังไม่ได้ตรวจซ้ำในรอบวางแผน

**🟢 LIVE / ON SALE.** Deploy บน Vercel (`mchat-git-main-vinit-deekhanu-s-projects.vercel.app`) + Supabase (RLS เปิดครบ 21 ตาราง) + UptimeRobot กัน DB pause  
Payment: **Stripe LIVE** (บัตร + PromptPay + auto-renew subscription รายเดือน) · webhook live 8 events · ผ่าน code review + adversarial payment review (C1/H1/M2 + read-time plan enforcement)  
Parser ผ่าน 44/44 test cases, PWA ติดตั้งได้บน Android/iOS, Voice input ทำงานบน Chrome/Safari/Edge  
Stripe account ใช้ร่วมกับ d_PDFx (`dPRO ai INNOTECH`) — key/PromptPay ใช้ร่วม, webhook แยก endpoint

---

## Completed

- [x] **💳 Stripe Checkout — ช่องทางชำระเงินหลัก (2026-07-18)**:
  - `src/lib/stripe.ts` — Stripe client singleton + `STRIPE_ENABLED` + `getBaseUrl()`
  - `POST /api/stripe/checkout` — สร้าง Checkout Session (plan หรือ credits) + pending Payment → คืน `{ url }` (redirect)
  - `POST /api/webhooks/stripe` — verify signature (`constructEventAsync`) → `checkout.session.completed`/`async_payment_succeeded` → เปิดแผน/เติมเครดิต + commission (idempotent เช็ค `status==='paid'`); `expired`/`async_payment_failed` → mark failed
  - `GET /api/stripe/status?session_id=` — poll สถานะสำหรับ success page
  - `Payment.stripeSessionId` (nullable, additive) — ตรวจ schema ก่อนตาม P2-C1
  - `/pricing` — Stripe tab (บัตร/PromptPay) เป็นหลักเมื่อ `stripeEnabled`, คง manual PromptPay fallback; รองรับทั้ง PaymentModal + CreditModal + จัดการ redirect `?stripe=success|cancel`
  - แนวทางจาก `D:\Dev_Proj\d_PDFx\SAAS_DEV_PLAN.md` (Stripe Checkout PromptPay+บัตร THB, webhook idempotent)
  - **🔥 Fix: `/api/webhooks/*` ไม่เคยเป็น public route** ใน `proxy.ts` → ถ้า go-live webhook จะโดน redirect 307 (คลาสเดียวกับบั๊ก cron) แก้แล้ว
  - Omise เดิม: ไม่แตะโค้ด ปิดใช้ด้วยการไม่ตั้ง env — เก็บไว้เป็น provider สำรอง
  - **Post-review hardening (2026-07-18):** server คำนวณราคาเอง (`computePlanAmount`/`findCreditPack` ใน features.ts — กันจ่ายต่ำกว่าราคาจริง) · `expires_at` +60 นาที (กัน Stripe reject) · status route try/catch · webhook fulfill เป็น atomic claim (กันเติมเครดิต/commission ซ้ำ) · success banner ตรวจสถานะจริงก่อน (checking/paid/failed/timeout) · Stripe pending ไม่ block manual flow — เหลือ #7 (Origin header, low) ยังไม่แก้
  - **ทิศทาง provider (ยืนยัน 2026-07-18):** ใช้ **Stripe** (user มีบัญชี Approved อยู่แล้วจาก dPDFx) · อนาคตทำ **auto-renew** → ต้องยกระดับเป็น Checkout `mode:'subscription'` + Stripe Billing (เฟสถัดไป, ตอนนี้เป็น one-time)
- [x] **🔥 Fix: auth guard ไม่เคยทำงานบน production (2026-07-13)**:
  - **Next.js 16 เปลี่ยนชื่อ `middleware.ts` → `proxy.ts`** — Security Sprint เขียน logic ไว้ใน `middleware.ts` (root) ซึ่ง Next เมินเงียบ ๆ ไม่มี error
  - ตัวที่รันจริงคือ `src/proxy.ts` เวอร์ชันแรกสุด (public แค่ `login|download|ref|api/auth`)
  - ผลกระทบที่เกิดจริงมา ~1 เดือน: `/privacy-policy` + `/terms` เปิดไม่ได้ถ้าไม่ล็อกอิน (ผิด PDPA), `/api/referral/terms` ไม่ public, **`/api/cron/data-retention` โดน redirect ไป /login ทุกวัน → ไม่เคยแตะ DB → Supabase pause 2026-07-06**, S05 admin IP allowlist ไม่ทำงาน
  - แก้: ย้าย logic ทั้งหมดไป `src/proxy.ts` + ลบ `middleware.ts` ทิ้ง
  - ทดสอบ route matrix ครบ: public 6 route = 200 / cron ไม่มี secret = 401 / protected 6 route = 307
- [x] **Keep-alive + Cron Observability (2026-07-13)**:
  - `GET /api/health` — public, คืน `{ ok, db, latencyMs, lastCronRun, time }`, คืน 503 เมื่อ DB ล่ม
  - ให้ uptime monitor ภายนอก ping ทุก 5–15 นาที → กัน Supabase free-tier auto-pause (เคยทำ production ล่ม 2026-07-06)
  - `/api/cron/data-retention` — เพิ่ม try/catch (เดิมไม่มี → fail เงียบ), `force-dynamic`, `maxDuration=60`
  - เขียน `SiteSetting['cron:data-retention:lastRun']` ทุกครั้งที่รันสำเร็จ — พิสูจน์ว่า cron รันจริง (ดูผ่าน /api/health)
  - `src/lib/cron.ts` — CRON_LAST_RUN_KEY + CronRunRecord type
  - `middleware.ts` — `/api/health` เป็น public route
- [x] **Security Sprint 3 — S10–S13 (commit `6ee178e`)**:
  - S10: `/settings/privacy` — Data Export + Delete Account request
  - S11: Persistent Rate Limiting — `RateLimit` model ใน DB (แทน in-memory Map)
  - S12: Data Retention Cron — `/api/cron/data-retention` + `vercel.json` cron (19:00 UTC = 02:00 ICT)
  - S13: Commission Risk Flag
- [x] Phase 0 — Environment Setup, Prisma Schema, Seed categories
- [x] Phase 1 — Layout + UI Components (AppShell, BottomNav, Header, ui/*)
- [x] Phase 2 — Database + API Layer (transactions, categories, dashboard APIs)
- [x] Phase 3 — Thai Parser rule-based (25/25 test cases pass)
- [x] Phase 4 — Chat UI + Voice Input (continuous mode, 4s silence timeout, auto-restart)
- [x] Phase 5 — Dashboard (SummaryCard, 3 charts: IncomeExpense, Cashflow, CategoryPie)
- [x] Phase 6 — Transactions page (list, filter, pagination, edit, soft-delete, Excel/CSV export)
- [x] Phase 7 — Categories + Settings (category CRUD + keywords, profile edit, password change)
- [x] Auth middleware (withAuth, redirect unauthenticated to /login)
- [x] Profile edit (update name + change password via `/api/user`)
- [x] User avatar/name in chat header
- [x] PWA (manifest.json, service worker, icons, install button in Settings)
- [x] Vercel deploy (build script: `prisma generate && next build`)
- [x] Account Management UI (CRUD: /accounts, API /api/accounts, AccountCard, AccountForm)
- [x] OCR Slip + holderName feature — อ่านสลิป/บิลด้วย GPT-4o-mini, ดึง holderName, ระบุรายรับ/รายจ่ายจากชื่อบัญชี, ใช้ memo → category (✅ ทดสอบ production แล้ว)
- [x] Parser: เพิ่ม keyword "ชำระ" เป็น expense type — รองรับ text จาก OCR สลิป
- [x] Fix: แก้ชื่อใน Settings อัปเดตทันที — JWT callback handle trigger=update
- [x] Fix: camera button ใช้งานง่ายขึ้น — mini menu แทน long-press; รับไฟล์ถึง 20MB + resize ก่อนส่ง
- [x] Fix: Transactions page แสดงข้อมูลใหม่ทันที — router.refresh() + window focus re-fetch
- [x] Perf: parse API เร็วขึ้น — cache categories ด้วย unstable_cache (TTL 5 นาที)
- [x] **User Behavior Tracking** — AppEvent model, POST /api/events, trackEvent() fire-and-forget, PageTracker component, track: transaction_saved/rejected, voice_used, ocr_used, ocr_corrected, export_done, page_view
- [x] **User Feedback** — Feedback model, POST /api/feedback, FeedbackButton floating ล่างขวา (ดาว 1-5 + ประเภท + ข้อความ)
- [x] **Admin Analytics** — GET /api/admin/analytics, หน้า /admin (events, daily chart, top users, OCR stats, feedbacks)
- [x] **OCR Correction + Learning Data** — OcrReviewModal ให้ user แก้ข้อความ OCR ก่อน submit, บันทึก correction ลง OcrCorrection table, GET /api/ocr-corrections สำหรับ admin export
- [x] **Transfer UI** — หน้า /transfers, TransferCard/TransferForm, API CRUD (/api/transfers, /api/transfers/[id]), linked from Settings
- [x] **Referral & Affiliate System Phase 1–3**:
  - DB: `ReferralCode`, `Referral`, `Commission`, `PayoutRequest` models + User relations
  - `src/lib/referral.ts` — generateReferralCode()
  - `src/lib/commission.ts` — COMMISSION_TABLE, getPlanCode, createCommissionAfterPayment()
  - `/ref/[code]` — validate code → set localStorage (30 days) → redirect to /login (+ click counter)
  - `POST /api/ref/click` — increment click counter
  - `POST /api/auth/register` — สร้าง ReferralCode ของตัวเอง + ผูก Referral ถ้ามี refCode
  - `/login` — refCode field (auto-fill จาก localStorage), `?mode=register` param
  - Commission hooks: admin payment confirm, Omise webhook, Omise card charge
  - Pricing modal — refCode input field (ใช้ได้ทั้ง Omise + manual flow)
  - Fraud rules: no self-referral, 1 referred user → 1 referrer, commission เฉพาะ paid payment
- [x] **Referral & Affiliate System Phase 4–5**:
  - `GET /api/referral/code` — lazy-create + return referral code ของ user
  - `GET /api/referral/stats` — clicks, signups, conversions, pending/available commission
  - `GET /api/referral/commissions` — commission history ของ user
  - `POST /api/referral/payout` + `GET /api/referral/payout` — ขอถอนเงิน + ประวัติ (min ฿300, masked account)
  - `GET /api/admin/referral/commissions` — admin list all commissions
  - `PATCH /api/admin/referral/commissions/[id]` — approve (check holdUntil) / cancel
  - `GET /api/admin/referral/payouts` — admin list all payout requests
  - `PATCH /api/admin/referral/payouts/[id]` — pay (mark commissions paid) / reject
  - `/referral` page — referral dashboard: code card + share, stats, payout form, commission history
  - `/admin` page — Commissions + Payout Requests sections with approve/cancel/pay/reject actions
- [x] **Security Sprint 2 — Medium Priority (2026-06-07)**:
  - S06: OCR Improvement Consent — PATCH/GET /api/user/consent, consent check ใน /api/ocr-corrections POST, toggle ใน /settings
  - S07: Audit Log — `AuditLog` model, `src/lib/audit.ts`, logAudit() ใน: admin payments confirm/reject, admin plan change, admin commission approve/cancel, admin payout pay/reject, admin grant credits
  - S08: Email Verification — `User.emailVerified` + `emailVerifyToken`, `src/lib/email.ts` (Resend), register API ส่ง verify email, GET /api/auth/verify-email endpoint, settings banner + Suspense fix, auto-verify ถ้าไม่มี RESEND_API_KEY
  - S09: Security Headers + CSP — `next.config.ts` ใหม่ (X-Frame-Options, X-Content-Type-Options, Referrer-Policy, Permissions-Policy, Content-Security-Policy)
- [x] **Security Sprint 1 — Critical (2026-06-07)**:
  - S01: Omise Webhook Signature Verification — ✅ implement แล้วก่อนหน้า (HMAC SHA1 + base64 + Omise API fallback)
  - S02: Supabase RLS — SQL script พร้อม (รัน manual ใน Supabase Dashboard)
  - S03: PDPA Consent on Register — `UserConsent` model, checkbox ใน /login, บันทึก consent ใน register API
  - S04: /privacy-policy + /terms pages — สร้างแล้ว (static, public route)
  - S05: Admin IP Allowlisting — `middleware.ts` สร้างใหม่ + `ADMIN_IP_ALLOWLIST` env var
  - Middleware: สร้าง `middleware.ts` ใหม่ (withAuth + public routes + admin IP gate)
- [x] **OCR Credit System (2026-06-07)**:
  - MAX plan: `ocrPerMonth` เปลี่ยนจาก unlimited → 500/เดือน (soft cap)
  - `User.ocrCredits` — extra credits ที่ซื้อเพิ่มได้ ไม่มีวันหมดอายุ ไม่ reset ทุกเดือน
  - OCR route: fallback ไป `ocrCredits` อัตโนมัติเมื่อ monthly quota หมด
  - `CREDIT_PACKS` — 3 pack: 100/฿29, 300/฿79, 500/฿119
  - `/pricing` — Credit packs section + CreditModal (manual PromptPay)
  - `POST /api/payments` — รองรับ `{ credits, amount, method }` (credit purchase)
  - `PATCH /api/admin/payments/[id]` — grant credits เมื่อ confirm credit payment
  - `PATCH /api/admin/users/[id]/credits` — admin grant credits โดยตรง
  - `/settings` — แสดง credit balance
  - Admin — CreditGranter component ใน User Management + แสดง credit payment ใน pending
  - CLAUDE.md — แก้ OCR model จาก Claude Haiku → OpenAI gpt-4o-mini
- [x] **Referral UX Polish (2026-06-06)**:
  - QR code + Download button ใน `/referral` page
  - `/download` landing page — hero, features, PWA install, register CTA
  - `/ref/[code]` redirect ไป `/download` (แทน `/login`) พร้อม badge "เพื่อนแนะนำมา"
  - Middleware: `/download` + `/ref` เป็น public routes (ไม่ต้อง auth)
  - `SiteSetting` model — key/value store สำหรับ configurable content
  - `GET /api/referral/terms` — public terms endpoint (default → DB override)
  - `GET /api/admin/settings` + `PATCH` — admin แก้ไขเงื่อนไข referral
  - `/download` — collapsible referral terms section (commission table + rules)
  - `/admin` — Referral Terms Editor (rates, holdDays, minPayout, payoutDay, extraNote)
  - Header — amber chip "💰 แนะนำเพื่อน" ทุกหน้าที่ login → `/referral`
  - BottomNav — เพิ่ม tab "แนะนำเพื่อน" (Gift icon) ครบ 5 tabs
- [x] **Phase 3: Omise Automated Payment**:
  - `src/lib/omise.ts` — Omise client wrapper (createPromptPayCharge, createCardCharge, retrieveEvent)
  - `POST /api/omise/charge` — สร้าง charge (PromptPay/Card) + บันทึก Payment
  - `GET /api/omise/status` — poll payment status
  - `POST /api/webhooks/omise` — re-fetch event → activate plan อัตโนมัติ
  - `/pricing` PaymentModal — 3 tabs: PromptPay (auto), บัตร, โอนเอง (manual)
  - Polling 5s/tick สูงสุด 3 นาที — auto-close modal เมื่อ plan activate
  - QR download: manual (canvas.toDataURL) + Omise (fetch blob → download)
  - Env: `OMISE_SECRET_KEY` + `OMISE_PUBLIC_KEY` + webhook URL
- [x] **Plan System Phase 2 (Payment Flow)**:
  - `src/lib/promptpay.ts` — EMVCo PromptPay QR payload generator (CRC-16 CCITT)
  - `GET /api/payments/info` — คืน promptpayPhone จาก env (สำหรับ QR generation)
  - `POST /api/payments` — สร้าง pending Payment record (ป้องกัน duplicate pending)
  - `GET /api/payments` — list ประวัติชำระของ user
  - `GET /api/admin/payments` — list pending payments สำหรับ admin
  - `PATCH /api/admin/payments/[id]` — ยืนยัน → paid + update user.plan + planExpiresAt
  - `DELETE /api/admin/payments/[id]` — ปฏิเสธ → failed
  - `/pricing` page — plan comparison + feature table + PaymentModal (QR + period selector)
  - Admin page — Pending Payments section ด้านบนสุด (confirm/reject inline)
  - Settings — ลิงก์ "ดูแผนราคาทั้งหมด" → /pricing
  - UpgradePrompt → /pricing (เดิม /settings#plan)
  - `.env.example` — เพิ่ม ADMIN_EMAIL + PROMPTPAY_PHONE
- [x] **Plan System Phase 1.5 (Frontend Enforcement)**:
  - Categories/Accounts: gate FAB when at limit
  - Transactions: gate Export button with Lock icon
  - Transfers/Debts: UpgradePrompt banner + hide FAB for free users
- [x] **Plan/Feature Gate System (Phase 1)** — FREE/PRO/MAX plan tiers:
  - DB: `Plan` enum, `UsageQuota` model, `Payment` model + `PaymentStatus` enum on User
  - `src/lib/features.ts` — PLAN_LIMITS, PLAN_LABELS, PLAN_COLORS, PLAN_PRICES, getThaiMonth()
  - Auth: plan included in JWT + session (login fetches plan from DB)
  - OCR: monthly quota per plan (FREE=20, PRO=100, MAX=unlimited) — tracked in UsageQuota
  - Transactions: history capped at 90 days for free plan (GET enforces cutoff)
  - Categories: max 5 custom categories for free plan (POST returns 403 PLAN_LIMIT_CATEGORIES)
  - Accounts: max 2 accounts for free plan (POST returns 403 PLAN_LIMIT_ACCOUNTS)
  - Admin: GET /api/admin/users + PATCH /api/admin/users/[id]/plan — plan management + Payment record
  - Settings: แสดง plan badge + OCR usage progress bar + upgrade nudge
  - Admin page: User management section — list users + plan editor per row
  - `GET /api/user/quota` — ดึงสถานะ OCR quota ของ user
  - `src/components/ui/UpgradePrompt.tsx` — reusable upgrade prompt (compact + card)
- [x] **OCR + Header improvements (2026-06-08)**:
  - OCR route: `detail: 'low'` → `detail: 'auto'` — แก้สลิป portrait (Bangkok Bank ฯลฯ) อ่านไม่ได้เพราะถูกบีบเป็น 512×512 tile เดียว
  - Train OCR test tab: เพิ่ม "ผลจาก Parser" panel — หลัง OCR รัน จะ call /api/parser/parse อัตโนมัติและแสดง type/amount/date/category/confidence พร้อมปุ่ม Re-run
  - Header: แสดง version (จาก package.json) + deploy time (Thai timezone UTC+7) ใต้ logo ทุกหน้า
  - next.config.ts: inject NEXT_PUBLIC_APP_VERSION + NEXT_PUBLIC_BUILD_TIME ที่ build time
  - package.json: bump version 0.1.0 → 1.2.0
- [x] **Train OCR System (2026-06-07)**:
  - OCR corrections flow: user consent → OcrCorrection record → admin review → apply keyword
  - `/admin/train-ocr` — dedicated admin page (3 tabs: ทดสอบ OCR, Review Corrections, Merchant Library)
  - `POST /api/admin/ocr-corrections` — admin bypass-consent สร้าง correction โดยตรง
  - `MerchantProfile` model — เก็บ name/type/categoryId/sourceCount สำหรับ OCR knowledge
  - PATCH apply → upsert MerchantProfile อัตโนมัติเมื่อ admin apply correction
  - OCR route — inject top-50 merchants ลง prompt (GPT ใช้ known merchant prefix ถูกต้องทันที)
  - `GET /api/admin/merchant-profiles` — list merchants (search + paginate)
  - `DELETE /api/admin/merchant-profiles/[id]` — ลบ merchant จาก library
  - Admin main page — Train OCR เปลี่ยนเป็น link card พร้อม pending badge
- [x] **OCR Bug Fixes (2026-06-07)**:
  - เป๋าตัง receipt: เพิ่ม Rule 0 ใน prompt — ใช้ "จำนวนเงินที่ชำระ" เท่านั้น ไม่ใช้ยอดก่อนหักส่วนลด
  - Type detection: store/business check (rule 1) > receiver=owner (rule 2) ป้องกัน expense ถูก classify เป็น transfer
  - dateParser: แก้ 2-digit Thai BE year parsing (short year 69 = BE 2569 = CE 2026)
- [x] **Security & Bug Fix Pass (15 issues)** — Critical/High/Medium ทั้งหมดแก้แล้ว:
  - Bug: date range filter ใน transactions API (startDate+endDate spread overwrite กัน)
  - Security: OCR rate limiting (10 req/min/user), mimeType allowlist, base64 size limit (20 MB), fetch timeout (20s)
  - Security: Register email validation (`z.string().email()`), IP rate limiting (5 req/min)
  - Bug: `api/user` PATCH ขาด try/catch — เพิ่มแล้ว
  - Security: JWT name update ตอน trigger=update — validate type + slice(0,50)
  - Perf: dashboard/summary ครอบด้วย unstable_cache (TTL 60s per userId)
  - Bug: "today" คำนวณผิด timezone — แก้เป็น UTC+7 (Thai Standard Time)
  - Bug: Parser ขาด `ร้อย` (100) — เพิ่มใน UNIT_MAP + refactor accumulate compound numbers ("สองพันห้าร้อย" = 2500)
  - Bug: Transfer account ownership check อยู่นอก $transaction (TOCTOU) — ย้ายเข้าใน
  - Security: scrypt N upgrade 16384→65536, เก็บ N ใน hash format (backward-compat legacy)
  - Security: admin analytics ลบ hardcoded fallback email ออก (fail-closed ถ้าไม่ set ADMIN_EMAIL env)

---

## In Progress
- ✅ merge แล้ว 2027-01-02 ออกใน 1.3.0 · 2026-12-19 **[PR #3](https://github.com/ohho2518/Mchat/pull/3) `ocr/haiku-provider` → `main`** แยกเฉพาะ OCR สลิป (vision.ts + prices.ts + route) ออกจาก PR #2 เพื่อให้ทันวันปิด gpt-4o-mini 2027-01-14 · ไม่ตั้ง `OCR_PROVIDERS` = พฤติกรรมเดิม · ไม่มี migration · test 16/16 · build ผ่าน · หลัง merge เจ้าของตั้ง `ANTHROPIC_API_KEY` + `OCR_PROVIDERS="haiku,openai"` ใน Vercel · เมื่อ merge main เข้า PR #2 อาจต้องรวม CLAUDE.md/.env.example/CHANGELOG.md

- 2026-12-18 **ส่ง branch tf/taxflow-tf1-tf4 เป็น [draft PR #2](https://github.com/ohho2518/Mchat/pull/2) ไป `main`** (13 commits, head `c9153c1`, ไม่มี conflict, ยังไม่มีรีวิวบน GitHub) · ⚠️ Vercel deploy production จาก `main` อัตโนมัติ ต้องสำรองฐาน + รัน migration 11 ตัว + ตั้ง flag ปิดก่อน merge ตาม [TF4-GO Checklist](docs/plan/TF4-GO-Checklist.md) · Preview ของ PR อาจต่อฐาน production ที่ยังไม่ migrate ห้ามใช้ทดสอบกับข้อมูลจริง · ยังไม่ merge/deploy/รัน migration บนฐานจริง

- 2026-12-18 **เกณฑ์ปิดรีวิว Codex ของ branch tf/taxflow-tf1-tf4** (เจ้าของเห็นชอบ) — รอบ 7 (`d12388a..52853ac`) เป็นรอบสุดท้าย · ต้องแก้ก่อน merge เฉพาะ P1 และ P2 ที่กระทบเงิน เครดิต/โควต้า สิทธิ์เข้าถึง หรือความถูกต้องของข้อมูลผู้ใช้ (รายการ ภาษี เอกสาร) · ข้อพบอื่น (รายงานหน้า admin, กรณีขอบที่ยังไม่เกิดกับข้อมูลจริง, P3) บันทึกใน TODO `TF4-PILOT-FOLLOWUP` แก้ช่วง pilot ไม่เปิดรอบรีวิวใหม่ · หยุดเพิ่มความสามารถรายงานต้นทุน OCR จนกว่าจะมีข้อมูล pilot จริง · ผ่านเกณฑ์แล้วไปต่อ TF3-REVIEW → TF4-GO (เจ้าของสั่ง)
- 2026-12-18 [รีวิวรอบ 7 ช่วง d12388a..52853ac](docs/plan/CODEX-REVIEW-d12388a-52853ac-20261218.md) **ผ่านเกณฑ์** ปิดรีวิว ไม่มีข้อบล็อก merge ทดสอบ PostgreSQL 10/10 · P3 ใน TF4-PILOT-FOLLOWUP · ถัดไป TF3-REVIEW และ TF4-GO รอเจ้าของสั่ง

- 2026-12-18 [รีวิวรอบ 6 ช่วง 7e7c1c1..d12388a](docs/plan/CODEX-REVIEW-7e7c1c1-d12388a-20261218.md) OCR ผ่าน พบ P2 ข้ามงานเมื่อแถวท้ายหน้าย้ายเดือน และ P3 งานเก่าชื่อซ้ำอาจไม่เก็บชื่อใหม่ — แก้แล้ว 2026-12-18: อ่านหน้าด้วย `id > lastId` และรวมทั้งรายงานใน transaction RepeatableRead (`src/lib/taxOcrStats.ts`) · เทียบรายชื่อทีละตำแหน่ง งานเก่า [A, A] + B → [A, B] · เทสต์ฐานจริง `tests/tf4/ocr_stats_db.test.ts` (ย้ายเดือนที่รอยต่อ 1,000/2,000 และย้ายเข้าเดือนระหว่างอ่าน) จับโค้ดเดิมได้ 6 ข้อ ผ่าน Local Staging 98 PASS

- 2026-12-18 [รีวิวรอบ 5 ช่วง 6b193d3..7e7c1c1](docs/plan/CODEX-REVIEW-6b193d3-7e7c1c1-20261218.md) OCR ผ่าน ยืนยัน atomic 20 รอบ พบ P2 จำกัด 1,000 งานก่อนจัดอันดับ และ P3 ชื่อสะสมข้าม retry — แก้แล้ว 2026-12-18: หน้า admin นับชื่อที่ไม่มีราคาจากทุกงานของเดือน (cursor ทีละ 1,000) แสดง 20 อันดับแรกพร้อมจำนวนชื่อทั้งหมด · เก็บชื่อไม่ซ้ำสูงสุด 20 ชื่อต่องาน เกินตั้ง `unpricedModelsTruncated` (migration 20261218000400) ผ่าน Local Staging 87 PASS

- 2026-12-18 [รีวิวรอบ 4 ช่วง 1d99b89..6b193d3](docs/plan/CODEX-REVIEW-1d99b89-6b193d3-20261218.md) ปิดข้อพบรอบสามใน prices.ts ชุด OCR ผ่าน พบ P2 การแสดงชื่อในหน้าแอดมินและ P3 การติดตามรุ่นที่ขาดราคา — แก้แล้ว 2026-12-18: ป้ายชื่อรุ่นไม่อ่านจาก object แสดงชื่อที่ขาดราคาจาก `unpricedModels` และนับงาน `modelAssumed` (migration 20261218000300) ผ่าน Local Staging 83 PASS

- 2026-12-18 [รีวิวรอบ 3 ช่วง 8c8b357..1d99b89](docs/plan/CODEX-REVIEW-8c8b357-1d99b89-20261218.md) OCR จำลองผ่าน พบ P2 จับคู่ราคา snapshot ข้ามผู้ให้บริการ และ P3 ชื่อชน property สืบทอด — แก้แล้ว 2026-12-18: เลิกใช้ regex ราคาให้เฉพาะชื่อในตารางและ snapshot ที่ยืนยันแล้ว (`gpt-4o-mini-2024-07-18`) ตรวจ `Object.hasOwn` ผ่าน Local Staging 82 PASS

- 2026-12-18 [รีวิวรอบ 2 ช่วง 8a442cf..8c8b357](docs/plan/CODEX-REVIEW-8a442cf-8c8b357-20261218.md) เหลือ P2 การจับคู่ชื่อรุ่น OCR ที่ยังไม่ยืนยันราคา ชุดจำลองผ่าน — แก้แล้ว 2026-12-18: `priceKey` รับเฉพาะชื่อตรงหรือ snapshot วันที่/เลข 3 หลัก ส่วนต่อท้ายอื่นไม่คิดราคาและติด `costUnpriced` (ส่งซ้ำแล้วไม่ล้าง) ผ่าน Local Staging 82 PASS

- 2026-12-18 [รีวิว MChat × TaxFlow b7e78ba..8a442cf](docs/plan/CODEX-REVIEW-b7e78ba-8a442cf-20261218.md) พบ 1 P1 และ 2 P2 — แก้ครบแล้ว 2026-12-18 (ปิดเดือนกันเมื่อมีคิวค้างทุกเดือน · คืนสิทธิ์งาน OCR ค้างใน transaction แยก · ต้นทุนคิดตามรุ่นที่ตอบจริง + `costUnpriced`, migration 20261218000200) ผ่าน Local Staging 81 PASS · ฝั่ง TaxFlow ยังต้องตรวจ revision ซ้ำตอนสร้าง snapshot
[TF4](docs/plan/TF4-Pilot.md) ผ่าน Local Staging 2026-12-17 โมดูลภาษีเปิดเฉพาะกลุ่มนำร่องที่แอดมินเพิ่มในหน้า admin (ตาราง TaxPilot, TAXFLOW_PILOT_ONLY ค่าเริ่มต้นเปิด) คนนอกกลุ่มได้ 403 pilot และคิวซิงก์ถูกพัก เพิ่มกลับแล้วส่งรายการค้างครั้งเดียว สิทธิ์แพ็กเกจ PRO/MAX ตรวจกับบัญชีเดิมและบัญชีสมัครใหม่ ต้นทุน OCR เก็บ token ต่องาน (ไม่เก็บเนื้อหา) หน้า admin สรุปต้นทุนต่อรายการสำเร็จ ซ้อมปิดเฉพาะภาษีรายปี/ทั้งโมดูล/เปิดกลับแล้ว ต้องรัน migration 20261217000600_tf4_pilot ก่อน deploy · งานถัดไป: TF3-REVIEW แล้ว TF4-GO (เจ้าของสั่ง)

[TF3](docs/plan/TF3-Annual.md) ผ่าน Local Staging 2026-12-17 ปีภาษีเก็บ ค.ศ. แปลง พ.ศ. ที่ขอบ โปรไฟล์รายปีแยกจาก filing_status กฎอยู่ในไฟล์รุ่น th-pit-2569.json + กรณีทดสอบ 8 ข้อ ตัวเลขปลดล็อกเฉพาะเมื่อไฟล์ลงนามตรง SHA-256 และทุกกรณีผ่าน ปีไม่มีกฎ = ไม่รองรับ ไม่ยืมกฎปีอื่น ผู้ใช้เลือกมาตรา 40 ต่อรายการและยืนยันรายการไม่ถูกหัก รายการไม่ครบแสดงเป็นข้อมูลที่ขาด ทดสอบตัวเลขด้วยกฎทดสอบที่ใช้ใน production ไม่ได้ กฎ 2569 ยังเป็นร่าง รอผู้เชี่ยวชาญ (TF3-REVIEW) ต้องรัน tf3_annual.sql ก่อน deploy · งานถัดไป: TF3-REVIEW หรือ TF4

[TF2.4](docs/plan/TF2-Documents.md) ผ่าน Local Staging 2026-12-17 ปิดเดือนได้เมื่อไม่มีคิวค้างและไม่มีรายการรอตรวจ เก็บ snapshot แบบเพิ่มอย่างเดียวพร้อม SHA-256 รหัสหลักฐาน revision และรุ่นกฎ ปิดซ้ำไม่สร้างครั้งใหม่ แก้หลังปิดครั้งเดิมยังอ่านได้ CSV ตรง snapshot ระหว่างทดสอบพบรายการจับคู่หลักฐานจำกัด 100 รายการโดยไม่แยกเดือน แก้เป็นเลือกเดือน สูงสุด 200 ต่อเดือน TF2 ครบ ต้องรัน tf2_month_close.sql ก่อน deploy · งานถัดไปที่แนะนำ: วัดความแม่น/ค่าใช้จ่าย OCR กับ OpenAI จริง และเตรียม object storage แบบ private ก่อนคิดเรื่อง deploy

[TF2.3](docs/plan/TF2-Documents.md) ผ่าน Local Staging 2026-12-17 ตามกรณีตรวจรับ: รายรับ 9,700 + สลิป + 50 ทวิ 10,000/หัก 300 → รายการเดียว หลักฐานสองชิ้น ไม่มีเงินเข้าเพิ่ม ใช้เฉพาะเอกสารที่ตรวจครบ หนึ่งเอกสารต่อหนึ่งรายการ ยอดไม่ลงตัวถูกปฏิเสธ แก้รายการหรือแก้ค่าในเอกสารแล้วต้องตรวจใหม่ ต้องรัน tf2_evidence.sql ฝั่ง TaxFlow ก่อน deploy

[TF2.2](docs/plan/TF2-Documents.md) ผ่าน Local Staging 2026-12-17 ด้วยผู้ให้บริการ OCR จำลอง หักโควต้าหรือเครดิตครั้งเดียวต่อเอกสาร (TaxOcrJob) ขอซ้ำหรือพร้อมกัน 5 คำขอเรียก OCR 1 ครั้ง ล้มเหลว/อ่านไม่ได้/job ค้างคืนโควต้า PDF เอกสารคนอื่น และโควต้าหมดไม่หักและไม่เรียก OCR ค่าที่อ่านได้ไปรอตรวจใน TaxFlow ผู้ใช้ยืนยันทีละช่อง ส่งไม่ถึง TaxFlow ส่งซ้ำได้โดยไม่หักเพิ่ม ยังไม่เคยใช้ OpenAI จริงกับเอกสารภาษี ต้องรัน migration 20261217000500_tax_ocr_job ก่อน deploy

[TF2.1](docs/plan/TF2-Documents.md) ผ่าน Local Staging 2026-12-17 แนบเอกสารส่งตรงจากเบราว์เซอร์ไป TaxFlow ด้วยตั๋ว MChat อายุ 60 วินาทีใช้ครั้งเดียว ตรวจชนิดจากเนื้อไฟล์ จำกัด 20 MB เก็บไฟล์ด้วยรหัสเท่านั้น ลิงก์อ่าน 60 วินาที บัญชีอื่นเปิดไม่ได้ ถอนสิทธิ์แล้วอัปโหลด/อ่านไม่ได้ ผ่าน Chrome ผ่าน CSP แล้ว ยังไม่ deploy ก่อน production ต้องมี object storage แบบ private

รอบก่อน [TF1.4](docs/plan/TF1-Transaction-Sync.md) ผ่าน Local Staging 2026-12-17 คิว 120 รายการ ตัวส่งพร้อมกัน 4 ตัวไม่ส่งซ้ำ ยอดสองฝั่งตรง 1,272.60 lease ค้างหมดอายุแล้วหยิบใหม่ได้ แก้ยอดระหว่างส่งไม่ทำให้ revision ใหม่หาย พักที่ MChat หยุดชุดถัดไป ถอนสิทธิ์ที่ TaxFlow ปฏิเสธทั้ง 12 รายการแล้วส่งซ้ำได้หลังคืนสิทธิ์ แก้บั๊กเทียบเวลา lease เมื่อ timezone ของฐานไม่ใช่ UTC ยังไม่ deploy

รอบก่อน [TF1.3](docs/plan/TF1-Transaction-Sync.md) ผ่าน Local Staging เท่านั้น เปิดแยกหลังผูกบัญชี ตรวจเพิ่ม แก้ ลบ ส่งซ้ำ และกู้คิวหลังหยุด TaxFlow ผ่าน ข้อมูลอยู่ในตารางรอตรวจ ไม่รวมภาษีอัตโนมัติ

รอบก่อน [TF1.1–TF1.2](docs/plan/TF1-Workspace.md) ผ่าน Local Staging 2026-12-17 เชื่อมบัญชีและแสดงจำนวนเอกสารเฉพาะพื้นที่ส่วนตัว ทดสอบแยก 2 บัญชีและยกเลิกแล้วเชื่อมใหม่ ไม่มีการซิงก์เงินหรือ deploy

## Next Recommended Task
### ⏰ มีกำหนดวัน
- **หลัง 2027-01-14** — เปลี่ยน `OCR_PROVIDERS` ใน Vercel เป็น `haiku` เพราะ gpt-4o-mini ปิดแล้ว (จากนั้นไม่มีตัวสำรอง)
- **ก่อน 2027-12-31** — เปลี่ยน `ANTHROPIC_API_KEY` ใน Vercel คีย์ปัจจุบันหมดอายุวันนั้น

TF4-GO ข้อ 1–3 ตาม [docs/plan/TF4-GO-Checklist.md](docs/plan/TF4-GO-Checklist.md) (เจ้าของรัน: สำรองฐาน → `prisma migrate status` ส่งผลให้ตรวจ → `migrate deploy` → ตั้ง flag ปิดใน Vercel) แล้วจึง merge PR #2 · คู่ขนาน: TF3-REVIEW (ผู้เชี่ยวชาญลงนามกฎ 2569) และ TF4-OCR-DECIDE (เลือกรุ่นแทน gpt-4o-mini ก่อน 2027-01-14)
[Local Staging](tests/tf0/staging/README.md) ผ่าน Chrome + HTTP/JWT และโอนจากแชท ซ้อม migration/restore ด้วยข้อมูลจำลองแล้ว รอคีย์ Stripe Test ใหม่เพื่อยืนยัน Checkout และทดสอบ OCR จริง ตรวจ CRON_SECRET, RLS และสำรองฐานเป้าหมายก่อน deploy

## Important Files

| ไฟล์ | ความสำคัญ |
|---|---|
| `src/lib/parser/parseTransactionText.ts` | parser entry point — core business logic |
| `src/lib/auth.ts` | NextAuth config |
| `src/app/chat/page.tsx` | main user flow: parse → confirm → save |
| `src/proxy.ts` | auth guard (route protection) — Next 16 ใช้ชื่อ proxy.ts ไม่ใช่ middleware.ts |
| `prisma/schema.prisma` | DB schema ครบ |
| `src/data/seedCategories.ts` | parser keywords + default categories |
| `src/lib/validators/transaction.ts` | Zod schemas ใช้ทั้ง API + frontend |
| `src/app/api/parser/ocr/route.ts` | OCR slip — prompt + holderName logic |
| `src/components/chat/SlipUploadButton.tsx` | กล้อง/แกลเลอรี + ส่ง holderName |
| `tests/parser/parseTransactionText.test.ts` | 25 test cases |
| `public/sw.js` | PWA service worker |

---

## Known Issues

0. **Supabase free-tier auto-pause** — project pause เมื่อไม่มี activity 7 วัน → ทุก DB query พัง (`FATAL: tenant/user not found`) เกิดจริงเมื่อ 2026-07-06 ทำ production ล่ม
   → บรรเทาแล้วด้วย daily cron + `/api/health` แต่ **ต้องตั้ง uptime monitor ให้ ping จริง** ถึงจะกันได้แน่นอน (หรือ upgrade Supabase Pro)

1. แก้ในซอร์สแล้ว แชทใช้ฟอร์ม /transfers เพื่อเลือกบัญชีก่อนบันทึก รายการเก่าที่ไม่มีคู่บัญชีคงเดิม

2. **Voice input บน iOS Safari**  
   Web Speech API บน iOS Safari มี behavior แตกต่างจาก Android Chrome เล็กน้อย  
   ควรทดสอบ 4s silence timeout บนอุปกรณ์จริง

3. **Parser: "ขาย" keyword**  
   บางประโยคที่ไม่มี context ชัดเจนอาจถูก detect เป็น income หรือ expense ไม่ถูกต้อง  
   → confidence < 0.6 จะแสดง warning ให้ผู้ใช้ยืนยัน

---

## Decisions Made

| Decision | เหตุผล |
|---|---|
| Rule-based parser (ไม่ใช้ AI/ML) | ควบคุม cost, latency, และ offline capability ได้ง่าย |
| Soft delete transactions | ป้องกัน accidental data loss; สามารถ restore ได้ |
| JWT session (ไม่ใช้ database sessions) | ลด DB queries; เหมาะกับ Vercel serverless |
| Transfer/Debt ไม่นับใน P&L dashboard | Business rule — ไม่เป็น income/expense จริง |
| Confirm before save (ทุกครั้ง) | ผู้ใช้ต้องรู้ว่าระบบ parse ถูกก่อนบันทึก |
| PWA แทน Native App | ลด friction การติดตั้ง; รองรับทุก platform ด้วย codebase เดียว |
| Prisma v6 + Next.js 16 | เวอร์ชันล่าสุดตอน init โปรเจกต์ |
| scrypt N:salt:hash format | เก็บ cost factor ไว้ใน hash string เพื่อ backward-compat เมื่อ upgrade N ในอนาคต |
| In-memory rate limiting (Map) | ไม่ต้องการ Redis สำหรับ scale ปัจจุบัน; per-instance แต่เพียงพอสำหรับ personal app |
| Phase 2 ใช้ manual confirmation (ไม่ใช้ webhook) | MVP รองรับ volume น้อย; Omise webhook เพิ่มได้ใน Phase 3 ถ้าจำเป็น |
| PromptPay QR สร้าง client-side | payload ไม่มีข้อมูล sensitive — phone อยู่ใน QR อยู่แล้ว; ไม่ต้องส่งผ่าน server |
| Plan ใน JWT token (ไม่ query DB ทุก request) | ลด DB load; plan สตาเลถ้า admin เปลี่ยน plan — user ต้อง re-login เพื่อให้มีผล |
| UsageQuota keyed ด้วย userId+month (Thai timezone) | นับ OCR ต่อเดือนตาม TZ ไทย (UTC+7) เพื่อให้ตรงกับความคาดหวังผู้ใช้ |
| db push (ไม่ใช้ migrate) | ลด friction สำหรับ Supabase cloud; ใช้ migrate เฉพาะเมื่อต้องการ rollback history |

---

## Need Confirmation

1. ✅ Account management UI — เสร็จ (/accounts, linked from Settings)
2. ✅ Debt Tracking UI — เสร็จ (/debts, linked from Settings)
3. ✅ Production domain ยืนยันแล้ว: `https://mchat-git-main-vinit-deekhanu-s-projects.vercel.app`
4. ✅ Analytics — เสร็จ (/admin สำหรับ admin, Vercel Analytics ติดแล้วใน layout.tsx)
5. ✅ Transfer UI — เสร็จ (/transfers, linked from Settings)




