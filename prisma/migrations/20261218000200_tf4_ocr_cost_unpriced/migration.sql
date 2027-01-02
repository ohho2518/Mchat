-- TF4 review: mark jobs whose OCR cost is incomplete (a served model with no price in src/lib/ocr/prices.ts).
ALTER TABLE "TaxOcrJob" ADD COLUMN "costUnpriced" BOOLEAN NOT NULL DEFAULT false;
